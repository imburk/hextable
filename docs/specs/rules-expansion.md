# Spec: rules expansion

Status: design agreed by the project owner, partly built (R1 to R4 are marked in the
task table; quick entry and space are in the game too; see `docs/DEBT.md` for the rest).
Owner of the design: Claude (Fable). Reviewed against the full current rules and common house
rules in `rules-coverage.md`.
Covers characters, levelling, conditions, durations, reactions, and the data
format for all SRD 5.2.1 content. Tasks at the end are sized for one pull
request each and say which can go to any coding agent.

Rule details quoted here are from memory of the SRD 5.2.1 and are marked
**(check)** where an implementer must confirm them against the SRD text
before coding. The SRD is the authority, not this document.

## Where we are

The engine plays a correct level 1 fight for four pregenerated characters and
three monsters. It does so with numbers that were worked out by hand and
typed in:

- A character is a flat record: `ac: 18`, `attacks: [{ bonus: 5, damage: "1d8+3" }]`.
  Nothing records *why* the bonus is 5, so nothing can recompute it at level 2.
- A spell is one of four hard-coded kinds (`attack`, `save`, `auto`, `heal`).
- Conditions are booleans on the creature (`cond.prone`), each with its rules
  written inline in the engine. Two exist (Prone, Unconscious) of fifteen.
- Nothing lasts: there are no durations and no concentration.
- The only reaction is the opportunity attack, taken automatically. (Since reactions part 1:
  a general mechanism with standing instructions, Shield, Uncanny Dodge and Deflect Attacks;
  since part 2: asking a player in the moment, Counterspell, Hellish Rebuke and monsters' Parry;
  see the Decision 4 build notes.)
- All content is one 87-line file.

This got a playable game fast. It will not carry a campaign: the SRD has
roughly 340 spells, 330 monsters, 12 classes over 20 levels, and several
hundred items **(check counts)**.

## Goals

1. **Your campaign's real characters can sit at the table soon**, at any
   level, before full character creation exists.
2. **Adding SRD content is data entry**, done by any agent or person, checked
   by a machine, with no engine change per entry.
3. **The engine never pretends.** If it cannot apply an effect by the rules,
   it says so and hands the decision to the DM. It does not approximate.
4. **Derived numbers are never typed in.** Attack bonuses, save DCs, Armor
   Class and hit points are computed from choices.
5. Everything already true stays true: one `apply()`, pure and replayable,
   rejected actions change nothing, views decide what players are sent.

Not in this spec: multiclassing, crafting, downtime, vehicles, mounted
combat, line of sight, cover and light. `rules-coverage.md` says which of
those the design can take later and which need their own spec.

## The first four decisions

Everything else follows from these and the four after them. Each is the kind of choice that is
expensive to reverse once content has been written against it.

### Decision 1: three layers, not one

```
content   definitions that are the same for every table      (data, read-only)
sheet     the choices that make one character                (data, per character)
record    the numbers the engine plays with                  (computed, never typed)
```

- **Content** is what the SRD says: a Longsword does 1d8 slashing, a Fighter
  gets Second Wind at level 1.
- **A sheet** is what the player chose: Human, Soldier, Fighter 3, these
  ability scores, this armour, these spells prepared.
- **A record** is what `derive(sheet, content)` produces: the flat creature
  the engine already reads today (`ac`, `attacks`, `saveProf`, `slotsMax`).

The engine keeps reading records. `derive()` is a new pure function. Because
the record's shape barely changes, the 594 lines of engine and its tests keep
working while the layers are built underneath them.

A creature in the game state becomes `{ ...record, sheet, state }`, where
`state` is what changes in play (current hit points, spent slots, active
conditions). On level-up or an equipment change the engine re-derives the
record and carries `state` across.

Monsters have no sheet: a stat block already is a record.

### Decision 2: effects are a small vocabulary; anything else is manual

A spell, a monster action, a class feature, a magic item and a condition all
*do things*. They are described with one shared list of effect steps:

| Step | Meaning |
|---|---|
| `attack` | make an attack roll (`melee` or `ranged`, `weapon` or `spell`) against each target; later steps under `onHit` / `onMiss` |
| `save` | each target makes a saving throw; later steps under `onFail` / `onSuccess`, with `half: true` for half damage |
| `damage` | roll dice of a type; supports `+mod`, scaling, and "extra on a critical hit" |
| `heal` | restore hit points; `temp: true` for temporary hit points |
| `condition` | apply or remove a condition, with a duration |
| `modifier` | attach a modifier to a creature for a duration (see decision 3) |
| `move` | push, pull or teleport a creature a number of feet |
| `resource` | spend or restore a resource (spell slot, class feature use, hit dice) |
| `manual` | the engine does nothing; the text is shown and the DM applies it |

Targeting is described separately: `self`, `creature` (with range and count),
or an `area` (`cone`, `sphere`, `line`, `cube`, `cylinder`, `emanation`
**(check the 2024 area names)**) with a size in feet.

Every entry is in one of three **tiers**, recorded in the data:

| Tier | Meaning | Engine behaviour |
|---|---|---|
| `auto` | fully described by the steps above | resolved and enforced |
| `assist` | the roll and damage are described; some consequence is not | resolved, then the leftover text is shown to the DM as a prompt |
| `manual` | not described | costs are enforced (action, slot, range, components); the effect text is shown; the DM applies the outcome with DM tools |

This is what makes goal 2 and goal 3 compatible. Every SRD spell and monster
can be entered now, with its full rules text, at whatever tier is honest.
Play is never blocked on the engine, and nothing is silently wrong. Tiers are
then raised over time by adding steps, without touching the entries that are
already `auto`.

The vocabulary is deliberately closed. A new step type is an engine change
that needs a spec amendment; it is not something a content pull request can
introduce.

### Decision 3: one modifier system

Advantage from Pack Tactics, +2 AC from a Shield, Disadvantage from being
Poisoned, resistance from Rage, Speed 0 from Grappled: these are all the same
thing. Today each is an `if` in the engine. They become data:

```js
{ on: "attack.roll",  op: "advantage",    when: ["target.prone", "within5"] }
{ on: "ac",           op: "add", value: 2 }
{ on: "save.dex",     op: "autoFail" }
{ on: "speed",        op: "set", value: 0 }
{ on: "damage.taken", op: "resist", types: ["bludgeoning", "piercing", "slashing"] }
```

- `on` names one of a fixed list of hooks (about twenty: ability checks,
  attack rolls made and received, each save, damage dealt and taken, AC,
  speed, initiative, concentration, and so on).
- `op` is one of `add`, `set`, `min`, `max`, `advantage`, `disadvantage`,
  `autoFail`, `autoSucceed`, `resist`, `vulnerable`, `immune`, `crit`.
- `when` is a list of named situation tags the engine knows how to test
  (`within5`, `target.prone`, `attacker.unseen`, `ranged`, `ally.adjacent`; `attack.weapon`, made with a weapon and not an Unarmed Strike,
  and `attack.weaponOrUnarmed`, made with a weapon or an Unarmed Strike, since #445).
  All must hold. `beyond5` was added to the list with R3, for Prone.

One engine function, `modifiers(state, creature, hook, situation)`, collects
every modifier that applies from four sources: the creature's features and
equipment (static, folded in by `derive`), its active conditions, and effects
currently on it. Each roll asks once and gets back the total and the list of
reasons, which is what the log already shows ("with Advantage (Pack Tactics)").

Advantage and Disadvantage keep their rule: any number of each cancels to a
normal roll.

The hook and tag lists are closed in the same way as effect steps.

Two more fields make a modifier precise about *what* it touches and *when
it is switched on*:

- `scope` narrows which rolls it applies to. A magic weapon's +1 applies to
  attacks with that weapon (`scope: { weapon: "self" }`). A weapon that makes
  your *other* weapon better says so (`scope: { weapon: "other" }`), and one
  that changes something unrelated to weapons simply names another hook
  (`on: "save.wis"`, `on: "speed"`, `on: "spell.dc"`). Scope can also select
  by weapon property, category, damage type, spell school or skill.
- `requires` says what state the source must be in: `carried`, `equipped`,
  `attuned` or `active` (see decision 6).

So arming a weapon can modify anything a hook exists for, including other
weapons, with no engine change per item.

### Decision 4: reactions by standing instruction first, prompts later

A reaction interrupts someone else's turn. Doing that properly means the
engine must stop half-way through resolving an action, wait for another
player, and resume. That requires rebuilding action resolution as a queue of
resumable steps stored in the game state, because a paused JavaScript
function cannot be saved, replayed or sent over a network.

That rebuild is the single largest piece of engine work in sight. This spec
does it in two stages:

- **Stage A (in this spec):** each creature carries standing instructions for
  its reactions, set on its sheet and changeable at any time, even off-turn:
  "take Opportunity Attacks: always / never / ask the DM", "cast Shield when
  an attack would hit: yes / no". The engine consults them and resolves
  without pausing. This covers Opportunity Attacks, Shield, Uncanny Dodge and
  similar "when X, do Y" reactions **(check which SRD reactions fit)**.
- **Stage B (a later spec):** true prompts for reactions that need a choice
  in the moment, such as Counterspell. Until then those are `manual`.

Stage A is cheap, stays replayable, and plays faster at a table than waiting
for a prompt on every enemy move.

**Amended after the coverage review** (`rules-coverage.md`): a large share of
class features, feats and monster abilities are decisions made *after* a roll
is seen (spend a resource on a hit, add a die to a failed check, reroll, take
a legendary action after another creature's turn). Standing instructions
cover the common cases, but the review shows prompts are not a niche need.
So task R2 builds action resolution as a queue of small steps stored in the
game state from the start, even though nothing pauses yet. That costs a
little more in R2 and avoids rebuilding it for stage B. Standing instructions
then become one way of answering a pause point, and a live prompt another.

#### Build notes: reactions, part 1 (amendment, stage A)

**What was built.** `packages/rules/src/reactions.js` holds the mechanism; the engine calls it at
two trigger points.

- *One Reaction a round.* `reactionUsed` (already in state) is spent when a reaction is taken and
  cleared at the start of the creature's own turn, as before. `canReact()` refuses a creature that
  is down, dead, has spent it, or is Incapacitated (or has a condition that includes it): SRD
  "Inactive". The sheet's Reaction pip shows it, as before.
- *What a creature can react with* (`reactionsOf`): the Opportunity Attack (any creature with a
  melee attack, built in), every known spell whose data has `reaction`, and every built feature
  whose grants include `reaction`. Considered in that order at a trigger; the first one its
  instruction lets fire and it can pay for is taken, and no more (one Reaction).
- *Standing instructions.* `e.reactions = { [reaction id]: when }`, set with
  `{ type: 'reactions', actor, set: { id: when } }` by the creature's controller or the DM, at any
  time, in or out of a fight, on or off its turn. Validated whole before anything changes. Values:
  `always`, `never`, `miss` (only for a reaction that adds to AC: only if it turns this hit into a
  miss), `ask` (Opportunity Attack only: the engine does not take it; a DM-only `manual` event says
  it could have, and the DM decides and applies it by hand). Only non-default values are stored.
  Defaults: `always` for a reaction that costs only the Reaction (Opportunity Attack, Uncanny Dodge,
  Deflect Attacks), `never` for one that spends a spell slot (Shield), so nothing is spent that
  nobody chose. Monsters keep `always` for the Opportunity Attack: no behaviour change.
- *Triggers.* `leave` (walk(): the Opportunity Attack, re-seated on the instruction) and `hit`
  (rollToHit(): after the hit is known, before the attack event and before damage). Shield's
  "targeted by Magic Missile" is the spell's `blocks` list, checked in `cast` after the cast event.
- *Resolution inside the triggering action.* No pause. A reaction spell's steps are begun on the
  effect stack above the frames already there, and `run(s, ev, kit, floor)` (new `floor`
  argument) runs only those, so the attack step that set it off carries on afterwards. Its events
  come between the triggering roll and the attack event (`reaction`, then `cast` with
  `reaction: true`, `effectStart`), and the attack event carries the Armor Class it was finally
  compared with. A damage cut is passed from the hit to the damage under it (`cut`, applied with
  the other adjustments before Resistance, SRD "Order of Application").
- *Consumers.* Shield (auto): the lowest slot it can use is spent (one slot a turn per caster, kept
  per creature off its own turn as `flags["slot:<id>"]`); +5 AC to the start of the caster's next
  turn, including against the triggering attack; while it lasts, Magic Missile does the caster no
  damage. Uncanny Dodge (auto): halves the hit's damage, rounded down, against an attacker it can
  see. Deflect Attacks (assist): cuts a hit whose damage includes Bludgeoning, Piercing or Slashing
  by 1d10 + Dexterity modifier + Monk level, rolled when it is taken; the Focus Point redirect is a
  choice in the moment and goes to the DM.

**Vocabulary added** (schema.js), the minimum for these three:

- `REACTION_TRIGGERS = ['hit']`: the triggers data may name. `leave` is the engine's own.
- A spell's `reaction: { on, blocks? }` (only with `time: 'reaction'` and a self target).
- A class feature's grant `reaction: { on, cut: 'half' | { dice, add? }, seen?, types? }`; `add`
  takes class amounts (`{ mod }`, `{ perLevel }`), which `derive()` bakes into the dice. A record's
  feature may carry the baked `reaction` (FEAT_FIELDS).
- Events: `reaction` { id, reaction, name, trigger, against?, amount? } (sent to players as anyone
  watching would see it; `amount` and its dice only for one of theirs), and `reactionsSet` (the
  DM's alone). `cast` may carry `reaction: true`.
- State version 14: `reactions` on a creature. Migration drops one that is not a record of words.

**Privacy.** An instruction is its controller's and the DM's. `playerView()` strips `reactions`
from every creature; `viewReactions(state, viewer)` gives a player those of their own creatures,
and the table server adds it to each player's view and patch beside their handouts (the one change
to `tables.js`). A Seen creature's record never had `reactionUsed` or `reactions`. Declining sends
nothing; `ask` is a DM-only `manual`; the event setting one is never sent. Tests prove each channel
(rules `reactions.test.js`, server `tables.test.js`).

**Settled.** Standing instructions are read at the trigger, never cached. A reaction that adds to
AC is considered before one that cuts damage, so with `miss` set Shield yields to Uncanny Dodge
when it would not help. A spell barred by Rage or by the one-slot-a-turn rule is passed over, not
refused. Halving rounds down on the total of the attack's damage, not part by part.

**Part 2 (stage B) needs.** Prompts: a pause point on the stack where a player answers in the
moment (Counterspell, and anything decided after a roll is seen: Dark One's Own Luck, the Deflect
Attacks redirect, Hellish Rebuke's choice to use a slot), with timeouts and what a hidden reactor
shows while the table waits. Triggers still to add then: `damaged` (taking damage from a creature
it can see: Hellish Rebuke), `cast` (seeing a spell cast: Counterspell), `fall` (Feather Fall),
and monster reactions as data (DEBT M3: Parry and the like fit the `hit` trigger with an AC
modifier). The client screen for setting instructions (below) and letting a player throw the
dice of a reaction (DEBT T6).

**Not built in part 1.** No screen sets instructions yet: the action is there and tested, and the
sheet's Reaction pip shows available or spent, but choosing "always / never / only if it misses"
waits for a sheet job.

#### Build notes: reactions, part 2 (amendment, stage B)

**How an action waits.** Not by a stack of resumable steps but by running the action again. When
an action reaches a reaction whose instruction is `ask` for a creature a player controls, the
engine throws a pause; `apply()` puts the whole state back as it was before the action (a copy
is taken first, only when some player's creature has an `ask` instruction, `mayAsk()`, or the
action is an answer), and stores `pending: { n, action, ctx, answers, ask }`. The answer,
`{ type: 'react', prompt: n, take: reactionId | null, slot? }`, runs the same action from the same
state with the answers given so far: the dice seed is part of the state, so the same dice fall,
and at each point where it asked before, the next answer is read instead of asking. An action may
ask several times; each answer adds one. So the waiting state is plain data that saves, sends,
undoes and replays exactly, no timer is in the rules package, and nothing half-done is ever kept.
The effect stack (decision 2) is unchanged and still empty whenever `apply()` returns.

**Settled.**
- *Who is asked.* Only a player, about a creature they control. For the DM's own creatures `ask`
  stays a DM-only `manual` event and nothing waits, so monster turns and the AI never stop on
  themselves, and a hidden monster's reaction can never hold the table up where players would
  notice. `ask` is now an option of every reaction. Its label is "Ask".
- *Who answers.* The reacting creature's controller or the DM (the DM's answer overrides; there is
  no other override). An answer must name the question's number, so a late answer to an earlier
  question is refused. A refused answer leaves the question waiting, unchanged. Time limits are
  the DM's (or a later server feature's): the engine has none.
- *What may happen while it waits.* Only the answer and what cannot change how the waiting action
  comes out: `say`, `note`, handouts, `askCheck`, `claim` and `release` (`WHILE_WAITING`). Setting
  an instruction, moving, ending a turn are refused. `aiStep()` returns nothing while it waits.
- *What is asked.* The player sees `{ n, reactor, trigger, options: [{ reaction, name, slots?, ac? }] }`
  and, by trigger: `hit` the attack's name, total, the Armor Class it beat and `crit`; `targeted`
  the spell (Shield's trigger names it); `leave`, `cast`, `damaged` nothing more. `by`, who set it
  off, only where the party knows of that creature. A `cast` question never says which spell: a
  creature sees a spell being cast, not what it is. At a hit with several reactions, if any says
  `ask` the player chooses among all that could be taken (a `miss` one only where it would turn the
  hit into a miss); otherwise the first is taken, as before.
- *What others are told.* Every other player gets `prompt: { waiting: true }` in their view and
  nothing else: not who, not why, not the waiting action. They get even that only when the party
  can perceive what set the question off (the triggering creature and the waiting action's actor are
  not hidden from the party); otherwise `null`, so an unseen attacker does not show itself by making
  the table wait (#154). A player who tries to act meanwhile is still refused because the table waits. The question event (`reactionAsked`) goes
  to the player asked alone, live and in the record; `reactionAnswered` is the DM's. The waiting
  step's history label is shown to no player; the answer's is the waiting action's label with
  ", after a reaction", naming nobody asked.
- *Counterspell* (trigger `cast`, new step `counter: "spell"`). Offered when a creature hostile to
  the reactor, within 60 feet and seen by it, casts a spell with V, S or M components through the
  engine's `cast` action, after the spell's costs are paid and before it takes effect. The caster
  makes a Constitution save against the counterspeller's spell save DC; on a failure the spell
  dissipates (`countered` event), the action or Bonus Action stays spent, and the slot is given
  back and does not count as the turn's one slot. The counterspeller's slot (level 3 or higher, its
  player may choose) is spent either way. Creatures are offered it in the table's order until one
  counters. Players are told a countered spell's name only if it was theirs.
- *Hellish Rebuke* (trigger `damaged`). After damage from a hostile creature it can see within 60
  feet, if still standing (and after any Concentration save), it casts at that creature: a
  Dexterity save, 2d10 Fire, half on a success, 1d10 more per slot level above 1.
- *Hostile only.* `cast` and `damaged` reactions are offered against hostile creatures only, so a
  player is not asked every time an ally casts or catches them in an area. Countering or rebuking
  an ally is the DM's.
- *Monster reactions* (DEBT M3). A pack monster's trait may carry
  `reaction: { on: 'hit', ac, attack?, manual? }`: it adds `ac` to its Armor Class against the
  attack that hit (not lastingly), only for `attack` rolls of that kind, and tells the DM `manual`
  (the rest of the reaction) when taken. Default `miss`: a Reaction that only adds to AC is taken
  when it turns the hit into a miss. "While holding a weapon" is not tracked: the engine assumes
  it, and the trait's text tells the DM to set it to `never` when the creature is disarmed. Wired:
  Parry (bandit captain, erinyes, gladiator, knight, marilith, noble, warrior veteran), Riposte
  (pirate captain; the Rapier attack is the DM's) and Whirlwind of Sand (mummy lord; the teleport
  and Blinded are the DM's).
- State version 15: `pending`, and `asked` (how many questions so far, for their numbers). The
  migration drops a `pending` that is not whole.

**Vocabulary added** (schema.js): `REACTION_TRIGGERS` gains `cast` and `damaged` (spells only; a
reaction spell set off by another creature is aimed at that one creature and has a range in
feet); the step `counter: "spell"`, only in a spell whose reaction is `cast`; a monster trait's
`reaction`. Events: `reactionAsked {id, n, to, ask}`, `reactionAnswered {id, n, take, by}` (DM),
`countered {id, spell, name, by}`; `reaction.trigger` may be `cast` or `damaged`.

**Not built in part 2.** Counterspell is offered only against spells cast through the `cast`
action: monsters' Spellcasting is the DM's by hand, and reaction spells (Shield, Counterspell
itself) are never offered to be countered. Monsters that cast Counterspell or Shield from their
stat block (Protective Magic) keep it as text. The Deflect Attacks redirect, Dark One's Own Luck,
Feather Fall (`fall`, built in wave 4 part 5) and the Shield Guardian's and Stone Giant's reactions are still the DM's.
No client screen asks the question yet (a client job); with the default instructions nothing
asks, so play is as before.

## Four more decisions, from play experience

Added after review by the project owner, who runs a campaign. Each is a
requirement the first four decisions did not answer.

### Decision 5: one model of space for size, height, flying and layers

> Replaced by [maps-and-objects.md](maps-and-objects.md), decisions 2 and 3,
> which design height and size together with walls and floors. Task R9 is
> now M6 and M7 there, both built. The text below is kept for the record.

A creature's position becomes `{ q, r, z }` and its body has a footprint.

- **Size and footprint.** Size (`tiny` to `gargantuan`) is data on the
  record. Each size has a footprint: the set of hexes it fills, anchored on
  one hex. Proposed: Tiny, Small and Medium fill one hex; Large three; Huge
  seven; Gargantuan twelve. The table is in the content pack, so it can be
  changed without touching the engine. Movement, reach, areas, opportunity
  attacks and "is this hex free" all work on footprints. Several Tiny
  creatures may share a hex.
- **Height.** `z` is feet above the lowest ground. Every hex has a ground
  height and may list further **surfaces** above it: a tree limb, a balcony,
  a bridge, a roof. A creature is either standing on a surface or in the air.
- **Movement modes.** A record has a speed per mode: walk, climb, swim, fly,
  burrow, plus `hover`. Moving up a tree is climbing to a surface; flying is
  moving through `z` with a fly speed. They are the same mechanism, which is
  why attacking from a tree and attacking from the air need no separate code.
  The DM's `setSpeed` writes a speed (or `hover`) onto the creature and also records it in
  `speedSet` (`{ walk?, climb?, swim?, fly?, burrow?: feet, hover?: true }`; `0` is a way taken
  away; a way set back to exactly what its sheet gives loses its key; an empty record is
  deleted; so for a built character a value equal to what the sheet gives is not recorded, and a later sheet change shows through, while a creature with no sheet keeps every value set). A creature remade from its sheet (`remake()`: equip, shield, attunement at a Short
  Rest, `setSheet`, level-up) is laid over with the record by the same code, so the DM's grant
  wins over the sheet. Nothing is inferred from the creature differing from its sheet. A form
  (`forms.js`) keeps the live numbers and puts them back as they were, DM grants included; a
  `setSpeed` made during a form is not recorded and ends with the form. Players are not sent
  `speedSet`. #451.
- **Distance** between two creatures uses all three axes. How vertical
  distance combines with horizontal is a table rule (decision 8), since
  tables differ.
- **Falling.** A flyer that cannot stay up (knocked Prone, Speed 0,
  Incapacitated, unless it hovers), or a creature whose surface is removed,
  falls to the next surface below and takes falling damage **(check the
  amounts and limits)**.
- Large creatures squeezing through small gaps, and being moved through by
  smaller ones, follow the size rules **(check)**.
- One creature can be **attached to** another (grappled and dragged,
  swallowed, carried, later mounted): its position follows the other's until
  the attachment ends.

What this does not include: line of sight, cover and light. Those need the
map's geometry and are the next spec; this decision gives them the `z` they
will need.

### Decision 6: equipment has states, and effects say which state they need

An item on a sheet is in one of four states, each including the ones before:

| State | Meaning |
|---|---|
| `carried` | in the pack; counts for weight |
| `equipped` | worn or held; a weapon is in a hand, armour is on |
| `attuned` | bonded, for items that require it; limited in number **(check the limit)** |
| `active` | switched on: a command word spoken, a charge spent, a mode chosen |

- A modifier, action or feature granted by an item names the state it needs
  (`requires`). A ring that does nothing until activated simply requires
  `active`.
- Changing state is an action in the game with its own cost (free, an
  action, a Bonus Action, a rest), so the engine enforces "you have not
  drawn that yet".
- Items may carry `charges`, a `recharge` rule, and `modes` (a staff with
  two settings).
- Hands are tracked: what is in the main hand and off hand decides which
  attacks exist and whether a spell's gestures are possible.

### Decision 7: forms, for animal transformation and anything like it

Turning into an animal replaces part of who you are for a while. The engine
models that as a **form** laid over the creature:

```js
form: { block: "brown-bear", rule: "wild-shape", ends: { on: "time", at: 1260 } }
```

- `block` is a stat block from the content packs.
- `rule` is an entry in a `forms` table that says, field by field, what
  comes from the stat block and what is kept from the character: ability
  scores, Armor Class, speeds, size, attacks, hit points or temporary hit
  points, proficiencies, features, whether spells can be cast, what happens
  to equipment. Different transformations (a druid's shape change, a
  polymorph spell, a lycanthrope's hybrid form) are different rows in that
  table, not different code.
- The playing record is `applyForm(derive(sheet), form)`. Size, footprint,
  speeds and attacks change with it, so a character who becomes a giant
  eagle can fly (decision 5) and one who becomes a buffalo fills more hexes.
- The form ends by its own rule: time, dropping to 0 hit points, a Bonus
  Action, or the DM. Ending restores the original record and carries over
  what the rule says (remaining damage, conditions).
- Monsters with more than one shape use the same mechanism.

### Decision 8: table rules are switches, and homebrew is switches plus packs

Tables differ. Each difference is a named option the DM sets for their table:

```js
rules: { encumbrance: "off", "spell-materials": "focus-or-pouch", flanking: "none", "critical-hits": "double-dice" }
```

- Options are declared in content packs with an id, a description, the
  allowed choices and a default. The SRD pack's defaults are the rules as
  written.
- The engine reads an option at a fixed list of **rule points** (initiative,
  critical damage, what a potion costs to drink, when a fight starts, how
  vertical distance counts, and so on). A homebrew pack may add a choice at
  an existing rule point; a new rule point is an engine change.
- Options named by the project owner, all off-by-choice:
  - **Encumbrance** is automatic when on. Every item has a weight; the sheet
    totals what is carried; the limit comes from Strength and size; going
    over applies a Speed modifier through decision 3. Nobody types a weight.
    Choices: `off`, `capacity`, and a stricter variant.
  - **Spell materials.** Choices: `ignore`, `focus-or-pouch` (the default:
    covered unless the component has a cost), `track` (costly components are
    inventory items and are used up when the spell says so).
- Player-side choices, such as whose death saves are rolled out of sight,
  are options too, read by the view layer.

Common house rules found in a survey of community lists are mapped to rule
points in `rules-coverage.md`.

## The combat tracker

The game already keeps everything a combat tracker shows: the order, whose
turn it is, hit points, conditions, what each creature has left this turn.
Today it is drawn as a strip of names. A proper tracker is a panel over the
same state and needs no new rules.

- **Tracker v1 (can be built now, by any agent):** a list in initiative
  order with health, conditions, whose turn, round counter, reaction used,
  and hidden creatures marked for the DM. DM controls on each row: damage
  or heal by a typed amount, apply to several rows at once, set a condition,
  skip, remove from the fight, reveal. Players see the same list through
  their view: health words for monsters, no hidden rows.
- **Tracker v2 (after R3 and R4):** effects with time remaining,
  concentration, targets of the current action, delaying a turn, grouped
  initiative for identical monsters, and a round-by-round history.

## Modularity

Quick entry and the character builder are separate front ends that both
produce a sheet. The engine only ever sees the record made from it. Either
can be rebuilt, replaced or extended later without touching the other or
the rules. The same is true of the tracker, the renderer, and each content
pack.

## Content packs

```
packages/rules/src/content/
  schema.js          the closed vocabulary and the linter
  terrain.js         terrain types (engine data, not rules content)
  srd52/
    pack.js          { id, name, version, license, attribution }
    conditions.js
    spells.js        (split by level when it grows: spells-0.js ... spells-9.js)
    monsters.js      (split by first letter when it grows)
    classes.js
    species.js
    backgrounds.js
    feats.js
    equipment.js     weapons, armour, gear
    magic-items.js
  index.js           loads packs and builds lookup tables by id
```

- Files are JavaScript modules that export plain data: objects, arrays,
  strings, numbers, booleans. **No functions, no computed values, no
  imports.** This keeps them loadable in the browser with no build step, and
  means a data pull request cannot contain logic. The linter enforces it.
- Ids are `kebab-case` and unique within their kind: `fire-bolt`,
  `goblin-warrior`. The current camelCase ids are migrated.
- Every entry carries `text`: what it does, in plain words. The SRD 5.2.1 is
  licensed CC-BY-4.0, so a contributor may use its wording with the
  attribution in `pack.js`; a short description written for this project is
  also fine.
- Every entry carries `source: "SRD 5.2.1"`.
- Every entry carries `checked`: `true` only when someone has compared every
  number in it against the SRD text. The coverage report counts unchecked
  entries, so accuracy is tracked separately from how much is entered.
- A table's state records which packs it uses. Homebrew goes in its own pack;
  nothing outside `srd52/` may claim to be SRD.

### A spell

```js
{
  id: "burning-hands", name: "Burning Hands", source: "SRD 5.2.1",
  level: 1, school: "evocation", classes: ["sorcerer", "wizard"],
  time: "action", range: "self", components: ["v", "s"],
  duration: "instant", concentration: false, ritual: false,
  target: { area: { shape: "cone", size: 15 } },
  effects: [
    { save: "dex", half: true,
      onFail: [{ damage: "3d6", type: "fire" }] },
  ],
  higher: { slot: { damage: "+1d6" } },      // per slot level above 1st
  tier: "auto",
  text: "A thin sheet of flames shoots forth ...",
}
```

Cantrips scale by character level with `higher: { level: { 5: "2d10", 11: "3d10", 17: "4d10" } }`.
A levelled spell cast with a higher slot adds `higher.slot` once per level
above its own: `{ damage: "1d6" }`, `{ heal: "2d8" }` or `{ times: 1 }`.

What the engine does with a spell today (task R2):

- Aims it: one creature in range, the caster, or an area. Cones, spheres,
  cylinders, emanations, lines and cubes are laid out on the hexes (see the
  build notes on the vocabulary below for lines and cubes).
- Charges for it: the action or Bonus Action, the slot, the range. Spells
  cast as a Reaction are refused as actions: one with a `reaction` trigger is cast by
  standing instruction (Decision 4 build notes), the rest go to the DM; spells that take longer than a
  turn can only be cast outside a fight.
- Runs its steps. In an area, damage is rolled once and shared.
- Says what it did not do. A `manual` step shows its text to the table. A
  step the engine cannot run yet, the part of a condition it does not apply,
  a `when` it cannot judge, a spell marked `assist`, and a duration it
  cannot time each produce a note to the DM.

### A spell's roll (amended 20 November 2026, #605)

A spell has one optional field, `roll`, that says what it turns on, so a list can show it as plainly as the level:
`"attack"` (the caster makes a spell attack roll), `"save:str"` to `"save:cha"` (the target makes that saving throw) or
`"none"` (no attack roll and no saving throw). `SPELL_ROLLS` in `content/schema.js` is the list, `lintSpell` checks it, and the
reader says it in words ("Its roll: the target makes a Dexterity saving throw").

- **One value.** A spell with two rolls takes the one that decides whether it works: Ice Knife is `attack` (its Dexterity save
  follows, hit or miss), Wall of Ice is `save:dex` (its Constitution save comes second). The spell's `text` names the other.
  A spell whose rolls come only from options (Arcane Hand's Clenched Fist) takes the roll of its first option.
- **Which roll the tag names.** The roll that decides, when the spell is cast, whether it works on its target. A save made only on
  later turns, only to escape, or only by an unwilling creature is still named when it is the spell's only way to resist
  (Levitate, Enlarge/Reduce: `save:con`). A save that applies only to one optional mode or a side case is `none`, and the text
  names it: Forcecage and Magic Circle (a creature escaping), Power Word Stun (the save only ends it later), Heat Metal (the damage
  is automatic; the save decides dropping the object), Wall of Stone, Control Water, Detect Thoughts (probing), Haste and Beacon of
  Hope (Advantage on saves is not a save the target makes). Melee spell attacks the caster makes each turn count as `attack`
  (Spiritual Weapon, Flame Blade, Conjure Fey).
- **It may not contradict the steps.** An attack step makes it `attack`; otherwise a save step that runs when the spell is cast (a top-level one, not inside another step's branch and not a
  zone's later turns) makes it one of those saves. A spell with no attack or save step (a `manual` one, or one that rolls nothing) may say any roll, since the steps do not
  show it. `spell-roll.test.js` holds all 339 SRD spells to this, so the data cannot drift.
- **Optional for homebrew.** When a spell does not say, `spellRoll(def)` (`effects.js`) reads the steps: an attack step, else the
  first save step, else `none` for a spell with no manual step, else nothing (null; the list shows no tag). `SPELLS[id].roll`
  and `spellRoll(id)` (`content/index.js`) give it for any spell, a table's homebrew included.
- **The screen.** A tag the size of the level: "Attack", "DEX save" or "No roll", in words and with a shape of its own (a solid
  outline, a double one, a dotted one), never colour alone, in every theme. Where it shows is in `docs/specs/spells-on-the-sheet.md`.

### A monster

```js
{
  id: "wolf", name: "Wolf", source: "SRD 5.2.1",
  size: "medium", type: "beast", cr: 0.25, xp: 50,
  ac: 12, hp: 11, hitDice: "2d8+2", speed: { walk: 40 },
  abilities: { str: 14, dex: 15, con: 12, int: 3, wis: 12, cha: 6 },
  saves: {}, skills: { perception: 5, stealth: 4 }, senses: { darkvision: 60, passivePerception: 15 },
  traits: [
    { id: "pack-tactics", name: "Pack Tactics",
      modifiers: [{ on: "attack.roll", op: "advantage", when: ["ally.adjacentToTarget"] }],
      text: "..." },
  ],
  actions: [
    { id: "bite", name: "Bite",
      target: { creature: { reach: 5 } },
      effects: [{ attack: "melee", bonus: 4,
        onHit: [{ damage: "1d6+2", type: "piercing" },
                { condition: "prone", when: ["target.sizeAtMost.large"] }] }],
      text: "..." },
  ],
  tier: "auto",
}
```

Multiattack is an action whose effect is a list of other action ids.
Recharge, legendary actions and lair actions are fields the format reserves
now and the engine treats as `manual` until built.

#### Build notes: monster actions, Multiattack, Extra Attack (amendment)

Settled when monster actions were made to run from their data (DEBT M1 to M4, C1):

- **Actions run like spells.** A creature made from a pack monster carries its
  actions (everything but `text`). The engine action `{ type: 'act', actor,
  action, target? | hex? }` runs the action's effect steps through the effect
  runner: a weapon attack step uses its own `bonus`, a save its own `dc`, reach
  and range come from `target.creature`, and areas are aimed as a spell's are.
  It costs the action. The old `attack` action, given the id of one of a
  monster's actions, does the same; for a creature with flat attack records
  (characters, and creatures saved without a template) nothing changed. A
  creature's Opportunity Attack is its first melee attack action. The flat
  `attacks` summary of a monster stays, for screens and old saves; the engine
  does not use it for a creature that has actions.
- **Multiattack** is an action with `multiattack` and no `target` or `effects`:
  a list of `{ action, times }`, where `action` is the id of another action of
  the same creature or a list of ids ("any of these", for "in any
  combination"); or `{ or: [list, list, ...] }`, alternatives ("it can replace
  one attack with..."). An entry may not name a Multiattack, a Bonus Action, or
  an action with a recharge or uses: the SRD's "if available" stays text.
  Using it spends the action and puts the attacks in `encounter.budget.attacks`
  as alternatives of `{ action, left }`. Each later `act` that one of them
  allows spends from every alternative that allows it (its narrowest entry) and
  drops those that do not, so the choice between alternatives is made attack by
  attack, each at a target chosen then, with movement in between. Whatever is
  left when the turn ends is lost: the budget is rebuilt at every turn.
- **Extra Attack** is `features.extraAttack: n` on a character record (1 to 3).
  The first `attack` of a turn spends the action and leaves
  `[[{ action: null, left: n }]]` in the same budget; `null` allows any attack.
  Sneak Attack is still once a turn.
- **One hit, one instance of damage.** Damage steps that follow one another in a
  list land together (`damage()` takes a list of parts): each part is resisted
  and logged on its own, but a dying creature fails one death save for the hit
  (two on a critical hit) and Concentration is tested once, against the total.
- **Recharge, uses, Bonus Actions:** an action may have `recharge: [min, 6]`
  (spent on use, rolled for at the start of each of the creature's turns,
  `recharge` event), `uses: { per: 'day', n }` (counted in `creature.charges`;
  nothing restores it yet), and `time: 'bonus'` (costs the Bonus Action).
- **Areas** of monster actions: `target.area.range` (feet) says how far away a
  sphere or cylinder may be centred. Without it the engine has nothing to aim
  and the DM applies the action. Lines and cubes: see below.
- **Condition immunities:** `conditionImmune: [conditions]` on a monster. The
  engine refuses those conditions (a `note` says so) and the DM cannot set them.
- **Views.** A monster's actions are never sent to players (the seen record is
  an allow list), nor what a Multiattack left (`budget` is sent only for one of
  their own). The `act` event is sent as its name, hexes and targets. Saves
  after an `act` or an attack are redacted as after a cast. A `manual` event
  from a creature that is not one of theirs goes to the DM only, because a
  monster's action text carries its numbers.
- **State version 10:** `migrate()` gives a creature with a pack template its
  actions and condition immunities.

#### Build notes: the vocabulary, extended (amendment)

Settled while widening what spells and monster actions can say (DEBT S1 to S7, M11). Each
entry names what was added to `schema.js` and what the engine does with it.

- **Lines and cubes** (S3, M11). `area.shape: 'line'` takes `size` (its length) and `width`
  (feet, 5 when not given). It starts at the edge of the caster's space, so a Large or larger
  creature's line starts at its front, and runs toward the hex aimed at; the hexes in it are
  those whose centres lie inside the strip (a centre exactly on its edge counts on one side
  only, so a 5-foot line is one hex wide in every direction). Aimed at a height (`hex.z`), or
  at a hex whose ground is higher or lower, it tilts: its length is measured along the tilt,
  and it catches a creature whose body it passes through. A line with a range (Wind Wall: a
  wall of any shape placed at a distance) is not laid out; the DM places it.
  `area.shape: 'cube'`: the SRD puts a cube's point of origin on one of its faces, outside it.
  A Self cube (Thunderwave) starts at the edge of the caster's space and extends `size` feet
  the way it is aimed, as wide, from the caster's height up. A cube with a range (Entangle,
  Hypnotic Pattern) is placed by its near face: the hex aimed at must be within range, is in
  the cube, and the cube extends away from the caster, rising `size` feet from the ground (or
  the height) aimed at. A 20-foot square on the ground is entered as a 20-foot cube.
  Three more area fields: `exceptCaster: true` ("each creature other than you", Entangle);
  `choose: n` (up to n creatures of the caster's choice in the area, Slow) and `count: n` (n
  such shapes arranged by the caster, Fire Storm's ten cubes), both of which keep the spell
  with the DM until the engine can take the choice. One situation tag, `target.seesSource`
  (the target can see the effect's source), which the engine cannot judge until sight is
  built: a step under it is handed to the DM for each creature, as any unjudged tag is.

- **More than one target** (S2). `target.creature.count` (1 when not given) is how many
  creatures a spell or action aims at; `repeat: true` makes the count one of rays, darts or
  beams, so one creature may take several (Magic Missile, Scorching Ray, Eldritch Blast);
  `within` (feet) keeps every target after the first that near the first (Chain Lightning).
  `higher.slot.targets` adds so many per slot level above the spell's own, and
  `higher.targets` gives the count by character level (Eldritch Blast: 2, 3 and 4 beams at 5,
  11 and 17). The `cast` and `act` actions take `targets: [ids]` (or `target`, one); each entry
  runs the effect steps once, in the order given, so two darts at one creature are two
  instances of damage. Damage from steps that are not attack rolls is rolled once for all the
  targets when they are distinct (SRD "Damage against Multiple Targets"); a ray or dart rolls
  its own. An area with `choose: n` takes `targets`, those of the creatures it catches the
  caster picks (Slow, Mass Cure Wounds); without a list it takes everyone caught if that is no
  more than n. A `manual` step reached for several targets of one effect is shown to the
  table once. The client adds a target for each tap until the count is reached, with a Cast
  button to go with fewer.

- **Dice in a modifier** (S1). An `add` modifier's `value` may be dice, `"1d4"` or `"-1d4"`.
  `modifiers()` never rolls (asking what applies must change nothing, and the client asks
  too); it lists them in `dice`, and the engine rolls them each time it makes the roll they
  apply to (attack rolls, saving throws, ability checks, death saves). The roll's event gets
  `extra: [{ name, dice, roll }]`. A passive score is not a roll: dice do not count there.
  Players are sent `extra` only on rolls of their own creatures (the view's allow lists).
  A new hook, `save`, applies to every saving throw (Bless, Bane), death saves included.
  Death saves now read `save.death` and `save` (Exhaustion's penalty, Foresight).
- **Scope, and a choice made in casting** (S7, S5). A modifier's `scope: { skill }` or
  `{ ability }` limits it to checks (or saves) with that skill or ability. A spell's
  `choice: { of: 'skill' | 'ability' | 'damageType', from? }` is made when it is cast: the
  `cast` action carries `choice`, which the engine checks against the list and puts wherever
  the steps say `"chosen"` (in `scope.skill`, `scope.ability` or a modifier's `types`).
  Guidance, Enhance Ability, Resistance, Protection from Energy. A chosen damage type in a
  `damage` step is not built yet. The client shows the choices as a menu beside the hint.
- **Adjusting damage taken.** An `add` on `damage.taken` (a number or dice, with `types`)
  changes the damage of a part of those types before Resistance and Vulnerability (SRD order
  of application), once per instance of damage; `once: 'turn'` limits it to once a turn,
  recorded in the turn's flags (the Resistance cantrip). The damage event says so in
  `adjusted`, which players are not sent.

- **Temporary Hit Points** (C5, S5). A creature's `tempHp` (none when absent). Damage takes
  them first and the rest goes to Hit Points; the damage event says how much they soaked
  (`temp`, sent to the DM only). They do not add up: a creature given some keeps the larger
  amount (the SRD lets it choose, and the engine chooses the larger). Healing never restores
  them, they never wake a creature at 0 Hit Points, and the massive-damage rule counts only
  what reached Hit Points. They last until spent or a Long Rest; from a lasting effect
  (`tempFx`, a part `{ target, temp: true }`) they vanish when it ends. A `tempHp` step
  (dice, `addMod` for the spellcasting modifier) grants them; `higher.slot.tempHp` adds per
  slot level. The DM setting Hit Points leaves them alone. Event `tempHp` (DM only until the
  view sends it). Shown on the sheet, the dock and the tracker.
- **A Long Rest for monsters** (M3). The `rest` action takes `ids`, who rests (the party when
  not given). A monster that rests gets its Hit Points back, its uses per day
  (`creature.charges`) and its spent recharges. The DM panel has "Long rest (everyone)".

- **`min` and `max`, and the hooks nothing read** (S7). `modifiers()` returns the largest
  `min` and the smallest `max`; Armor Class, Speed, the spell save DC and the spell attack
  bonus are kept within them (Barkskin: AC at least 17). `spell.dc` and `spell.attack` are
  read when a spell is cast. `hp.max` with `add` moves the Hit Point maximum and current Hit
  Points together (Aid), and back when the effect ends, current Hit Points staying within
  the maximum; the part records `hpMax`; event `maxHp`. `higher.slot.value` adds to the first
  modifier's number per slot level above. `damage.dealt` with `add`: with `types`, an extra
  part of damage of that type; without, added to the first part; dice are doubled on a
  critical hit. Two tags for it: `attack.hit` (the damage comes from an attack roll that hit)
  and `attack.weapon` (made with a weapon). A modifier step with `to: 'caster'` puts the
  modifier on the caster, and `against: 'target'` makes it hold only against the spell's
  target (Hex, Hunter's Mark). `save.death` was wired with the `save` hook (above). `carry`
  is still unread: there is no encumbrance yet.

- **Turn boundaries** (S5). A `modifier` step may carry `ends` as a `condition` step does
  (`turnStart` or `turnEnd` of the target, or of the source with `of: 'source'`, or a repeat
  `save`). A part records the turn it was made in (`born`), and a `turnEnd` boundary of that
  same turn does not end it, which is what "until the end of your next turn" means (and "its
  next turn" for a creature affected during its own turn). When an effect's time runs out, a
  part with its own turn boundary keeps to it and the effect stays until it ends (Guiding
  Bolt: "1 round", but "before the end of your next turn"). Something with no duration of its
  own whose steps end at a turn boundary or on a save (Ray of Frost, a mephit's Blinding
  Breath) gets an effect `bound` to its parts, which ends when they do; it is announced only
  if it put something on someone. Monster actions get one too, so their timed conditions are
  timed instead of handed to the DM. A modifier with `uses: 1` is used up by the first roll it
  applies to (Guiding Bolt's Advantage, Vicious Mockery's Disadvantage).

- **Lasting zones** (S4), in `zones.js`. A spell with `zone: { on, once?, atCast?, spare? }`
  leaves its area in place for its duration as `fx.zone` on its effect: the hexes it was laid
  out on (and its height), or, for an Emanation, the caster it moves with. Its own effect steps,
  scaled and with the caster's choices made, are stored with the caster's DC and attack as they
  were when cast, and run against one creature when it enters the zone (walking in, being
  pushed in, or the zone moving onto it: before and after every step of a walk or a push the
  engine compares which zones hold whom), or when its turn starts or ends there (`on`).
  `once: 'turn'` is "a creature makes this save only once per turn" (recorded by turn).
  `atCast`: it also works on everyone in it as it appears (Moonbeam); otherwise appearing is
  not entering (Web, Spirit Guardians). `spare`: the `cast` action names creatures it leaves
  alone (`spare: [ids]`; the client spares the caster's side). A walk stops where a zone goes
  off on the walker, as it does at a trap. A zone that goes off while another effect is being
  resolved (pushed in by Thunderwave) waits in `s.zoneQueue` until that effect is done, so the
  stack is never run from inside itself. Whatever a zone's steps put on a creature is a part
  of its effect and ends with it (Web's Restrained ends with the spell). Event `zone` (DM
  only); players are not sent `fx.zone`. A `damage` step may say `type: 'chosen'` with a
  `choice` of damage type (Spirit Guardians' radiant or necrotic).
  Not built: moving a zone after it is cast (Moonbeam's Magic action), a zone that changes
  something while a creature is inside it (Spirit Guardians' halved Speed; Difficult Terrain and
  obscuring came with #165, `terrain`),
  walls of free shape (Wall of Fire). The renderer draws each zone in the state it is given (a tinted patch by damage type, name on hover or tap); players are not sent zones yet.

#### Build notes: what the party's spells asked for (amendment, #165)

Settled while adding the general vocabulary the party-spells table in `docs/DEBT.md` asks for
(issue #165). Each part has a linter rule and tests through `apply()` in
`packages/rules/test/spell-vocab.test.js`.

- **`teleport` step.** `{ teleport: feet, see?: true, blocked?: [steps] }`, only in the own list of
  steps of a spell aimed at its caster (the linter says so). The `cast` action names the
  destination in `hex`, the field an area spell is aimed with (`hex.z` asks for a height, as `move`'s
  `to` does; otherwise the surface in that column nearest the caster). It is checked before anything
  is spent (`teleportSpot`): within `feet` of where the caster stands (height counted by the table
  rule), not the hex it is on, ground or air its whole body fits in, inside the arena while it is in
  a fight, a space it can see when `see` is set (sight.js, `canSee` on a stand-in of its size at that
  place), and not a space taken by a creature it knows of. A player may name only a place the party
  has been shown (not in an unrevealed region), and is told no more than that about any other. The
  SRD Teleportation rules: no movement is spent, nothing provokes an Opportunity Attack, the creature
  arrives as one `moved` event with a one-hex `path` and `teleport: true` (the view filters it as any
  `moved`: under the line-of-sight rules a player is sent it only where the place is in view). If a
  creature it could not know of stands there, it arrives as intended and shares the space for now,
  and the DM alone is told to settle it (amended by #786 wave 4 part 4: landing anywhere else, or not
  moving, would tell the players something is there; a twin test casts Misty Step and Teleport onto a
  hidden creature and onto a bare cell), unless the step has `blocked`, whose steps then run on it
  and it stays (Dimension Door's 4d6 Force). If the space holds a creature it knew of (filled since
  the cast was checked), it takes the nearest unoccupied space, the first found on the nearest ring. Landing in a
  zone sets the zone off as walking in does; a thing on the floor that goes off when stepped on is
  told to the DM instead (it is not run from inside a spell). Landing in the air: it falls, by the
  engine's gravity after the action. Landing in the arena from outside a fight joins it. A cast with
  no `hex` spends what the spell costs and hands the move to the DM (a `manual` event), so a client
  that does not yet aim teleports still casts the spell. `spellProfile()` gives
  `teleport: { feet, see }` so a client can arm a hex pick. A destination off the map, passengers and
  "a place you can describe" stay with the DM. Not run: a teleport aimed at another creature.
- **`cure` step.** `{ cure: [conditions] }` ends those conditions on the creature it works on
  (Heal: Blinded, Deafened, Poisoned), or `{ cure: ["chosen"] }` with the spell's
  `choice: { of: 'condition', from: [...] }` (Lesser Restoration's one of four; `condition` is a new
  kind of choice, made in the `cast` action's `choice` as the others are, and the client's choice
  menu shows it with nothing new). A condition it does not have is passed over; one a lasting effect
  holds ends with that effect's part, and an effect with nothing left ends (Hold Person). Exhaustion
  is not ended this way (a spell lowers it by levels). This is the spell-step twin of the class
  features' `cure` (Lay On Hands' pool), which stays a pool option.
- **A save scoped to a condition.** A modifier on `save` (or `save.<ability>`) may say
  `scope: { condition }`: it applies to a saving throw made to avoid or end that condition
  (Protection from Poison's Advantage against Poisoned). A save step is about the conditions in its
  `onFail`; a repeat save of a condition's `ends` is about that condition; a Countercharm reroll
  is about the conditions it rerolls against. `savingThrow()` takes them as `about`.
- **A rider on a kill.** A `damage` step may have `onZero` (steps run on its target when this
  damage took it from above 0 Hit Points to 0) and `onKill` (when it was alive and this damage
  killed it, by the engine's rules: a monster at 0, a character by massive damage or death saves).
  Damage steps that land together share them; a successful save's half damage counts (the branch
  runs at full, not halved). Two steps that only make sense there (the linter keeps them under these
  branches): `kill: true` (it dies outright, a character at 0 Hit Points too: Disintegrate) and
  `remains: 'frozen-statue' | 'dust'` (what is left of the body, `creature.remains`, event
  `remains`; players see it on a creature they know of, in the seen record and the event). Cone of
  Cold's statue and Disintegrate's dust. The DM's `setHp` raising a dead creature clears `remains`.
  Who can revive dust (True Resurrection, Wish) is not enforced: the engine has no revival step.
  `remains` is a new optional field on a creature; old saves lack it and need no migration, so the
  state version stays 17.
- **Terrain and obscuring on an area** (`terrain.js`). A spell may say
  `terrain: { difficult?: true, obscured?: 'heavy' | 'light', lasts? }`: while its lasting effect
  runs, its area (laid out as for its steps, one shape that stays where it was laid out: not an
  Emanation, not `count` or `choose`) is Difficult Terrain and/or Heavily or Lightly Obscured. It is
  `fx.terrain` on the effect: `{ area, hexes, origin, difficult?, obscured? }`, with the height of a
  cylinder, cube or sphere judged from where it went off, as a zone's is. An instant spell says how
  long with `lasts: 'nextTurnEnd'` and gets an effect of its own that ends at the end of the caster's
  next turn (Ice Storm's hail; a part `{ target: caster, ends: { on: 'turnEnd', of: 'source' } }`
  that holds nothing). **Movement:** a walking step onto such ground costs double (`moveOptions`;
  Difficult Terrain does not stack with a crowd or a step up); a flyer is not on the ground.
  **Sight:** by the SRD, a creature trying to see something in a Heavily Obscured space is Blinded
  for it: `sees()` says `{ see: 'no', why: 'obscured' }` when every part of the target is in one, and
  'dim' (Lightly Obscured) for a light one, whatever the light. Blindsight sees in it; Truesight
  does not. Only the target's space counts (the SRD's wording), so a creature in the fog sees out.
  That feeds everything sight feeds: attack rolls (Unseen Attackers and Targets), Hide (a creature
  in the fog may Hide), Opportunity Attacks, a teleport's "a space you can see", and, under the
  `light` sight rule, which creatures players are sent (the vision cache is keyed on the effects that
  obscure). Under the `los` rule players' view of creatures is line of sight only, as it is for
  darkness. What a player is shown of the map tiles in fog is unchanged (the client is not sent
  `fx.terrain` and has nothing to draw it with yet). Ice Storm, Grease, Sleet Storm, Fog Cloud, Web,
  Entangle.
- **`endConcentration` step.** `{ endConcentration: true }`: the creature it works on loses
  Concentration on whatever it holds (Sleet Storm's failed save).
- **Ending on damage, and "fighting it".** An `ends: { on: 'damaged' }` may say `by: 'source'`:
  only damage from the effect's source or a creature on its side ends it ("until you or your allies
  damage it": Charm Person, Charm Monster). Damage from no creature (a trap, the DM's `harm`) does
  not. `ends: { on: 'save', save, at: 'damaged' }` repeats the save whenever the creature takes
  damage, the part ending on a success ("ending the spell on itself": the Dominate spells); the save
  event says `against`. A save step may say `advantageIf: [tags]`, Advantage when every tag holds,
  with a new tag `target.fought`: a fight is on, the target is in it, and it is hostile to the
  source. That is how the engine reads the SRD's undefined "if you or your allies are fighting it";
  a DM who reads it otherwise overrides by hand. Not built: a creature's attitude (Friendly), the
  Dominate spells' commands, and their longer Concentration from a higher slot.

#### Build notes: Mage Armor, Spare the Dying and Light (amendment, #674)

Three spells the engine used to hand to the DM, built to SRD 5.2.1 with the smallest additions to the vocabulary. Tests through
`apply()` in `packages/rules/test/mage-armor-spare-light.test.js`.

- **Op `baseAc`.** `{ on: 'ac', op: 'baseAc', value: { base, ability } }`, only in a modifier step (a trait, grant or aura is
  refused: the engine holds the number only for a creature a spell touched). The creature's base Armor Class becomes `base` plus
  that ability's modifier if that beats the base its own way of working it out gives; "you can benefit from only one" way
  (SRD, Rules Glossary, Armor Class) is read as the better. `derive` records that base as `acBase` (the armour's, or 10 + Dexterity,
  or the best Unarmored Defense, before a Shield and what features and items add); the spell replaces it and the rest still adds.
  `acOf` does the sum. The modifier is put on only a built character with no armour and not in a form. Any other creature (a
  monster, a hand-typed record, one in armour) gets a `manual` event and nothing is applied. Willingness is the table's.
- **`ends: { on: 'armour' }`**, for a modifier step: the effect ends when its creature is made again wearing armour (`donned`,
  `engine/sheets.js`, run by every route that remakes a character: `setSheet`, `equip`, `editCharacter`, `refresh`).
- **Step `stabilize: true`.** A creature at 0 Hit Points that is not dead becomes Stable (the `stable` status, the Death Saving Throw
  counts start again, a `cond` event). One that is up or already Stable is left, and a `note` says why: the cast still spends the
  action (the engine does not refuse a cast at an unhurt creature). Dead is refused at the cast, as for every spell.
- **`higher.range`.** The spell's range in feet by character level (Spare the Dying: 30, 60, 120), read by `rangeAt` in `effects.js` for
  the cast, the list of who can be aimed at, and Distant Spell.
- **Step `light: { bright, dim }`, with `replaces?: true`.** The creature it works on carries that light while the lasting effect
  runs, and it goes out with it (a `light` part, `durations.js`). `replaces`: the same caster casting the spell again ends the earlier
  casting. A creature carries one light in the engine: one already carried (`setLight`) is not replaced and the DM is told.
  Not built, so the DM's: Light on an object that lies elsewhere or is in someone's hands (the engine keeps the light on the caster, as
  if carried), its colour, covering it, the Large-or-smaller limit. SRD 5.2 has no saving throw for a hostile creature's object, so
  none is asked.
- **The Armor Class shown.** `ac` stays the creature's own number. The view adds `acNow` (the number that applies, from `acNow` in
  `engine/rolls.js`) and `acWhy` (the names of what changed it: Mage Armor, Barkskin) for every party creature where they differ;
  the DM works it out from the whole state (`acShown`). The sheet, the card and the attack log print it. A character saved before
  `acBase` existed has it worked out again from its sheet (`acBaseOf`), so no state version changed. That is done with the content lent
  at the moment (a table's homebrew, inside `using`) and trusted only when nothing is missing and the sheet gives the creature's own `ac`
  and armour; otherwise Mage Armor goes to the DM. A legacy character with homebrew gear may need a refresh (`refresh` writes `acBase`).
  A null or a failure is never kept; a kept answer is checked against `ac` and armour on every use, since `sheet.items` is emptied in
  place for a creature that vanishes or goes to a pocket dimension (`engine/resolve.js`).

#### Build notes: a creature-type limit on a target (amendment, #727)

A spell aimed at creatures may say which creature types it works on. Tests through `apply()` in
`packages/rules/test/target-types.test.js`.

- **`target.creature.types`.** A list of creature types, for a spell only (an area's `types`, above, stays for any action). A creature's
  type is its own `type`, else its stat block's, else Humanoid for a character (`creatureType`, `engine/world.js`); a creature in a form
  keeps its own type, as the SRD's Wild Shape says.
- **An invalid target** (SRD 5.2.1, Spells, "Invalid Targets"). The cast is not refused: the action, the slot and the components are
  spent as aimed, a hostile cast starts the fight as any does, and the steps do not run on a creature of another type. Where the
  spell's first step is a save with no half damage and nothing on a success, a `save` event is written for that creature with
  `success: true` and `invalid: true` and no die is rolled; otherwise a `note` says the spell did nothing to it. `effectStart` names
  the targets as aimed. A player who does not run the creature is sent the outcome alone, as for any save (`view.js`), so an invalid
  target and a made save read the same; the DM and the creature's own player see the mark.
- **A type the engine cannot tell** (a hand-typed creature with no `type` and no stat block): treated as valid, and a `manual`
  event tells the DM.
- **The monster AI** does not pick a spell with this limit (`castShape`, `ai.js`); the DM casts it for the monster.
- **Entered with it:** Hold Person (now `auto`), Charm Person, Dominate Person (Humanoid), Animal Friendship, Dominate Beast (Beast).
  Animal Friendship's charm also ends on damage from its caster's side (`ends: { on: 'damaged', by: 'source' }`, already in the
  vocabulary). Not built: a limit that changes the roll and not the target (Blight's Plant, Shatter's constructs), and wards against
  creature types (Protection from Evil and Good).
- **Not checked, not built** (#736). Animal Friendship cast with a higher slot on several Beasts: the SRD's "the spell ends" ends it on
  all of them when the caster's side damages one; the engine ends the charm on the damaged Beast alone (`ends` belongs to a part, and
  no part can end its whole effect), the entry is `assist` and says so, and the DM ends the rest (DEBT W39). Dominate Beast and Dominate
  Person are cast at a creature of the wrong type and of the right one in `target-types.test.js`.
- **Homebrew** (fix round 1). The field is in the strict-mode guard tables of `schema.js`, as an area's `types` is: its type is a list of
  text (`HOMEBREW_TYPES.creature`) and its length ceiling is the number of creature types, 14 (`HOMEBREW_LENGTHS['creature.types']`).
  That shape is also a creature's action's, where the linter refuses the field; the reader says so of such an action as a problem
  (`creatureAim`, `reader.js`), and the reader's golden monster "Flawed Reaver" has one.

#### Build notes: Jack of All Trades (amendment, #732)

Tests in `packages/rules/test/jack-of-all-trades.test.js`.

- **Tag `check.unskilled`.** A check that names a skill and uses none of the creature's proficiencies: not its own in that skill, not a
  monster's listed bonus, not a tool it is proficient with, not one a `proficient` modifier lends for a time. A check that names no
  skill (a plain ability check, Initiative) is not one: the SRD's sentence asks for "a skill proficiency you lack". The maker of the
  roll says whether a proficiency was used (`sit.proficient`: `abilityCheck` in `engine/features.js`, `passive` in `engine/rolls.js`);
  where it does not, the tag is not known to hold and the modifier is not applied.
- **Amount `{ prof: 0.5 }`.** Half the Proficiency Bonus, rounded down (`amount`, `derive.js`). No other fraction is taken.
- **Jack of All Trades** is that modifier on `check`, and is `auto`. A passive score counts it.

#### Build notes: Death Ward (amendment, #726 job 3)

Tests in `packages/rules/test/death-ward.test.js`. SRD 5.2.1, Death Ward: "The first time the target would drop to 0 Hit Points before
the spell ends, the target instead drops to 1 Hit Point, and the spell ends. If the spell is still in effect when the target is
subjected to an effect that would kill it instantly without dealing damage, that effect is negated against the target, and the spell
ends."

- **Hook `hp.zero`.** Asked when damage would take a creature from above 0 Hit Points to 0 (`damage`, `engine/resolve.js`), and by a
  `kill` step (`kill`, `engine/rolls.js`). It takes one shape, `{ on: "hp.zero", op: "min", value: 1, uses: 1 }`, and only as a
  modifier step (a spell's, an action's): the linter refuses any other op or value, a `when`, a missing `uses`, and the hook in a
  trait or a feat's grant, where nothing would use it up.
- **On damage.** The creature is left at 1 Hit Point, however large the damage (no death from massive damage: it never reaches 0).
  The `damage` events of that hit carry `hp: 1`, a `note` on the creature says "Death Ward: 1 Hit Point left instead of 0", and the
  part is used up (`useUp`), which ends the spell (`effectEnd`, "it was used"). Then the hit goes on as for any creature still up:
  the Concentration save, a reaction to the damage.
- **On a `kill` step.** Nothing happens to the creature, a `note` says "Death Ward: not killed", and the part is used up.
- **Not asked:** when the DM sets Hit Points (`setHp`: the DM's word); for a creature already at 0 Hit Points (it is not dropping to
  0: the damage counts against its Death Saving Throws and the ward stays); when its Hit Point maximum is lowered.
- **Before Relentless Rage.** A warded, raging barbarian is left at 1 by the ward; no Constitution save is made and no use counted.
- **Several wards on one creature** (two casters) all answer the same drop and all end.
- **Death Ward** is `assist`: the engine does all of the above, and a death the DM applies by hand from a `manual` entry (Power Word
  Kill, a monster's text) is the DM's to undo, ending the spell with `endEffect`.
- **The reader** has the hook's words; the golden spell "Many Blessings" and the golden monster "Cinderjaw Hound" (its Smoke Step) carry one.

#### Build notes: Dispel Magic (amendment, #726 job 5)

Tests in `packages/rules/test/dispel-magic.test.js`. SRD 5.2.1, Dispel Magic: "Choose one creature, object, or magical effect within
range. Any ongoing spell of level 3 or lower on the target ends. For each ongoing spell of level 4 or higher on the target, make an
ability check using your spellcasting ability (DC 10 plus that spell's level). On a successful check, the spell ends. Using a
Higher-Level Spell Slot. You automatically end a spell on the target if the spell's level is equal to or less than the level of the
spell slot you use."

- **Step `dispel: level` with `dc`** (`{ "dispel": 3, "dc": 10 }`; `dispel`, `engine/rolls.js`). Run on a creature. Every ongoing
  spell on it ends if its level is `dispel` or lower, or no higher than the slot the dispelling spell was cast with. For each higher
  one the caster makes an ability check with its spellcasting ability (`castAbilOf`), with no Proficiency Bonus, against `dc` plus
  that spell's level, through the same `abilityCheck` as any check (moved from `engine/features.js` to `engine/rolls.js` so the kit
  can use it), so what changes a check with that ability applies. A `check` event is written (`what` is the dispelling spell's
  name; a player is sent the roll and never the DC, as for every check), and on a success the spell ends. A `note` on the creature
  says how many spells ended ("Dispel Magic: 2 spells end", "no spell ends"); each ending is an `effectEnd` with
  `why: "it was dispelled"`.
- **A lasting effect keeps the level it was cast at** (`level` on the record in `state.effects`; state version 31): the slot's level,
  the spell's own where no higher slot was used, 0 for a cantrip, the level a magic item casts it at. The SRD's "Casting without
  Slots" and "Using a Higher-Level Spell Slot" make the slot's level the spell's. An effect with no `level` (a bound effect of an
  instant spell, corpses' control, one from before version 31 of a spell the pack does not have) counts at the spell's own level.
  The migration gives every older spell effect its spell's own level: the slot it was cast with is not known.
- **What "on the target" is.** A spell is on a creature if a live part of its effect is (a condition, a modifier, a light, Temporary
  Hit Points, a form, the bond of a creature a spell made, a changed weapon). A spell whose steps the DM applies has no part on
  anyone, so the effect also keeps whom it was aimed at (`aimed`, for a spell aimed at creatures or at its caster, less the targets
  a creature-type limit made invalid): where no part is on any of those, the spell is taken to be on each of them. Where it took
  hold on some and not on others (a made save), it is on those it holds only.
- **The spell ends whole.** The SRD's words are "the spell ends", so Bless on three creatures ends on all three when one of them is
  dispelled. (The other reading, ending it on the target alone, is one line: end the target's parts and let `spent` end the rest.)
- **Not built** (the entry is `assist` and says so; a zone and changed ground are now reached by naming a place, see "Dispel Magic at a place" below): an object other than a glyph (a spell
  with nothing on a creature: the DM ends those with `endEffect`); magic that is not a spell cast through the engine (a feature's
  effect, a creature's own action, a spell the DM applied by hand). A caster whose spellcasting ability the engine does not know (a
  creature's action with the step) has each check handed to the DM in a `manual` event.
- **Views.** `level` and `aimed` are not sent to players: `viewEffects` sends named fields only.
- **The reader** has the step's sentence; the golden spell "Unravel" and the golden monster "Cinderjaw Hound" carry one.

#### Build notes: Dispel Magic at a place, and Daylight and Sunburst (amendment, #1091, survey group 5)

Tests in `packages/rules/test/dispel-zones.test.js`, `packages/server/test/twin-worlds.test.js` (the twins "dispel at a place" and "daylight over a Darkness"). SRD 5.2.1: Dispel Magic ("Choose one creature, object, or magical effect within range"), Daylight ("If any of this spell's area overlaps with an area of Darkness created by a spell of level 3 or lower, that other spell is dispelled"), Sunburst ("This spell dispels Darkness in its area that was created by any spell"; Blinded for 1 minute).

1. **Dispel Magic at a place.** The cast may name a `hex` in place of a creature or a glyph (`casting.js` `aimPoint`; the entry's target is unchanged, `{ creature, object }`). The place must be a column of the map, within range, with a clear line from the caster (`clear`, as for an object: a Heavily Obscured place can still be named, since the SRD asks for range and not for sight), the caster not Blinded; a player may name only a place the party has seen (`unseenAt`, answered as for a place that is not there). Naming a creature or an object as well is refused. The cast event lists the place as its one cell, and the step's frame carries `src.at`.
2. **What a place covers.** `zones.js` `areaCells(s, fx)`: the columns of a lasting effect's zone and of its changed ground (`terrain`), as a set of `col` keys; an Emanation that follows a creature (Spirit Guardians, an aura, a Shell) is the cells round that creature now; `null` for an effect that keeps no area (a spell whose steps the DM applies, such as Darkness). Heights are not judged: a sphere overhead or a pit below covers its whole column. Glyph effects are left to the object aim.
3. **One at a time.** `rolls.js` `dispelArea` (run once for the cast: `effects.js` `begin` gives a `dispel` step with `src.at` or `zones` the once-only frame of `water` and `overgrow`) goes through every lasting spell whose area covers the place, in the order of the state, and meets each with `dispelOne`, the rule of the creature version: the level the effect was cast at (`fx.level`) against `dispel` and the slot, else a check with the caster's spellcasting ability against `dc` plus the level (`check` event; the DM is handed the check where the ability is not known). Each ends whole. The note says how many ended ("1 spell ends", "no spell ends").
4. **`zones` on the step** (the schema's list; `dispel: ['dc', 'zones']`): `{ dispel: 3, zones: ['darkness'] }` is for a spell aimed at an area (Daylight, Sunburst), run once for the cast. It ends the lasting spells whose id is listed, cast at level `dispel` or lower (9 for any), whose area (decision 2) overlaps the cells of the cast's own area (the cast event's `hexes`), with no check and no `dc` (the linter refuses one). A higher spell stands. The cast's own effect is never dispelled by it. A listed spell that keeps no area cannot be judged to overlap: the DM is told in a `partial` `manual` event, which a player is never sent, and ends it with `endEffect` if it overlaps. The list is of spell ids so that a homebrew entry can name its own (the sample pack's Dawn Wash).
5. **Honest tiers.** Dispel Magic, Daylight and Sunburst stay `assist`. Darkness was a `manual` spell that kept no area (since #1095 it keeps one: "Build notes: Darkness keeps its area"), so the SRD pack's Darkness had nothing the engine held to end: the machinery works for any lasting spell of a listed id that kept an area (a homebrew pack's), and the DM is told for the SRD's Darkness (DEBT T139). Daylight's object version stays the DM's, and so does the 1 minute of Sunburst's Blinded (a condition of an instant spell cannot be timed with the vocabulary: its `ends` is the repeated save alone).
6. **What the party does not know of.** An effect whose caster the party does not know of (a hidden or concealed creature, or one that is no longer on the table), met by a dispel of one of the party, is dispelled or left **without a word to the players and without a die**: a roll made only where such a spell stands would tell them it is there, and take a die from the seed that the other world keeps. A spell at or below the level the slot ends is ended silently (its `effectEnd` is filtered by the view as for any hidden caster); one above it, which needs a check, is handed to the DM in a `partial` `manual` event ("the DM rolls it and ends the spell with `endEffect` on a success") and stands. It is not counted in the note the players are sent. Twinned alive, dead and gone, for a 1st-level spell and a 4th-level one, and for Daylight over a Darkness with and without a kept area; each fails without the guard.
7. **Reader and vocabulary.** `reader.js` says the `zones` sentence and the place sentence; the golden spells "Unbind Place" (a creature, or a place) and "Dawn Sweep" (`zones`) are in `reader-golden.txt`, and the sample pack's Dawn Wash uses the key (its hashes and counts moved). `step.zones` has a list ceiling of 10 (`HOMEBREW_LENGTHS`) and no new number.
8. **Not built.** An object other than a glyph, magic the engine did not cast, and a spell with no kept area stay the DM's. A client control to aim the cast at a place (the action takes `hex`).

#### Build notes: Darkness keeps its area (amendment, #1095, follows #1091)

Tests in `packages/rules/test/darkness.test.js` and the `twin()` tests "darkness of a hidden creature..." and "daylight over a real Darkness..." in `packages/server/test/twin-worlds.test.js`. SRD 5.2.1, Darkness ("magical Darkness spreads from a point within range and fills a 15-foot-radius Sphere. Darkvision can't see through it, and nonmagical light can't illuminate it"), the Rules Glossary's Truesight ("You can see in normal and magical Darkness") and "Obscured Areas" ("A Heavily Obscured area ... is opaque. You have the Blinded condition when trying to see something there").

1. **The entry.** Darkness is `assist`: target `{ area: sphere 15 }` at a point in range 60, Concentration, 10 minutes, `terrain: { dark: true }`, and a `manual` step for what stays the DM's. It was `manual` before. `terrain.dark` is true, alone, on a lasting spell whose area is a sphere (the linter); the reader says it; the sample pack's Dusk Veil uses it (its hashes and counts moved).
2. **What the cast lays.** `casting.js` makes the effect's terrain `{ obscured: 'heavy', dark: true }` over the sphere's columns, as for Fog Cloud. It lasts as the spell does and goes when Concentration breaks or `endEffect` ends it. `terrain.js` `darkAt(s, pos)` says whether a place is in it.
3. **Sight.** Heavily Obscured already does most of it: a creature trying to see something inside is Blinded for it, so Darkvision and light do nothing (`sight.js` `sees`, which judges obscurement before light). Blindsight in range sees it (`sees`, first); **Truesight in range does too**, for Darkness and not for fog (`obscuredAt(s, pos, seeThroughDark)`). `lightAt` says a place in it is `dark` whatever shines there, which the `dark` conditions (One with Shadows), Hide and the party's view of cells read; `vision.js` `seesPlace` does not let Darkvision make out a place in it. The party's view signature holds the Darkness's effect.
4. **Daylight and Sunburst** end it with their `zones: ['darkness']` step (#1091), since its `terrain.hexes` are now an area: Daylight a Darkness of level 3 or lower, Sunburst any level, no check; a Darkness cast with a 4th-level slot stands under Daylight. The "keeps no area" note of #1091 is now told only of a Darkness that kept none (a homebrew one).
5. **What the party does not know of.** A hidden caster's Darkness is not sent (an effect that is not theirs is sent only for a zone, and this has none); out of the party's sight it changes nothing they are sent, in their sight the cells go dark and are not made out, which anyone looking sees. Twinned alive, dead and gone; a twin that makes every cell dark fails, and the in-sight twin shows the worlds do differ there. A caster that acts is no longer hidden (the cast shows it): the twin hides it again, as a creature the party has never heard of.
6. **The light map is shared, not per viewer** (the lead's decision). A cell in the sphere that a party creature makes out (Truesight or Blindsight in range) is sent as `dark`, which is true of the place; the Darkness is observable to anyone who sees the area, as a hidden caster's Fog Cloud in sight is. Truesight and Blindsight let that viewer see what is in it (`sees`); the light map does not change per viewer. Pinned in `darkness.test.js`.
7. **Not built** (DEBT T141): magical light told from nonmagical (every light is put out inside), seeing out of or through the sphere (and not for a viewer standing inside it looking out, as for Fog Cloud), the object version, and Darkness dispelling light spells of level 2 or lower.

#### Build notes: Revivify (amendment, #726 job 6)

Tests in `packages/rules/test/revivify.test.js`, and a `twin()` test in `packages/server/test/twin-worlds.test.js`. SRD 5.2.1, Revivify: "You
touch a creature that has died within the last minute. That creature revives with 1 Hit Point. This spell can't revive a creature that has
died of old age, nor does it restore any missing body parts." Components: V, S, M (a diamond worth 300+ GP, which the spell consumes).

- **The time of death is on the body** (`diedAt`, a number: the game clock, `s.clock`, in minutes). `died(s, t)` (`engine/rolls.js`) sets it at
  each of the places a creature dies (damage to a creature at 0 Hit Points or past its maximum, a third failed Death Saving Throw, a `kill`
  step, an Instant Death from damage), beside the `died` event. A creature that vanished (`vanish`: gone, not killed) has none.
  **One clock, in minutes, serves in and out of a fight**: in a fight the clock moves a round (0.1 minute) when the round turns, so ten rounds
  are a minute and no second count of rounds is kept. The cost is that the minute is judged to the round, not to the turn (a death early in
  round 3 and a cast late in round 13 count as a minute apart). Outside a fight it is the time the DM lets pass (`advanceTime`, rests).
- **The shape.** `diedAt` is optional and is read only on a dead creature, so the state version stays 31 and there is no migration: a body
  from a game saved before it was kept has no time of death, and none could be made up. Such a body is not revived: the cast is made and paid
  for, and the DM is told (`manual`: "the engine does not know when it died") and brings it back by hand (`setHp`). A body the DM's `setHp`
  raised has `diedAt` dropped there (`setHp` deletes it).
- **Aimed at the dead: `target.creature.dead: true`**, for a spell only (the linter refuses it in a creature's action, in the reader too).
  A spell without it refuses a dead target exactly as before ("... is dead."). With it the spell takes a body: the cast refuses, before
  anything is spent and changing nothing, a creature that is up ("... has not" died), a body that vanished, one nothing is left of
  (`remains`: dust or a statue, as Animate Dead says), a body under another creature that now stands there (the dead fill no space; as the
  DM's `setHp` refuses), one out of reach (touch is 5 feet) or behind a wall, and a creature a player has not been told of ("No such
  creature.", before the spell is looked at). `targetsFor` lists bodies for such a spell and the living for any other.
- **Step `revive: hitPoints` with `within`** (`{ "revive": 1, "within": 1 }`; `revive`, `engine/rolls.js`). Only in a spell whose creature
  target says `dead: true`, and that target needs the step: the linter holds each to the other, and holds the numbers (`revive` 1 to 100,
  `within` 1 to 1440 minutes; a homebrew table's ceilings are 2 and 2, twice the SRD's). It works on a body:
  - died `within` minutes ago or less (`s.clock - diedAt`, with the small allowance the clock's 0.1 steps need): the creature is no longer
    dead, `diedAt` is dropped, it is at 0 Hit Points and then healed `revive` (at most its maximum) by the engine's own `heal`, so its Death
    Saving Throw counts start again and Unconscious, Stable (and Prone outside a fight) end as for any healing, and a `heal` event and a `note`
    ("Revivify: Brenna returns to life") are written. In a fight it is in the order still and takes its turn.
  - died longer ago: an **invalid target** by the SRD's rule (a slot spent, nothing happens): a `note` says it died more than a minute ago.
    The cast is not refused, because a refusal would tell a player when a creature died, and no player is sent `diedAt` (it is withheld). The note
    itself does tell the caster that a body the party sees died more than a minute ago: a deliberate reveal about a body the party sees, not about
    a hidden creature (the twin test plays it).
- **What goes to the DM.** On every revival one `manual` event (`partial`) says that the engine cannot tell whether the creature died of old
  age (which the spell cannot undo) or lacks body parts (which it does not restore), and that it does not take the diamond worth 300 GP or more
  the spell consumes (the engine charges no component for any spell); the DM undoes the cast if the revival should not have worked, and takes the
  diamond. The engine does not guess either. A body with no `diedAt` is handed over whole, as above. The entry is `assist`.
- **Views.** `diedAt` is `withheld` in `view-fields.js`; the foe's record is built field by field and does not carry it. A hidden dead creature is
  not sent, aimed at or told of ("No such creature." is the same with and without it): the twin test plays a player's Revivify of a seen body, an
  aim at the id of a hidden body, and a second cast at the creature now up, in a world with a hidden dead creature and one without.
- **The reader** has the step's sentence and the target's, and the golden spell "Wake the Fallen" and golden monster "Grave Robber" (a creature's
  action aimed at the dead, refused) carry them.
- **Not built:** Raise Dead, Resurrection, Reincarnate, Clone and True Resurrection (a longer `within`, a Hit Point maximum penalty, Constitution
  checks, a body that is whole: none are in the vocabulary) and the client's picking a body to aim at.

#### Build notes: Death Saving Throws outside a fight (amendment, #726 job 8; DEBT W10)

Tests in `packages/rules/test/death-saves-outside-fight.test.js`. SRD 5.2.1, Dropping to 0 Hit Points: "Whenever you start your turn with 0 Hit Points,
you must make a Death Saving Throw". Stabilizing a Character: "You can take the Help action to try to stabilize a creature with 0 Hit Points,
which requires a successful DC 10 Wisdom (Medicine) check ... A Stable creature that isn't healed regains 1 Hit Point after 1d4 hours."

- **The problem.** Outside a fight nobody has a turn, so the trigger the SRD names never comes, and a creature at 0 Hit Points sat dying for ever
  (a Long Rest handed it to the DM). Three models were weighed. (1) *A fight starts for the dying creature*: invents a fight, an arena and an
  Initiative the DM did not ask for, and the SRD does not say it. (2) *The DM is handed it* (the old behaviour for a Long Rest): keeps the
  SRD but leaves the saves to the DM's memory and dice, which is the gap W10 names. (3) *The game clock moving rolls the saves*: the SRD's own
  unit of time for a turn is 6 seconds (a round), so a creature that is dying while the DM lets time pass makes one save for each 6 seconds
  that pass. **Model 3 is built**, because it needs no new state, keeps the SRD's counts and 1s and 20s, and uses the same `deathSave` as a fight.
- **The rule.** `deathSavesOver(s, minutes, ev)` (`engine/rolls.js`), called by `advanceTime`, `shortRest` (60 minutes) and `rest` (480 minutes)
  after they have validated and before the clock moves. For each creature that is dying (`dying`: at 0 Hit Points, not dead, not Stable) on the
  party's side with a death record, in the table's order, it writes a `note` ("... makes a Death Saving Throw for each 6 seconds that pass") and
  then rolls `floor(minutes x 10)` saves at most, one after another, stopping when the creature is Stable, dead or up (a 20). Five saves always
  settle a creature, so a jump of half a minute or more settles every one and a longer jump rolls no more. Less than 6 seconds rolls nothing.
  The seeded dice are the same as in a fight, so a game replays exactly; each save is a `deathSave` event with its roll, counts and result, sent to
  the table as it is in a fight (the DM sees every roll, and the players see what a fight shows them). The clock is set to each save's moment while it
  is rolled, so a death's `diedAt` (Revivify) is the moment of the failed save, then put back; the handler then moves it by the whole time.
  **Nobody dies silently**: the rolls and the `died` result are in the events, and `advanceTime` is the DM's own action. The DM who does not
  want the dice rolled stabilises or heals the creature first (below) or does not let the time pass.
- **After the saves.** A creature that died is out of the rest (dead: `who` drops it). One made Stable at a Long Rest regains 1 Hit Point as before
  (the Long Rest is longer than 1d4 hours); at an `advanceTime` or a Short Rest it stays Stable at 0, and the 1 Hit Point after 1d4 hours is still
  only across a Long Rest (W10's remainder: a Stable creature's 1d4 hours is not tracked on the clock). One that rolled a 20 is up with 1 Hit Point and rests as any
  creature does (not in the Short Rest it was dying through: its Hit Point Dice were not available when the rest began). A creature still dying
  after fewer than five rounds (a pass of under half a minute) keeps its counts, and a Long Rest or Short Rest still says it cannot rest.
- **Review fixes.** A Long Rest benefits only those who were up (1 Hit Point or more) when it began; one dying at its start gets the saves only (a 20 leaves it
  at 1 Hit Point, a Stable one regains 1 as before). Out of a fight each `stabilize` attempt takes 6 seconds: after the check the clock moves 0.1 minute
  through the same path (`deathSavesOver`, a `time` event, dawn, `tick`), so a failure costs the target a save and the other dying theirs. A player
  may only stabilise a creature it can see ("No such creature." otherwise, as for an absent id).
- **Foes and companions.** A foe at 0 Hit Points and a creature with no death record are not touched: the engine's own rule for them has not changed.
- **Stabilizing by Medicine: the `stabilize` action** (`engine/features.js`), `{ type: 'stabilize', actor, target }`. The SRD has no Help action in
  the engine, so this is the Help action's use: a DC 10 Wisdom (Medicine) check by a creature that is up and able, within 5 feet of the target and
  with no wall between, on a creature that is dying. Any creature may try (the check uses its own Medicine bonus, trained or not). In a fight it
  takes the actor's action on its turn (the engine's usual budget); out of one it costs nothing. A success is `stabilise` (the same as Spare the Dying: Stable,
  both counts reset, a `cond` event); a failure changes nothing and may be tried again (in a fight each try is an action). The `check` event
  carries `dc: 10`, `success` and `stabilize: <target id>`. Refused before anything is rolled, changing nothing: a target that is up, Stable or dead, the
  helper itself, a target out of reach, a helper that is down, and a creature a player has not been told of ("No such creature."). A player
  may stabilise anyone they can reach; control is the usual (`control`).
- **The play note of 15 November** ("during the exploration phase you can stabilize your team mates") was checked. Spare the Dying (15 feet and
  growing with level) and healing spells (Cure Wounds) already worked on a creature at 0 Hit Points outside a fight, with no fight needed
  (tested here); what was missing was the Medicine check, now `stabilize`, and the saves themselves.
- **Not built:** the 1d4 hours a Stable creature waits before it regains 1 Hit Point (only across a Long Rest, as before); a Help action in general
  (Advantage to an ally's check or attack: `stabilize` is its Medicine use only); the client's button for `stabilize` (the client lane); travel
  between places moves no clock, so it rolls nothing.

#### Build notes: Font of Inspiration and Wild Resurgence (amendment, #726 job 7)

Tests in `packages/rules/test/font-resurgence.test.js`. SRD 5.2.1, Bard level 5, Font of Inspiration: Bardic Inspiration comes back on a Short or
Long Rest, and "you can expend a spell slot (no action required) to regain one expended use of Bardic Inspiration." Druid level 5, Wild Resurgence:
"Once on each of your turns, if you have no uses of Wild Shape left, you can give yourself one use by expending a spell slot (no action required).
In addition, you can expend one use of Wild Shape (no action required) to give yourself a level 1 spell slot, but you can't do so again until you
finish a Long Rest." The Short Rest half of Font of Inspiration was already built (`uses.recharge` by level).

- **A new grant, `swap`** (a list of 1 to 4): `{ id, give, get, onlyEmpty?, per? }`. `give` is `{ slot: true }` (a spell slot the creature chooses) or
  `{ resource: feature id, n? }` (uses of a pool); `get` is `{ slot: level }` or `{ resource, n? }`. A slot is never given for a slot. `onlyEmpty:
  true` (only for a pool it gets): only when that pool has none left. `per: 'turn'`: once on each of the creature's own turns; `per: 'use'`: for one
  use of the feature itself (the feature then has `uses`, and they come back as `uses.recharge` says: Wild Resurgence's one use is "once until a Long
  Rest", restored by the rest as every feature with uses is, so `engine/rests.js` did not change). The linter holds the shapes and that a `resource`
  is a feature with uses of the class (`cost` references).
  Reading: `reader.js` has the sentence; `derive.js` copies it to the feature record (`FEAT_FIELDS` has it); an item may not grant it.
- **The action**: `{ type: 'feature', actor, feature, swap: id, slot?: level }`, by the creature's controller or the DM. No action, bonus action or
  reaction is taken, in a fight or out of it. Everything is checked before anything is paid: the creature is up and able; the swap exists; a slot of
  that level is there to give (`slot`); a pool given has the uses; a pool got is not already full (`uses.max`), and for `onlyEmpty` is at 0; `per:
  'use'` has a use left; `per: 'turn'` has not been made on this turn, and in a fight is made on the creature's own turn. Outside a fight there are no
  turns to count, so only the other limits hold and the DM is sent a `manual` note (partial) that the once-per-turn limit is theirs to judge (a swap needs a slot spent and a pool at 0, so it cannot run away). The turn is kept on the creature
  as `swapped` (`{ feature id: turn key }`), `withheld` in `view-fields.js`. A feature with `swap` used with no `swap` named is refused ("Say which
  swap"), so it can never spend its use by hand. A slot got is one more than the creature's maximum; it goes at the next Long Rest, which sets slots
  to their maximum, as a Font of Magic slot does.
- **Multiclass.** Features go by their own class's level: bard 5 / druid 5 has both; bard 4 / druid 5 only Wild Resurgence (tested).
- **The two features are `auto`.** Nothing is left for the DM. Pact Magic slots count as spell slots (they are in `slots`).
- **Homebrew swaps are refused for now**: `grants.swap` in a homebrew pack is refused by the strict shape check ("cannot swap a spell slot..."), as `invest` and `forgoAttack` are, because its limits are not in the homebrew tables. Tested through `loadPack`.
- **Not built:** the client has no control for it (DEBT W41).

#### Build notes: Flyby (amendment, #726 job 9)

Tests in `packages/rules/test/flyby.test.js`. SRD 5.2.1, the trait Flyby (the Owl, Giant Owl, Hippogriff, Gargoyle, Flying Snake, Giant Wasp and Pteranodon, one
text each): "doesn't provoke an Opportunity Attack when it flies out of an enemy's reach." DEBT W25.

- **A new trait key**, `flyby: true` (a trait of a monster, beside `dragFree`; `schema.js` lints it and lists it in the trait keys and types the homebrew
  tables read, `reader.js` says it in a sentence and counts the trait as run by the engine). It is a tag and nothing else, so a table's homebrew monster may carry it.
  The seven SRD traits named Flyby have it and the test holds that no other trait does.
- **The walk** (`engine/movement.js`, `walk`): a creature with the tag has no Opportunity Attack offered for any step it takes in a fight. The tag is read by
  `flyby(e)` in `modifiers.js` from the creature's own pack monster (`tpl`: a monster, a familiar, a summon) and from the stat block of the form it has taken
  (`form.block`: a druid's Wild Shape lays the beast's traits over it, as Pack Tactics is). A rider on a mount that has it is carried out of reach by it and
  provokes nothing either (it is moved by the mount's movement). A foe's instruction (`ask`, `never`) is not reached at all, so no prompt and no `manual`.
- **Walking or flying**: the SRD says "flies out". The engine keeps no movement mode, so a flyer walking on the ground still counts as flying; the tag counts only while the creature has a Speed to fly in its present shape (`speedOf` fly above 0). It is read for
  every step. Left for later (DEBT W42).
- **The brain** (`ai.js`, `guard`): a creature with the tag counts no foe as one that could make an Opportunity Attack on it, so a familiar owl steps away from harm
  as a creature with no such foe beside it does.
- **What a hidden creature tells.** A hidden mover that a party creature senses is found by the walk before the Opportunity Attack is made; with the tag there is no
  Opportunity Attack, so nothing finds it there. What a player is sent for a hidden flyer is a subset of what it is sent for a hidden creature without the tag (the
  `moved` event alone), and no scenario shows more with the tag than without, so no `twin()` test was added; the test holds that nothing but the move is sent.
- **Not built:** see DEBT W42.

#### Build notes: Heroism and Regenerate (amendment, #726 job 2)

Tests in `packages/rules/test/turn-start.test.js`. SRD 5.2.1, Heroism: "A willing creature you touch is imbued with bravery. Until the spell ends, the creature is
immune to the Frightened condition and gains Temporary Hit Points equal to your spellcasting ability modifier at the start of each of its turns. Using a
Higher-Level Spell Slot. You can target one additional creature for each spell slot level above 1." Regenerate: "A creature you touch regains 4d8 + 15 Hit Points.
For the duration, the target regains 1 Hit Point at the start of each of its turns, and any severed body parts regrow after 2 minutes." DEBT "a turn-start trigger
outside a zone".

- **Step `eachTurn: [steps]`** (`eachTurn`, `engine/rolls.js`; `turnSteps`, `effects.js`). Run on a creature, it puts a part `{ target, turn: { steps, src } }` on the
  spell's lasting effect (`src` is the name, the spell and the caster's spellcasting modifier as the cast had them). At the start of each of the creature's turns in a
  fight (`beginTurn`, `engine/resolve.js`, after what ends then and the zones that go off then; and for a controlled mount, with its rider's turn) the engine runs the
  steps on it as the effect's source, on top of whatever is on the effect stack, as a reaction is. Inside the list only `heal`, `tempHp` and `manual` steps, one to four,
  and none inside another (the linter, `lintSteps`); the step is for a spell that lasts, so that there is an effect to hang it on (`eachOk`). A cast with no lasting effect
  to hold it (an instant spell's bound one) hands the step to the DM, with a `manual` event. `eachTurn` is also a branch name (`BRANCHES`), so every walker of steps (the
  linter, the work estimate, the dice count, the reader) already reaches the steps inside; the homebrew list ceiling is 4 (`step.eachTurn`).
- **When it runs.** At the start of each of the creature's turns in a fight, not at a turn's end and not outside a fight (there are no turns then: Regenerate's hour out of
  a fight gives nothing, and the spell's text says so). A creature at 0 Hit Points gets its steps before its Death Saving Throw (`advanceTurn`): Regenerate's Hit Point
  raises it to 1, so no save is made; Temporary Hit Points never wake it. A dead creature gets nothing. Ending it is as for any part: the effect ends (its time, Concentration,
  Dispel Magic, the DM's `endEffect`) and nothing runs after. A creature that is set aside and takes its turn later the same round gets the steps once for the turn it
  begins, as everything else at the start of a turn does.
- **Temporary Hit Points a turn gives belong to the creature.** The steps are run without the effect's id, so the points are not taken back when the spell ends: the SRD's
  Temporary Hit Points "last until they're depleted or you finish a Long Rest". (A `tempHp` step in the cast itself is still tied to its effect, as before.) They do not add up:
  a creature keeps the larger of what it has and what it is given.
- **Hook `condition`** (`HOOKS`): one shape, `{ on: "condition", op: "immune", scope: { condition } }`, as a modifier step only (the linter refuses it in a trait, a feat's grant
  or an aura, which have `conditionImmune` and `aura.immune` already). While its part holds the creature is immune to that condition: `condition()` puts nothing on and says
  "Immune to Frightened", the DM's `condition` action is refused (`immuneTo`, `modifiers.js`, now also reads the lasting effects), and a condition it already has has no effect
  (its modifiers are not applied: `sources`, as for an Aura of Courage) and is not taken off, so it counts again when the spell ends. Frightened has no modifiers of its own
  in the pack (its Disadvantage and "cannot move closer" are in its `also` text for the DM), so for Frightened the effect today is that it cannot be given.
- **Heroism** is `auto`: a modifier step for the immunity and an `eachTurn` of `{ tempHp: "+0", addMod: true }` (equal to the modifier, with no dice of its own; a modifier of 0
  or less gives nothing and a lower number never lowers what the creature has). Targets and slots are as before (`higher.slot.targets`). "Willing" is not judged: the engine
  does not know whether the creature is.
- **Regenerate** is `assist`: the 4d8 + 15 at the cast, `eachTurn: [{ heal: "+1" }]`, and a `manual` step for the severed body parts, which regrow after 2 minutes: the DM does
  that, as it hands over every other restoration the engine cannot see.
- **Views.** `turn` on a part is not sent to players (`viewEffects`, with `born`): it holds the caster's modifier. Nothing else new is sent; a part on a creature a player sees is
  sent as before. No hidden state is added, so no `twin()` scenario was written: a hidden caster's effect on a party creature is visible by design, and the test holds that a
  player's view has no `turn` and no `healMod`.
- **The reader** says both: the hook's sentence and the step's, with what the steps do ("they stay after the spell ends"). The golden spell "Heroic Vigor" and the golden
  monster "Cinderjaw Hound" (Smoke Step) carry them; the sample pack's Stone Hide has an `eachTurn` for the dry run's coverage (the step cannot stand in a creature's action).
- **Not built:** steps at the *end* of a turn, other kinds of steps inside (damage at a turn's start is a zone's: Spirit Guardians), a number that grows with the turn, a
  creature's own action or a feature with an `eachTurn` (the step is for a spell), and a turn outside a fight (DEBT W43).

#### Build notes: wave 1 fight spells (amendment, #786)

Tests in `packages/rules/test/wave1-spells.test.js` and one `twin()` scenario in `packages/server/test/twin-worlds.test.js`. The owner's list of the spells his
table's party and the first module's NPCs use, in four waves; this is the first: Searing Smite, Spiritual Weapon, Guardian of Faith, Flame Blade, Heat Metal and
Faerie Fire, all `manual` before. Every number was compared with `reference/srd52/srd52-flow.txt` (Searing Smite 30476, Spiritual Weapon 31049, Guardian of Faith
27622, Flame Blade 27032, Heat Metal 27924, Faerie Fire 26686) and the entries keep `checked: true`. The wording of each entry's `text` is our own.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Searing Smite | manual | **auto** | nothing |
| Faerie Fire | manual | assist | the objects in the cube (outlined, Dim Light, Advantage against them) |
| Heat Metal | manual | assist | the object itself (the target is the creature holding or wearing it), other creatures in contact, the Bonus Action repeat, whether a creature that failed the save could drop it |
| Guardian of Faith | manual | assist | keeps the guardian's space clear (it is invulnerable and occupies it) |
| Spiritual Weapon | manual | assist | keeps the attack to a creature within 5 feet of the weapon; the choice of weapon |
| Flame Blade | manual | assist | the free hand: letting go of the blade ends it, a new Bonus Action evokes it again |

**What the vocabulary already said** (no change): Faerie Fire is an area save whose failure puts a modifier on `attack.received`, a modifier on the hook `condition`
(`immune`, Invisible) and a `light` on the creature. Heat Metal is a damage step, a save, and two modifiers (`attack.roll`, `check` Disadvantage) that end at the start of the
caster's next turn. Searing Smite is a hit spell (`hit: { with: "melee" }`, Divine Smite's path: the engine asks at the hit, or the attack names it in `onHit`).

**What was added**, each as small as it could be:

- **Tag `target.seen`** (`TAGS`, `modifiers.js` `judge`): the attacker can see the target. The opposite of `target.unseen`; Faerie Fire's Advantage is "if the attacker can see it". And
  `sees` (`sight.js`) no longer says a creature is unseen for being Invisible while it is immune to the condition (`immuneTo`): "can't benefit from the Invisible condition" is the
  hook `condition`, and until now it stopped the condition being put on and its modifiers, but not the sight rule, which read the condition itself.
- **Tag `target.enemy`**: the target is on another side than the source (`hostile`). Guardian of Faith's "any enemy", in a fight or not (`target.fought` needs a fight).
- **Inside `eachTurn`: `damage`, `save` and a new step `endSpell: true`** (STEPS; Searing Smite: "the target takes 1d6 Fire damage and then makes a Constitution saving throw. On a failed
  save, the spell continues. On a successful save, the spell ends"). A `save` in the list has `onFail`/`onSuccess` steps that are `endSpell` or `manual` only; `endSpell` is refused anywhere but inside
  an `eachTurn`. The turn's steps now run with the spell's save DC (`dc` on the part's `src`), the effect to end (`fxEnd`, put there by `turnSteps`, not stored) and `turn: true`: a step after one that killed
  the creature does not run (no save for a dead creature). `endSpell` ends the whole lasting effect (`endSpell`, `engine/rolls.js`) with `why` "<name> made the save". A save inside an `eachTurn` is the creature's
  own, so the linter's "a self-aimed spell has a save step" check (`lintSelfSave`) does not count it.
- **A higher slot grows the damage inside an `eachTurn` as it grows the spell's first damage step** (`scaleSteps`): Searing Smite's "all the damage increases by 1d6 for each slot level above 1".
  `higher.slot.damage` is one number for both; the first damage step is the one with the hit, and the turn's step gets the same dice. (No second key: nothing else needs them to differ.)
- **`ends.keeps: true`** on a modifier or condition that ends at a turn boundary (Heat Metal: the Disadvantage "until the start of your next turn" ends, the spell goes on for the Bonus Action repeats):
  durations.js `spent` no longer ends an effect all of whose parts have ended when one of them carried it. Without it the engine ended the spell, and the caster's Concentration, with the Disadvantage.
- **`zone.budget: n`** (Guardian of Faith: "vanishes when it has dealt a total of 60 damage"): a spell's zone counts the damage its source dealt to the creatures it went off on (`fx.zone.spent`, after a save halves
  it and a Resistance cuts it) and ends the effect when it reaches `n` (`zones.js` `fire`; the effect ends with `why` "it dealt 60 damage"). Never sent to players (`viewEffects` sends no zone). The zone is a sphere
  15 feet from the chosen space, for a Large guardian that reaches 5 feet from its centre and "within 10 feet of the guardian"; it goes off on `["enter", "turnStart"]`, once a turn, and on no one as it appears.
- **A zone that goes off on nobody as it appears (no `atCast`) no longer reveals a hidden creature standing in its area** (`casting.js`): the cast's `targets` are the creatures in the area, and each was revealed, though nothing
  was done to it. The twin scenario found it: Pat was sent a `revealed` event only in the world with a hidden creature in the area. It applies to every such spell (Spirit Guardians and the other zones without `atCast`).
- **`bond.first: "commanded"`** (a summon bond that takes commands): made in a fight, the creature's first turn is already commanded (`bond.commanded`, as the `command` action sets it), so its master's player plays it straight
  after the cast, with no Bonus Action more. Spiritual Weapon: "you can immediately make one melee spell attack"; a weapon that acts straight after its caster (`turn: "after"`) is that attack, a turn later in the order
  but with nobody between. Later turns: the `command` action, a Bonus Action, as the SRD says ("As a Bonus Action on your later turns, you can move the force up to 20 feet and repeat the attack").
- **A summon block `spiritual-weapon`** (`content/srd52/summons.js`): Speed 20 (walk and fly), the caster's spell attack bonus, one action Force Strike for 1d8 plus the spellcasting modifier of Force damage, one more d8 for each slot level
  above 2 (as the Animated Object's extra dice are written). The SRD has no stat block: it is "a floating, spectral force", so the block is immune to every damage type and every condition and holds 1 Hit Point nothing can take.
- **Step `arm: { damage, type, addMod?, time? }`** (Flame Blade: "As a Magic action, you can make a melee spell attack with the fiery blade. On a hit, the target takes Fire damage equal to 3d6 plus your spellcasting ability modifier"):
  the creature it works on gets one more action in `e.actions` for as long as the lasting effect holds, a melee spell attack (reach 5) with the caster's spell attack bonus as the cast had it, taken with
  `{ type: "attack", attack: <the spell's id>, target }`. The part is `{ target, arm: id }` and `endPart` (durations.js) takes the action away with the effect (casting it again replaces it). It costs the Action (a Magic action:
  Extra Attack does not apply to it), or the Bonus Action with `time: "bonus"`. A spell attack, so Improved Critical does not widen it. A character that is made again from its sheet (a level up) loses it: the DM casts again.
  Needs a spell with a duration and a spell attack bonus; otherwise the step is handed to the DM. Flame Blade's `light` (10 and 10) and the new step are two steps of the same cast; the free hand is a `manual` step.
- **Fixed on the way:** an `onHit: [{ spell: "searing-smite" }]` named on an attack without a `slot` spent no slot (`e.slots[undefined]--`: NaN): it takes the lowest slot that may pay, as a standing instruction does.

**Per spell**

- *Searing Smite* has no Concentration (the SRD gives none). The extra 1d6 is rolled with the hit's damage and doubled on a Critical Hit; the turn damage is not doubled. A creature that dies of the burning makes no save.
  Like Divine Smite it is not offered on an Opportunity Attack. The burning runs only in a fight (no turns outside one: DEBT W43).
- *Heat Metal* is aimed at the creature holding or wearing the object: damage 2d8 (+1d8 per slot level), then its Constitution save. A success puts the Disadvantage on it (the engine reads "if it doesn't drop the object"
  as a success); a failure hands the drop to the DM, since a creature wearing armour cannot drop it and so has Disadvantage after all. The repeat on later turns is the DM's, in a `manual` step.
- *Guardian of Faith* is the zone above with `save: dex, half, when: target.enemy` and a flat +20 radiant damage on a failure. The guardian does not appear on the map.
- *Spiritual Weapon* lasts by Concentration; its `summon` makes a bonded creature `kind: "summon"`, `turn: "after"`, `orders: "command"` (range 500 feet), `at0: "vanish"`. The weapon appears in a space named in `summon: { at: [space] }`
  within the spell's range. Ending the spell, or losing Concentration, takes it off the map. A creature may still attack it (it takes no damage).
- *Flame Blade* gives the caster the action and the light; its Concentration ends both.
- *Faerie Fire* puts the modifiers on each creature that fails the save; one that makes it is not outlined. The Invisible modifier is the hook `condition`: a creature already Invisible keeps the condition (it counts again when the spell ends).

**Views.** `fx.zone.spent` and `fx.zone.budget` are in the zone, which no player is sent; `turn` and the new `arm` part carry the caster's numbers: a part's `arm` is the action's id, which a player who sees the creature is sent with the part.
The new `twin()` scenario holds the zone: a player's cast of Guardian of Faith with a hidden creature in the area outside the arena is sent the same as with none.

**Not built.** Heat Metal and Guardian of Faith do not track the object or the guardian as things on the map (DEBT W44); Spiritual Weapon's first attack is the weapon's turn straight after the cast, not inside it; Flame Blade does not look at
the free hand; Faerie Fire outlines no object; the "willing" and "can drop it" questions are the DM's.

#### Build notes: wave 2 areas and walls (amendment, #786)

Tests in `packages/rules/test/wave2-spells.test.js` and one `twin()` scenario in `packages/server/test/twin-worlds.test.js`. Second of the four waves: Spike Growth, Flaming Sphere, Wall of Fire, Wall of Thorns,
Blade Barrier and Wall of Stone, all `manual` before. Every number was compared with `reference/srd52/srd52-flow.txt` (Spike Growth 31004, Flaming Sphere 27073, Wall of Fire 31989, Wall of Stone 32076, Wall of Thorns
32112, Blade Barrier 24648) and the entries keep `checked: true`. The wording of each entry's `text` is our own, under 600 characters.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Spike Growth | manual | assist | judges a jump, and the Search action and check that spot the hazard |
| Flaming Sphere | manual | assist | the barriers and pits it crosses, the objects it sets alight, its light |
| Wall of Fire | manual | assist | the hot side's 10 feet (creatures that end a turn beside the wall) and the ringed form |
| Wall of Thorns | manual | assist | the 4-feet-per-foot cost (the engine charges none: Difficult Terrain is a flat 2, so the cast hands it to the DM) and the circular form |
| Blade Barrier | manual | assist | Three-Quarters Cover for attacks across it, from both sides, and the ringed form |
| Wall of Stone | manual | **manual** | all of it: see "A wall that is an object" below |

**What the vocabulary already said** (no change): the zone (`on`, `once`, `atCast`), `terrain` (`difficult`, `obscured: "heavy"` for sight blocked) and the `line` area with a `width`.

**What was added**, each as small as it could be:

- **Zone trigger `step`** (`zone.on`, `zones.js` `stepped`; called after each 5-foot step in `engine/movement.js` and each pushed or pulled step in `engine/resolve.js` `push`). Spike Growth: "When a creature moves into or within the area, it takes 2d4 Piercing damage
  for every 5 feet it travels." A step that ends inside the zone is one dose, whatever it costs in movement (Difficult Terrain doubles the cost, not the feet travelled); the step that leaves it is none. Not once-a-turn.
- **Placed lines** (`area.placed: true`, a Line with `height`; `engine/world.js` `layout` and `squareLayout`, `aimArea`'s `toward`; `effects.js` `aimable`): a wall put down within the spell's range, centred on the space chosen, `size` feet in all, `width` thick,
  `height` high from the surface there. It runs across the line from the caster to the space unless `toward` (a space on its line) is named in the cast. Before this a Line with a range was a wall "of any shape" and handed to the DM. A zone's and a terrain's
  vertical test (`zones.js` `holds`, `terrain.js` `inside`) reads `height`. Straight walls only: the ringed form of each spell stays the DM's (a `manual` line in the entry's text). A hex is 5 feet, so Wall of Fire's 1-foot thickness is one hex.
- **`zone.effects`**: the steps a zone runs on later comers when they are not the cast's own. Wall of Fire: a Dexterity save for half as it appears, flat damage after ("takes the same damage", no save). Wall of Thorns: Piercing as it appears, Slashing after.
  The higher slot grows both (`scaleSteps` run on each list).
- **`zone.once: "enter"`**: only entering is held to once a turn. Wall of Fire "when it enters the wall for the first time on a turn or ends its turn there": ending a turn inside is its own go. (`once: "turn"` holds both together, as Moonbeam and Blade Barrier need.)
- **`zone.move: n` and the action `moveZone { actor, to, effect? }`** (a sphere zone that rolls; `engine/casting.js`, `zones.js` `shiftZone`). A Bonus Action; the zone goes up to `n` feet toward `to`, one step at a time, and stops in the first space a creature stands in; that creature
  makes the zone's save at once ("If you move the sphere into a creature's space, that creature makes the save against the sphere, and the sphere stops moving for the turn"), and is revealed if it was hidden. The cast puts the sphere in an unoccupied space.
  The barriers and pits are not looked at. Event `zoneMoved`, not sent to players (they are never sent a zone).

**The decisions the issue asked for**, each with a test:

- *Spike Growth and flyers.* A creature that is flying (its height is on no surface of its column, `space.js` `ground`; asked in `zones.js` `stepped`) touches no ground: it takes nothing. A creature on the ground takes a dose for every 5-foot step it takes in the area, whether or not it has a Fly Speed (Isaac's default on the board question `spike-fly`; the text says the ground sprouts the spikes).
- *Spike Growth and jumps.* The engine has no jump action; a jump is the DM's. The entry says so.
- *Spike Growth and forced movement.* A push or pull is movement: a creature shoved 10 feet through the area takes two doses (tested with Thunderwave).
- *Wall of Fire, leaving through the wall.* The text deals damage on entering for the first time on a turn and on ending a turn in it, and says nothing of leaving: leaving costs nothing. Crossing the wall costs one dose, on the way in; the walk stops there, as any walk into a zone does.
- *Blade Barrier, cover.* The wall gives Three-Quarters Cover to attacks across it from either side. The engine's cover comes from walls and objects on the map, which a spell cannot put there (below), so the cover is the DM's: the entry's text and the cast's `manual` event say it, for both sides.
- *Blade Barrier, the save.* "ends it turn there" (2024), not "starts" (2014): the zone goes off on `enter` and `turnEnd`, never `turnStart`, and a creature saves once a turn (`once: "turn"`, and the cast's own save counts for the turn it was made in).
- *Flaming Sphere's school.* The SRD 5.2.1 header reads "Level 2 Conjuration (Druid, Sorcerer, Wizard)": the entry keeps conjuration. The evocation the community pass reports is not in the text this repository holds.

**A wall that is an object (Wall of Stone, and the cover and sight of the others).** Wall of Stone is a nonmagical object with panels, Hit Points, AC and a shape the caster chooses, and the others need cover. `walls.js` reads walls and objects from the map document (`map.walls`, `map.objects`) and caches by their signature;
a spell-made wall would have to put segments there and take them away when the effect ends, which touches the map's linter, its migration, what players are sent of the map and the undo history. That is a larger mechanism than this wave: Wall of Stone stays `manual` (its entry already hands the DM everything), Blade Barrier's cover is
the DM's, and Wall of Thorns' sight block is Heavily Obscured in its area (`terrain.obscured`), the nearest thing the engine has. DEBT W45.

**Views.** `fx.zone` (its hexes, origin, `move`) is never sent to a player, as for every zone; the new `zoneMoved` event is dropped for players (`viewEvents` names the types a player receives). The new `twin()` scenario holds the sphere: a player's cast with a hidden creature in its area, and the sphere rolled away, are sent
the same as with none.

**Not built.** See DEBT W45: the ring of Wall of Fire, Thorns and Blade Barrier, the hot side of Wall of Fire, 4-for-1 movement through Thorns, walls as map objects, light from the sphere and objects it ignites, the client's way to name a wall's direction and to roll a zone.

#### Build notes: wave 3a wards and conditions (amendment, #786)

Tests in `packages/rules/test/wave3a-spells.test.js`. Third wave, first part: Protection from Evil and Good and Command are built; Sanctuary, Silence, See Invisibility and Freedom of Movement are not yet (still `manual`; see the PR). Numbers compared with `reference/srd52/srd52-flow.txt` (Protection from Evil and Good 30005, Command 25027). The flow text drops Command's "Using a Higher-Level Spell Slot" paragraph at a page break; the layout file `reference/srd52/srd52.txt` (line 7085) has it ("one additional creature for each spell slot level above 1"), so the entry's `higher` is right.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Protection from Evil and Good | manual | assist | possession; whether the target is willing; a creature whose type the engine cannot tell |
| Command | manual | assist | Approach and Flee movement, what a Drop lets go of, whether a creature that cannot understand the word follows it (the SRD text is silent) |

**Added.**
- **Modifier key `from: [creature types]`**: the modifier holds only against a creature of those types. On `attack.received` the attacker's type; on the `condition` hook (immunity) the creature giving the condition (`condition()` passes its source; a DM-applied condition has none, so a restricted immunity does not stop it); on a `save` with `scope.condition`, the source recorded on the condition the creature already has (`cond[id].source`). `modifiers.js` `fromHolds`, `typeOf`, `immuneTo(s, e, id, giver)`. Schema lint, reader words, HOMEBREW_TYPES and `modifier.from` length 14. A restricted immunity never hides a condition already on the creature.
- **Step `command: <word>|'chosen'`, choice kind `command`** (`COMMANDS`): on a failed save a part is put on the lasting (bound) effect, carried out at the start of the creature's next turn (`resolve.js` `commandsOn`) and gone when that turn ends. Halt, Grovel and Drop set movement, action and Bonus Action to 0 (Reaction untouched); Grovel also puts Prone on (after the creature would have stood). Approach and Flee give a `manual` event to the DM. Spells only (`commandOk`).

**Decisions.** Protection from Evil and Good: Advantage on a save about Charmed or Frightened applies when the creature's existing condition came from one of the six types (an over-approximation: a new, unrelated Charm during it also gets it). Command: a command cast during the target's own turn waits for its next turn; outside a fight it waits for the first turn of the next fight. The part ends with the next turn's end, and also when the fight ends (`fightOver` ends parts that have a turn ending), so a command never waits forever (tested). The cast's and the turn's lines about a command are `manual` events with `partial: true` (the DM's alone), not `note`s: view.js sends a `note` to every player with its creature's id, which would name a creature that went hidden or Invisible after it was commanded (tested through `viewEvents`). A `twin()` scenario was tried and cannot be built: a creature the DM hides is never in the fight, and one forced into the order shows as `someone` in the order and the turn by the table rule `unseenTurns`, by design.

The Advantage-on-save modifier matches the recorded source of the condition (`cond[id].source`), as above. For `from`, a creature in a form keeps its own type (SRD 5.2.1: Wild Shape and Polymorph both retain the creature type), via `typeOf`; one with no known type matches nothing, and a player character reads Humanoid.

#### Build notes: wave 3a part 2 (amendment, #786)

Tests in `packages/rules/test/wave3a2-spells.test.js`. Sanctuary and Freedom of Movement are built (both `assist`). Numbers compared with `reference/srd52/srd52-flow.txt` (Sanctuary 30372, Freedom of Movement 27256). Silence and See Invisibility are still `manual`. The SRD 5.2.1 text of Freedom of Movement says nothing of attack penalties underwater (the 2014 text did): the entry gives a Swim Speed only, which the engine does not keep, so it is the DM's.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Sanctuary | manual | assist | letting an attacker that failed choose a new target instead of losing the attack (the engine takes the loss); whether a spell with several targets is lost whole (the engine drops only the warded target); damage the engine cannot attribute to the warded creature (a zone or effect from an earlier spell, damage the DM sets) |
| Freedom of Movement | manual | assist | other magic than a spell (an item, a trap, a monster's own ability) reducing Speed or giving Paralyzed or Restrained; a condition a spell gave before this one; the Swim Speed; the 5 feet of movement to escape nonmagical restraints or a grapple |

**Added.**
- **Step `ward: <ability>`** (Sanctuary): a part `{ ward: { save, dc } }` on the lasting effect (`rolls.js` `ward`; needs a spell that lasts and a save DC, else the step goes to the DM). `resolve.js` `wardCheck`: a creature that targets the warded one with an attack roll (`resolveAttack`, and the `attack` step in `effects.js`, which runs a creature's action attack and a spell's attack roll) or with a spell that has an attack or damage step and an aim at creatures (`casting.js` `damaging`) first makes the saving throw against the spell's DC; on a failure the attack is not rolled, or the spell is left off that target (`src.blocked`, the list Shield uses), and the DM is told in a `partial` `manual` event. A `save` event is sent, no `note` (a note would name an attacker that went hidden). Area spells (`aim` not `creature`) are never checked. `durations.js` `endWards` ends the effect when the warded creature makes an attack roll (the same two places), casts a spell (`casting.js`, before the Counterspell window: a countered spell was still cast) or deals damage (`damage()`, where a damage part names `by`).
- **Hook `terrain`, op `immune`** (Freedom of Movement): `{ on: 'terrain', op: 'immune' }`. `world.js` `moveOptions`: a step into a Difficult Terrain tile (forest), a rise above `STEP_FREE`, a hostile creature's space and ground a spell made difficult cost what open ground does. Water and rock stay impassable; climbing is not Difficult Terrain and is unchanged.
- **Modifier key `magic: true`**, only on the `condition` hook (op `immune`) and on `speed` (op `immune`). On `condition`: the immunity holds only against a condition a spell gives (`condition()` in `rolls.js` passes `f.src.spell`; `immuneTo(..., magic)`); like `from`, it never hides a condition already on the creature, and a DM-applied condition is not stopped. On `speed`: `speedOf` leaves out what a spell's lasting effect (a part of an effect whose `spell` is set) takes off (`add` below 0, or `set`); a Speed cut by a condition that is on already, or by a feature's effect, still counts. Schema lint, reader words, HOMEBREW tables (`step.ward`, modifier key `magic`) and a lint test.

**Decisions.** A failed Sanctuary save loses the attack or spell: the SRD gives the attacker the choice of a new target, which would need a prompt; the DM may allow it. `keepSpeed` leaves out every spell `set` on Speed, even one that would raise it (nothing in the SRD does). A failed Sanctuary save takes the target out of the spell whole: no attack roll, save or rider (`wardLost` in `casting.js`, not Shield's `blocked`); a trap (an object actor) never makes the save. A zone's conditions are not `magic` (a zone's `src` does not name its spell); Web and Entangle cast as a spell are. One save is made for each attack roll or spell aimed at the warded creature, as the SRD says "targets".

#### Build notes: wave 3a part 3 (amendment, #786)

Tests in `packages/rules/test/wave3a3-spells.test.js`, and a `twin()` scenario in `packages/server/test/twin-worlds.test.js`. Silence and See Invisibility are built (both `assist`). Numbers compared with `reference/srd52/srd52-flow.txt` (See Invisibility 30517, Silence 30743).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Silence | manual | assist | the Deafened condition for a creature entirely inside; sound made within or passing through the sphere; objects' Immunity to Thunder damage |
| See Invisibility | manual | assist | the Ethereal Plane (the engine keeps none) |

**Added.**
- **Terrain key `silence: true`** (Silence): `terrain: { silence: true }` on a lasting spell whose area is a sphere. `casting.js` puts `silence` on `fx.terrain`. `terrain.js` `silentAt(s, pos)` is whether a place is in a sphere; `silentAll(s, t)` whether every hex of a creature's space, at its feet and its head, is. `casting.js` refuses a cast with a Verbal component by a creature that stands in one (before anything is spent or changed; Subtle Spell is let through, as it drops the component), and `resolve.js` `hitWays` offers no spell cast after a hit with a Verbal component from there. `damage()` gives a creature entirely inside Immunity to Thunder damage. The Verbal gate sits in `rolls.js` `slotsFor`, beside the `noSpells` gate, so every way of casting passes it: a reaction spell with a Verbal component (Shield, Hellish Rebuke) is neither offered nor cast from inside the sphere, and a spell cast after a hit is not offered; Counterspell (Somatic only) is. A Multiattack that holds a spell-like action, and a feature that is only spoken, are not gated. Schema lint, reader words, HOMEBREW tables (`terrain.silence`) and a lint test.
- **Hook `invisible`, op `immune`** (See Invisibility): `{ on: 'invisible', op: 'immune' }` as a modifier step. `sight.js` `sees`: a viewer that has it sees a target with the Invisible condition (and one hiding, which is the Invisible condition against its enemies) as if it were visible, at any distance, as it would with Truesight in range; the other checks (light, fog, walls, Blinded) still apply. `vision.js` `signature` includes whether each living party creature has the hook from any source (`modifiers()`: a spell, a trait, an aura, a form), so the party's view is built again when it is gained or lost. Schema lint, reader words (`HOOK_WORDS`, `HOLDER_HOOKS`) and a lint test.

**What players are sent.** Nothing new for a table with no See Invisibility on it: an Invisible creature is still left out of every view, which the twin scenario pins (the same bytes with and without such a creature). While the spell lasts, the party's shared view (`partyView`: a creature is seen if any party member can see it, as with Truesight or Blindsight) holds the Invisible creature, so every player at the table is sent it, not only the caster's player. A per-player sight rule would be a bigger change (W49).

**Decisions.** Silence is not a zone: it has no steps to run on a creature that enters, so the terrain machinery (a place, not an event) fits. "In the sphere" for casting is the caster's own hex. Deafened is left to the DM because a condition put on by a zone stays on after a creature leaves it.

### A class

```js
{
  id: "fighter", name: "Fighter", hitDie: 10,
  primary: ["str", "dex"], saves: ["str", "con"],
  proficiencies: { armour: ["light", "medium", "heavy", "shield"], weapons: ["simple", "martial"] },
  skills: { choose: 2, from: ["acrobatics", "athletics", "..."] },
  levels: {
    1: { grants: ["fighting-style", "second-wind", "weapon-mastery"], choices: [{ kind: "feat", category: "fighting-style" }] },
    2: { grants: ["action-surge", "tactical-mind"] },
    3: { choices: [{ kind: "subclass" }] },
    // ... to 20
  },
  spellcasting: null,
}
```

Features (`second-wind`) live in a `features` table shared by classes,
species and feats. A feature is a name, text, optional modifiers, optional
resource (`uses: 2, recover: "short"`), and optional action built from effect
steps.

#### Build notes: classes as data (amendment, R7)

Settled when the twelve classes were entered (`content/srd52/classes/`, one file each; linted by
`lintClass` in `schema.js`; equipment in `content/srd52/equipment.js`, `lintWeapon`, `lintArmour`):

- **A class** is `{ id, name, hitDie, primary, saves, armour, weapons, tools?, skills: { choose, from },
  table, casting, features, subclass }`. `table` holds the class table's own columns as 20 entries
  each (`rages`, `sneak-attack`, `channel-divinity`; `null` before a column starts). `casting` is
  `null` or `{ ability, kind: 'prepared' | 'pact', cantrips, prepared, slots }` (20 rows; a pact
  caster's `slots` is a count per level with `slotLevel`). The Proficiency Bonus is the same for
  every class and is worked out (2 + (level - 1) / 4, rounded down), not repeated per class.
  `weapons` uses four words: `simple`, `martial`, `martial-light` (Monk), `martial-finesse-or-light` (Rogue).
- **A feature** is `{ id, name, level, text, tier, checked, uses?, grants?, options? }`. Features
  shared by several levels of a class (Ability Score Improvement) are entered once per level.
  `uses` is the feature's own resource: `{ max, recharge: 'short' | 'long' | { level: rest }, short? }`,
  where `short` is how many come back on a Short Rest when the rest come back on a Long Rest.
  `options` are choices made on the sheet (`choices[feature id]`), each with its own tier and grants.
- **An amount** that grows with the class is a number, `{ column }` (the class table),
  `{ mod, min }` (an ability modifier, at least `min`) or `{ perLevel }` (times the class level). A
  modifier's `value` may be one of these in class content; `derive()` puts the number in. A heal
  step may say `addLevel: true` (Second Wind's 1d10 + Fighter level), also baked by `derive()`.
- **Amendment (levels 5 and 6, classes-5).** Three more things a class feature's steps may say,
  all baked by `derive()` into plain dice and numbers, so the effect runner sees nothing new but
  one key:
  - a heal or tempHp step's dice may be an amount, `{ column }` (Wholeness of Body rolls the
    Martial Arts die), and `addMod` may name an ability (`addMod: "wis"`) where a spell's
    `addMod: true` means the spellcasting modifier;
  - a save step's `dc` may name an ability: the class's own DC, 8 + Proficiency Bonus + that
    modifier (Stunning Strike's Focus save DC, `dc: "wis"`). In any other content `dc` is a whole
    number, as before, and the linter now says so;
  - a heal step may say `atLeast: n`, the fewest Hit Points it restores ("minimum of 1 Hit Point
    regained"). This one is read by the effect runner (`effects.js`).
  No new step, hook, op, tag or grant was added.
- **Amendment (levels 7 to 15, #154: Paladin, Cleric, Druid, Sorcerer, Bard).** The vocabulary
  grew by these general parts, each with a linter rule and a test (`test/classes-*.test.js`):
  - *Amounts*: `{ byLevel: { level: value } }` (the value for the highest class level reached; dice
    allowed where dice are: Divine Strike 1d8/2d8) and `{ mod, min, die }` (so many of that die as
    the modifier: Sear Undead). A heal, tempHp **or damage** step may roll a class amount and
    `addMod`; `bake` now works inside `onHit`/`onFail`/... branches. A creature target's `count`
    may be an amount (Abjure Foes: Charisma modifier).
  - *Grants*: `aura { range, modifiers?, immune? }` (an Emanation from the holder giving it and
    its allies there modifiers and condition Immunity, off while the holder is Incapacitated or
    down, blocked by total cover; of auras from one feature id, the best: `modifiers.js`, `aurasOn`;
    a condition an aura makes a creature immune to has no effect on it while there);
    `cure { of, conditions }` (more conditions another feature's pool removes: Restoring Touch);
    `freeCast { list, maxLevel } | { spells }` (with uses: cast through the feature, `cast` with
    `via`, no slot, as its action: Divine Intervention); `conditionImmune` (Nature's Ward);
    `metamagic { id, cost, pool }` and `metamagicMax { n, while }` (Metamagic; `cast` takes
    `metamagic`, `careful`, `heightened`, `transmute`); `exchange { costs, minLevel }` (Font of
    Magic: the `feature` action with `make` or `spend`); `restore { of, max }` (Sorcerous
    Restoration: `shortRest` with `restore: [ids]`).
  - *Feature actions*: `modes` (one of several step lists, chosen with `mode`: Divine Spark);
    `form { types, maxCr, fly, hours, tempHp }` (Wild Shape; Decision 7 built as `forms.js`, below);
    `orCost { resource, n, with? }` (paid from another pool when the feature's uses are gone:
    Dragon Wings, Innate Sorcery with Sorcery Incarnate); `cure { conditions, cost }` on a pool
    (Lay On Hands' Poisoned; `feature` takes `cure: [conditions]`, `amount` may then be 0).
    Damage an area feature deals is rolled once for everyone in it.
  - *Steps*: `with: feature id` keeps a step only for a character with that feature (Sear Undead's
    damage in Turn Undead); `ends.on: 'damaged'` (a condition or modifier ends when its creature
    takes damage: Turn Undead, Abjure Foes). An area target may say `types` (creature types it
    affects: Turn Undead's Undead; a monster's type, a character is Humanoid).
  - *Modifiers*: hooks `speed.fly` (a Fly Speed for a while: Dragon Wings) and `d20` (every D20
    Test, for `onFail` only); tag `spell.cantrip`; `once: 'turn'` on `damage.dealt` (once on each of
    the creature's own turns); a `damage.dealt` add with several `types` deals the one the target
    takes most from (the player's choice, made as a player would); `onFail: true` with an optional
    `cost` (a die added to a failed attack roll or effect save where it could turn it: Bardic
    Inspiration, Peerless Skill, whose use is spent only on a success).
  - *Reactions*: a feature reaction `{ on: 'saveFailed', conditions, range }` (Countercharm), taken
    by instruction only (`always` or `never`).
  - *Options*: a feature with `pick: n` takes a list of up to n option ids (Metamagic); it may be
    left unchosen, and options picked in two such features may not repeat.
  - *Forms* (`forms.js`, Decision 7, first build): a form lays a pack monster's stat block over a
    creature: size, AC, speeds, senses, Strength, Dexterity and Constitution, attacks (none) and
    actions (the block's), Vulnerabilities and initiative; Resistances, damage and condition Immunities are its own together with the block's (class features are kept: Nature's Ward, #169); save and skill bonuses are the better of its
    own (its proficiencies and Proficiency Bonus with the new scores) and the block's. Hit Points,
    mental scores, features and proficiencies stay. What was replaced is kept on `e.form` and put
    back when the lasting effect holding it ends (its hours, a new form, the Bonus Action with no
    form, Incapacitated or 0 Hit Points). No spells in a form; no sheet change while in one.
    Event `form { id, form, name }` (players: where the creature is known); a creature not of the party in a
    form is seen only as the Beast (amended, #169: `seenRecord` sends the Beast's name and `tpl`,
    kind `npc`, no `look` and no `form`; history labels name it the same way, `seenName`). **State version 17**: the migration keeps a whole form, puts back one
    whose effect is gone, and drops a broken one.
- **Amendment (review fixes, #169).** Found by the independent review (#166) and fixed each with a test
  (`test/class-review.test.js`):
  - A spell may say `costly: true`: its Material component has a cost given in the spell or is consumed
    by it (57 SRD spells, each compared with the SRD's Components line). Subtle Spell leaves such a
    component, so the spell can still be seen being cast and Counterspelled.
  - Careful Spell protects other creatures, never the caster. Malformed `metamagic` is a refusal. A
    feature that casts (`freeCast`, Divine Intervention) is refused through `feature` and keeps its use.
    `shortRest` refuses a creature named twice in `restore`.
  - An aura's `range` may be `{ byLevel }` (feet): the Paladin's three auras are 10 feet, 30 from level
    18, so Aura Expansion is `auto` and grants nothing itself (the linter allows that for a feature at
    a level where an aura's range grows). Range is measured from the edge of the holder's space, as an
    Emanation extends from a creature (a Large paladin reaches further from its origin hex).
  - A feature action with a `duration` whose steps hand over a `modifier` with `uses` (a die to spend:
    Bardic Inspiration) is refused for a creature that still holds one from the same feature, from any
    giver ("only one Bardic Inspiration die at a time").
  - Checked against the SRD and pinned, no change: Aura of Protection adds to Death Saving Throws and
    Concentration saves (both are saving throws); Twinned Spell's effective level only changes the
    target count, as no spell in the pack that it can twin scales anything else by slot.
- **Amendment (multiclassing, #175). State version 18.** Built to the SRD 5.2.1 "Multiclassing" rules and each
  class's "As a Multiclass Character" (`test/multiclass.test.js`):
  - *Data*: each class has `multiclass { requires: { all | any: [abilities] }, armour, weapons, skills?, tools?,
    caster: full | half | pact | null }` (linted; left out, a class cannot be combined). The Multiclass Spellcaster
    table is pack data (`srd52/multiclass.js`, `CONTENT.multiclass`).
  - *Sheet*: `classes: [{ class, level, subclass?, spells? }]`, the first class taken first, in place of `class`,
    `level`, `subclass` and `spells`. A sheet with one class is unchanged, and so is what `derive` makes of it
    (checked for every class at every level).
  - *Derive*: total level for the Proficiency Bonus, cantrip scaling and Hit Dice; each feature's numbers, uses and
    recharge by its own class's level; saving throws and full training from the first class, a later class's
    `multiclass` training and skill pick; Hit Points as the first class's level 1 and each class's fixed value after;
    Extra Attack and Armor Class formulas do not stack (the best is taken). A later class's feature whose id an
    earlier class has is renamed `<class>-<id>` with the references inside its own class (cost, `with`, pools), so
    Channel Divinity from Cleric and Paladin are two pools (the SRD says nothing to join them). Spellcasting: each
    class prepares its own spells by its own level and spell-level limit; slots from the class's own table when one
    class casts, else the Multiclass Spellcaster table by full levels plus half levels rounded up. Each spell is cast
    with its class's ability (`spellAbil`); one prepared by two classes uses the better. The record gains `classes`,
    `hitDice` and `spellAbil`.
  - *Engine*: `spellStats(e, s, spell)`; `hdBy` with `shortRest` spending the largest dice first; `levelUp` takes one
    more level in a class or level 1 in a new class at the end; `validate` checks prerequisites (13 in each class's
    primary ability, `any` for the Fighter). Migration to 18 gives a creature with `hitDice` an `hdBy` that agrees
    with `hd`; nothing else changes for saved tables.
  - *Not built*: Pact Magic beside Spellcasting (refused by `validate`); Potent Spellcasting still adds to any cantrip;
    a feature's own save DC and spell attack (not a spell's) still use `castAbil`.
- **Amendment (feats, #189).** Built to the SRD 5.2.1 "Feats" chapter (`test/feats.test.js`). No state change.
  - *Data*: a new kind, `feats` (`srd52/feats.js`, `lintFeatDef`): `{ id, name, category: origin | general |
    fighting-style | epic-boon, prerequisite?: { level?, abilities?: { any, min }, feature?: fighting-style |
    spellcasting }, repeatable?: true | "list", tier, checked, source, text, increase?: { from, points, max },
    proficiencies?: { n }, spellPick?: { lists, abilities, cantrips, level1 }, grants? }`. `grants` is the class
    features' vocabulary. All 17 SRD feats are entered: 6 auto, 8 assist, 3 manual.
  - *Where a feat is taken*: a class feature may say `feat: "any"` (every Ability Score Improvement and Epic Boon
    feature, now `auto`: the engine applies the feat taken there at that feat's tier); the sheet has two Origin
    places, `background` and `species` (the Human's Versatile; species are not entered, so the DM checks the
    species). A Fighting Style feature's options name their feat (`feat: id`, with the feat's name and tier, no
    grants of their own: they grant the feat's), so `choices["fighting-style"]` is unchanged.
  - *Sheet*: `feats: [{ id, at, abilities?, skills?, tools?, list?, ability?, spells? }]`. The sheet's `abilities`
    are its scores before the feats it lists (1 to 20, as before); each feat's points are added in the order of the
    places, none above the feat's maximum (20, or 30 for an Epic Boon); then class features (Primal Champion).
    A choice left out adds nothing, so a sheet that lists no feats, or an imported one, plays exactly as before.
  - *Validate*: the place exists and is used once; an Origin place takes an Origin feat; prerequisites (level: the
    feature's class level for one class, the character's level with several, since the order of levels is not
    kept; abilities: the scores before this feat; feature: a feature of that id or `<class>-<id>`); a feat only once
    unless `repeatable` (`"list"`: again only with another spell list); a Fighting Style feat not already the
    character's Fighting Style; each choice of the right kind and number. `featChoices(sheet)` lists each place, the
    feat taken, the feats it could take now and what is left to choose.
  - *Derive*: each feat becomes a record feature `feat-<id>` (`-2` for a second); Skilled's skills and tools join the
    record's; Magic Initiate's spells join `spells` with their ability in `spellAbil` (a non-caster's `castAbil` is
    the feat's), and its level 1 spell is a `freeCast { spells }` with one use a Long Rest.
  - *Vocabulary*: the amount `{ prof: n }` (n times the Proficiency Bonus: Alert). `freeCast { spells }` casts at the
    spell's own level and casting time, with no slot (it was the Magic action; `freeCast { list, maxLevel }`, Divine
    Intervention, still is).
  - *Not built*: Savage Attacker, Great Weapon Fighting and Two-Weapon Fighting (dice the engine rolls once), Alert's
    Initiative swap, Grappler's grapple parts (grappling is not built), and each Epic Boon's benefit but the score
    and Truesight: the DM applies them. Magic Initiate's spell swap on gaining a level is a sheet edit.
- **Amendment (magic items, #189). State version 20.** Decision 6 built in part, to the SRD 5.2.1 "Magic Items" rules
  (Attunement, Wearing and Wielding Items, Multiple Items of the Same Kind, Attunement Prerequisites;
  `test/items.test.js`).
  - *Data*: a new kind, `items` (`srd52/magic-items.js`, `lintItem`): `{ id, name, category, rarity, attune?: true |
    { by: [classes] } | { spellcaster: true }, wear, base?: { weapon: [ids] | "any" | "melee" } | { armour: [ids] |
    "any" }, bonus?, damageType?, properties?, trained?, mithral?, grants?, variant?: damageType | spell, charges?: { max,
    regain? }, activate?: [{ name?, time, cost?, consumed?, spell?, level?, dc?, effects? }], tier, checked, source,
    text }`. `mithral: true` (armour only): the worn suit has no Stealth Disadvantage and no Strength requirement. `wear` is where its magic works (`carried`: on the person). 76 items: 37 auto, 15 assist, 24 manual.
  - *Grants*, general: `setAbility` (a score becomes this unless already as high; of two, the higher), `bareAc` (with no
    armour and no Shield), `senseRange` (a sense gained or lengthened), and `speeds` may give feet (`{ swim: 40 }`).
    A modifier's damage type `"chosen"` is the item's `type`.
  - *Sheet*: `items: [{ id, item, base?, type?, spell?, equipped?, attuned?, charges? }]` and `attuning: { item, end? }`.
    The sheet is the place: a built character holds items; one typed in by hand gets a pack item's name in `gear`.
    *States*: Decision 6's `carried`, `equipped` and `attuned` are built; `active` (switched on) is not: that is the
    later use action (table-ui E18), for which `activate` and `charges` are the data.
  - *Derive*: an item works while worn (`equipped`, or `wear: carried`) and attuned if it needs it; without the
    Attunement it needs it gives only its mundane item (a magic weapon its plain attack, armour its plain AC). Magic
    armour or a Shield worn is the armour or Shield; a magic weapon held adds an attack `item-<id>` with its bonus,
    damage type and properties. An active item with grants is a record feature `item-<id>`; its flat Armor Class
    bonuses are put in `ac` (with the reason in `why.ac`), its other modifiers read by modifiers.js. Scores: as typed,
    then feats, then bonuses (`abilityBonus`, never lowering a higher score), then `setAbility`.
  - *Validate*: what it is made from, its variant, charges; one each of footwear, gloves, bracers, armour (with the
    sheet's own), headwear, cloak and Shield (with the sheet's own); three Ioun Stones orbiting; armour, Shield and
    weapon training as for mundane gear (Elven Chain counts as trained); at most three attuned, one copy of an item,
    and its prerequisite (a class, or a spellcaster by its own features).
  - *Actions*: `equip { actor, item, on? }` and `attune { actor, item | null, end? }`, by the controller or the DM,
    outside a fight. Attuning and ending Attunement take a Short Rest focused on the item (SRD): `attune` records the
    choice, and the next `shortRest` the character takes makes it, or fails it with the reason (event `attuned`, with
    `failed`). `give` takes a pack item id (with `base`, `damageType`, `spell`) and takes one back by its key; a loot
    line may name `item` (with `base`, `type`, `spell`) and lands as that item on a built character, as a name
    otherwise. Gear handed over in play is kept when a character is made again from a sheet whose gear list is unchanged.
  - *Shield (issue #449)*: `shield { actor, on, item? }` puts a Shield away or takes it up (SRD "Armor": "Shield (Utilize
    Action to Don or Doff)"), by the controller or the DM, for a built character. In a fight it costs the creature's
    action on its own turn, and is refused when it has none, when it is not its turn, or when the Shield is already so;
    outside a fight it is free. A sheet's Shield put away is `shieldStowed: true` beside `shield: true` (carried, not held:
    no Armor Class from it, a hand free for a Two-Handed weapon, `e.shield` unset); a magic Shield item toggles its
    `equipped` (`item` picks one of several) and stays attuned. No Shield, or none the character is trained with, is
    refused. The creature is made again from the sheet as `equip` does. The `shield` event (`id`, `on`, and `key` and `item`
    for a magic one) goes to players for a creature they see, with the item only for their own, never for a hidden one.
    No state version change: a sheet without the field plays as before. The monster AI does not use it.
  - *View*: the party's sheets are open to the party as before, so a player sees their own items and the party's;
    `equip`, `attuning`, `attuned` and `gear` events only for open creatures; nothing about a foe's items.
  - *Migration to 20*: nothing to convert (a sheet without items plays as before); an `attuning` that names no item is
    dropped.
  - *Not built*: using an item (potions, scrolls, wands, charges spent: E18); Attunement ending on death, distance or
    another's Attunement; curses; identifying (an item is always known); encumbrance; drawing a weapon in a fight;
    Sun Blade's proficiency through Shortswords for a class trained only with Light martial weapons; a Luckstone's +1 on
    Initiative (the engine's Initiative reads its own hook, not ability checks).
- **Amendment (levels 7 to 15, #224: Barbarian, Fighter, Monk, Rogue). No state version change**, decided after review:
  what is new in a saved game is optional and read only by the new code (`uses["relentless-rage"]`, a lasting effect's
  `option`, a part's `except`, `fragile: 'unconscious'`), so a version 20 table loads and plays as it did; its
  characters keep the records they were saved with until the DM makes them again from their sheets (`setSheet`,
  `levelUp`), as with #164 (test: `classes-barbarian.test.js`, a version 20 table saved before #224). Each part has a linter rule
  (`lintGrants`, and `lintFeat` for the record) and a test (`test/classes-barbarian.test.js`, `-fighter`, `-monk`, `-rogue`).
  - *Grants*: `moveWith { of }` (starting that feature's effect in a fight adds half the Speed to the turn's movement:
    Instinctive Pounce); `brutal { after?, dice?, options }` (the `attack` action's `brutal: option id`: on its own turn,
    after `after` that turn, once a turn, a Strength attack with no Disadvantage gives up Advantage; a hit deals `dice`
    more of its type and runs the option's steps on the target; `unique` keeps only the most recent on a target;
    a later feature adds options); `relentless { while, dc, step, hp }` (at 0 Hit Points without dying outright while
    `while` has its effect going, a Constitution save against `dc` plus `step` per use since the last rest, counted in
    `uses[feature id]` and cleared by either rest: Relentless Rage); `initiative { regain, upTo?, heal?, addLevel?,
    unless? }` (on rolling Initiative, run after the action in `watch`: uses of `regain` back, all or up to `upTo`,
    Hit Points with `heal`; with uses of its own only when it gives something back; Persistent Rage, Uncanny
    Metabolism, Perfect Focus); `persist { of, endsOn: 'unconscious' }` (that feature's effect needs no extending and
    ends early only on that condition: `fragile: 'unconscious'`); `reroll { cost, add? }` (a failed save rolled again
    for a use of `cost`, adding `add`, the new roll standing, where it could succeed: Indomitable, Disciplined
    Survivor); `missed { modifier, ends }` (after a missed attack roll, that modifier against that target: Studied
    Attacks); `evasion: true`; `surfaces: true` (no armour or Shield: walls as with a Climb Speed equal to Speed, and
    water crossed but not stopped on, as the engine has no swimming; vertical surfaces are the DM's: Acrobatic Movement); `selfCure { conditions }` (at the end of each of its turns
    one of these it has ends: the one named in `endTurn`'s `cure`, the only one, or with several and no pick a
    `manual` event for the DM: Self-Restoration); `allTypes { of }` (that feature's reaction loses its damage types:
    Deflect Energy); `fleet { of }` (that feature without a Bonus Action after a different Bonus Action, once a turn:
    Fleet Step); `cunning { max?, options? }` (the `attack` action's `cunning: [option ids]`: Sneak Attack dice given up
    before the roll, effects after the damage; an option is `{ id, name, cost, effects?, duration?, needs?, size?,
    keepHidden? }`; Cunning Strike, Improved Cunning Strike, Devious Strikes, Supreme Sneak); `attune: n` (magic items
    it may be attuned to: Use Magic Device; `attuneMax(sheet)` in derive.js). A feature reaction may be `{ on:
    'damaged', attack: 'melee', within }` (Retaliation: one melee attack, its first, against a hostile creature within
    `within` feet that damaged it; instruction always, never or ask).
  - *Feature actions*: `acts: [dash | disengage | dodge]` (the action also takes these: Patient Defense and Step of the
    Wind with a Focus Point; refused outside a fight when nothing else would happen). A feature action's save with
    its own `dc` is the DC of a save that ends what it did (Intimidating Presence).
  - *Modifiers*: hook `opportunity` (`autoFail`: no Opportunity Attacks: Staggering Blow); op `floor` on `check` (a
    d20 under it counts as it: Reliable Talent) with tag `check.proficient`; `except: 'source'` on `attack.received`
    (not for the source's own rolls) and `stack: false` (of several of one name, one applies and is used up: Sundering
    Blow). `attack.received` adds now count toward the roll (no content used one before). An ending may say
    `orDamaged: true` beside a save (Knock Out).
  - *Choices made in advance*: a feature with `initiative` and uses, or with `reroll`, is listed by `reactionsOf` with
    `kind: 'free'` (it does not spend the Reaction) and options `never` (the default, as for a reaction that spends a
    slot: Shield) / `always`, set with the `reactions` action. No trigger looks at them; they are read where they apply.
    Retaliation costs only the Reaction and defaults to `always`, as the Opportunity Attack and Uncanny Dodge do.
  - Cunning Strike leaves at least one Sneak Attack die ("when you deal Sneak Attack damage"). Rage of any kind ends
    when its creature's sheet or record puts it in Heavy armour (`donned`, sheets.js). Reliable Talent's check event
    keeps the real d20 face, with `floor: { name, value, was }`.
  - *Built below level 7 because a feature here needs it*: Uncanny Metabolism (Monk 2), the Focus Point versions of
    Patient Defense and Step of the Wind (Monk 2), Cunning Strike (Rogue 5).
  - *Not built*: Weapon Mastery (so Tactical Master), Heroic Inspiration (so Heroic Warrior), jumping, carrying a
    creature, moves "straight toward" or "immediately after" (Forceful Blow, Withdraw, Fleet Step's timing), food and
    drink, using magic items (Use Magic Device's charges and scrolls): each is a `manual` step or the DM's by the text.
- **Amendment (levels 7 to 15, #232: Ranger, Warlock, Wizard). No state version change**, for the reason given for #224:
  what is new in a saved game is optional and read only by new code (`uses["overchannel"]`, a part's `ends.who`, a source's
  `sure`, `max`, `maxTemp`, `empower` and `spell`, encounter flags `hit:`, `after:`, `prey:`), so a version 20 table loads and
  plays; its characters keep their old records until made again from their sheets (test: `classes-warlock.test.js`, a version
  20 table saved before #232). A saved warlock sheet of level 10 or more must then choose Fiendish Resilience and Mystic
  Arcanum, which are new choices. Each part has a linter rule and a test (`test/classes-ranger.test.js`, `-warlock`, `-wizard`).
  - *Grants*: `empowered { school, list, ability }` (Empowered Evocation: `cast` takes `empower`, false or which damage roll;
    with one roll it is added unless false, with several the DM is told unless one is named; a roll shared by an area gets it
    once); `overchannel { list, maxSlot, die }` (`cast` with `overchannel: true`: a damaging spell of that list with a slot of
    1 to `maxSlot` deals its dice at their highest, faces marked `max`; from the second use since a Long Rest, counted in
    `uses[feature id]` and cleared by a Long Rest, `slot × (uses + 1)` of `die` in Necrotic damage to the caster, ignoring
    Resistance and Immunity: `damage(..., { pierce })`); `afterHit { modifier }` (an attacker that hits it gets that
    `attack.roll` modifier against it until the end of the current turn: Multiattack Defense); `markSpread { spell, range }`
    (`attack` with `prey`: once a turn, when the attack damages a creature `spell` marks, the mark's damage to another seen
    creature within `range` of it: Superior Hunter's Prey); `steadfast { spell }` (damage makes no Concentration save for
    that spell: Relentless Hunter); `restExhaustion: 'short'` (a Short Rest lowers Exhaustion by 1: Tireless); `spellRange
    { spell, perLevel }` (that spell's range longer by so much per class level: Eldritch Spear); `repel { spell, feet }`
    (`cast` with `repel`: each Large or smaller creature the spell's attack hits is pushed that far away, up to `feet`:
    Repelling Blast). A feature reaction may be `{ on: 'damaged', resist: true }` (Superior Hunter's Defense: Resistance to
    the damage's type, this instance and the rest of the turn; several types at once go to the DM and spend nothing;
    always, never or ask).
  - *freeCast* of named spells may say `atWill` (no uses: the invocations that cast a spell without a slot), `self` (on
    its caster only), `dark` (only in Dim Light or Darkness: One with Shadows), `sureSave` (the caster succeeds on the
    spell's saves without rolling, `save` event `sure: true`: Contact Patron), `maxTemp` (Temporary Hit Point dice at their
    highest: Fiendish Vigor) and `time: 'action'` (cast as a Magic action whatever its casting time: Pact of the Chain).
  - *Feature actions*: `after: 'hit'` (used on a creature its creature hit with an attack roll this turn, once a turn; the
    hit sets the flag in `rollToHit`) and `orSlot: true` (with its uses spent, `feature` with `slot` spends a Pact Magic slot
    of that level instead: Hurl Through Hell).
  - *Options*: a feature's `pick` may be `{ column }` (Eldritch Invocations by the Invocations column; `pickFor(f, c, level)`
    in derive.js); an option may have `requires { level?, option?, spell? }` (a class level, another option of the same
    feature chosen with it, a spell the class knows: invocation prerequisites, checked by `validate`) and `uses` (Gift of the
    Depths' Water Breathing, each Mystic Arcanum spell).
  - *Modifiers*: `spell: id` on `damage.dealt` (only that spell's damage: Agonizing Blast; a spell's source carries its id to
    `dealt` as `spellId`); tags `attack.opportunity` (Escape the Horde; `rollToHit` passes it) and `target.notFiend` (Hurl
    Through Hell). A `tempHp` step may say `atLeast` (Tireless). A `move` step may say `largest: size` (Repelling Blast; added
    by the engine, not by content). A part's ending may say `who` (the creature whose turn it ends with: "the current turn").
  - *Built below level 7 because a feature here needs it*: Favored Enemy's free Hunter's Mark (Ranger 1: three features turn
    on the mark), Eldritch Invocations (Warlock 1: the invocations gained at 7 to 15 are what it gives).
  - *Not built*: the pact weapon and the invocations that need it, Devil's Sight, Pact of the Tome, familiars, a second copy
    of a repeatable invocation for the same cantrip or of Lessons of the First Ones (DEBT C16).
  - *Review fixes (#234)*: Superior Hunter's Defense answers only damage of a damage type, and not the DM setting Hit
    Points (`raw`); outside a fight there is no turn, so it resists only the damage that set it off (no lasting part), and its
    Reaction stays spent until the creature's next turn in a fight, as any Reaction taken outside one. Empowered Evocation is
    not added unasked when the roll also catches a creature not hostile to the caster (the caster included): the DM is told,
    and `empower` adds it; nor for an Evocation spell whose damage the engine does not roll as it is cast (a zone's later
    damage, a manual spell's dice): the DM is told. A sheet change made by an item (`give`, `equip`, `attune`, attuning at a
    rest) is refused only for a problem the sheet did not already have (`newProblems`, sheets.js), so a warlock saved before
    #232 without its new choices still takes items; `setSheet` and `levelUp` ask for them. Players' views leave out a part's
    `ends.who` and a fight's flags that name a creature hidden from the party; a reaction question carries `dtype`. True
    Strike's Agonizing and Repelling Blast are entered, `manual` (the engine does not resolve True Strike). The build
    screen reads `pick` through `pickFor`.
- **What `grants` can say** is a closed list (`GRANTS`): `modifiers`; `action` (a Bonus Action,
  action or free use with a target and effect steps, a `duration` for a lasting one, a `cost` in
  another feature's uses, `gain` of an extra action or attacks, a healing `pool`, `renew` and
  `noSpells` for Rage, `firstAttack` for Reckless Attack); and numbers `derive()` folds into the
  record: `ac` (an Unarmored Defense formula), `armouredAc`, `rangedAttack`, `speed`, `speeds`,
  `senses`, `saves`, `extraAttack`, `sneak`, `martialArts`, `hp`, `bonusActs`, `expertise`,
  `skills`, `abilityBonus`, `cantrips`, `proficiency`, `recover` (Arcane Recovery),
  `resist`, `critOn`, `spellLists`, `spells` (always prepared).
- A feature at tier `manual` may still grant an action whose only steps are `manual`: the engine
  enforces its cost (the action, the use) and shows the text. A feature at tier `auto` must grant
  something, have uses, or be Spellcasting.
- **`derive(sheet)` and `validate(sheet)`** are in `packages/rules/src/derive.js`. The sheet as
  built: `{ name, class, subclass?, level, abilities, skills, extraSkills?, expertise?, choices?,
  armour?, shield?, weapons?, spells?, size?, speed?, senses?, tools?, gear?, look? }`. Ability
  scores are entered as they stand after background and feats (species, backgrounds and feats are
  not entered yet); `extraSkills` are the background's or species' skills. Hit Points use the fixed
  value per level. A Shield takes a hand, so a Versatile weapon's two-handed attack is listed only
  without one; a Thrown melee weapon is listed twice (melee and thrown). The record gains `feats`
  (each feature with its numbers put in), `hitDie`, `armour` (the category worn), `shield`,
  `critOn`, `bonusActs` and `pact`, and attacks gain `abil`, `weapon` and `time`.
- **Three situation tags** were added: `attack.str` (an attack using Strength: Rage, Reckless
  Attack), `attack.spell` (a spell's attack roll: Innate Sorcery), `self.notIncapacitated` (Danger
  Sense, Aura of Protection).

## Characters

### Quick entry first

Full character creation is a long road (species, backgrounds, 12 classes, 20
levels, feats, equipment, spell lists). Your campaign should not wait for it.

**Quick entry** is a form the DM or player fills in from an existing sheet:
name, class and level (for display), ability scores, proficiency bonus, saves
proficient, Armor Class, hit point maximum, speed, attacks, spell slots,
spells known, and features as free text. It produces a sheet marked
`mode: "manual"`, whose record is taken as typed.

- It works for any character from any source at any level.
- Attacks and spells chosen from content packs resolve normally. A spell not
  in the packs can be added by name as `manual`.
- It deliberately breaks goal 4 for these characters, and says so on the
  sheet: "Numbers entered by hand".
- A manual sheet can later be converted to a built one, keeping its `state`.

### Built characters

A built sheet records choices only:

```js
{
  mode: "built", name: "Brenna",
  species: "human", background: "soldier",
  classes: [{ id: "fighter", level: 3, subclass: "champion" }],
  abilities: { method: "standard-array", base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 } },
  choices: { /* keyed by the choice's id: skills, feats, fighting style, masteries, spells */ },
  equipment: [{ id: "chain-mail", equipped: true }, { id: "longsword", equipped: true, hand: "main" }],
  hp: { method: "average" },
  reactions: { "opportunity-attack": "always" },
}
```

`derive()` applies, in order: species, background, class levels, feats,
equipment, then modifiers. It returns the record plus a `why` map
(`ac: ["Chain Mail 16", "Shield +2"]`) that the sheet UI shows when a number
is tapped.

`validate(sheet, content)` returns the list of problems (a choice not made,
an option not allowed, two shields). A sheet with problems can be saved but
not brought into play without the DM's override.

### Levelling

`levelUp` is an action. The player proposes it with their choices; the DM
approves it (or the table setting "players level themselves" is on). The
engine validates against the class data, re-derives the record, raises
maximum hit points, and logs it. It is refused during a fight.

## Conditions, durations and concentration

### Conditions as data

The fifteen conditions **(check the list)** are entries in `conditions.js`:

```js
{ id: "restrained", name: "Restrained", visible: true,
  modifiers: [
    { on: "speed", op: "set", value: 0 },
    { on: "attack.received", op: "advantage" },
    { on: "attack.roll", op: "disadvantage" },
    { on: "save.dex", op: "disadvantage" },
  ],
  text: "..." }
```

Flags cover what modifiers cannot: `incapacitated: true` (no actions, bonus
actions or reactions), `includes: ["incapacitated", "prone"]` for conditions
that imply others, and `levels` for one that stacks. `also` holds, in plain
words, the part of a condition the engine does not apply; the DM is shown it
when the condition is put on a creature. A modifier whose `when` the engine
cannot judge is not applied.

The DM can put any condition on a creature or take it off
(`{type:"condition", actor, condition, on, level?}`). Until durations exist
(R4), nothing else ends a condition except standing up from Prone. `visible` decides whether players see it on a creature
that is not theirs; the view layer reads it instead of its current fixed list.

On a creature, `cond` changes from booleans to instances:

```js
cond: { restrained: { source: "m4", ends: { on: "save", save: "str", dc: 13, at: "turnEnd" } } }
```

`cond.prone` stays truthy for a creature that is prone, so existing checks
keep working during the migration.

A condition instance may carry a `level` for conditions that stack, such as
Exhaustion; its modifiers can scale by it (`value: { perLevel: -2 }`).

### What ends an effect

| `ends.on` | Ends when |
|---|---|
| `time` | the world clock reaches a value (one round is six seconds) |
| `turnStart` / `turnEnd` | the named creature's next turn starts or ends |
| `save` | the affected creature succeeds on a repeat save at a stated moment |
| `concentration` | the caster's concentration ends |
| `rest` | the next short or long rest |
| `manual` | the DM removes it |

As built (task R4): a spell whose `duration` is not `instant` becomes one
effect record, `{ id, name, spell, source, conc, lasts, until, parts }`.
`parts` lists exactly what it put on creatures, a condition or a modifier
each, so ending the effect takes exactly that off. In a fight `until` is a
round, and the effect ends at the start of its caster's turn in that round;
outside one it is a time on the world clock. When a fight ends, rounds left
become clock time. A `condition` step may carry its own `ends`
(`turnStart`, `turnEnd`, or a repeat `save`), and an effect whose parts
have all ended is over. `duration` is read from fixed forms: a number of
rounds, minutes, hours or days, or `until dispelled` and `special`, which
the engine records but cannot time.

Active effects live in one list in the game state, `state.effects`, each with
its source, targets, the modifiers and conditions it applies, and its ending
rule. An effect that covers an area is anchored either to hexes (a wall, a
cloud) or to a creature (an aura that moves with it); who is inside is
re-tested when anything moves. Removing the effect removes what it applied. The engine checks endings
at turn boundaries and whenever the clock moves.

### Concentration

A creature concentrates on at most one effect. It ends when the creature
casts another concentration spell, is Incapacitated or dies, or fails a
Constitution save after taking damage (DC 10 or half the damage, whichever is
higher, to a maximum of 30 **(check)**). The save is automatic and logged.
The caster's player, or the DM, can also end an effect at any time.

## State version and saved tables

The game state's `version` goes from 1 to 2. `migrate(state)` upgrades a
version 1 state in place: boolean conditions become records and ids become
kebab-case. Later tasks extend it: `state.effects` arrives with R4, and
creatures become `{ ...record, sheet, state }` with R7. The server runs it when loading a table
and solo play runs it when loading from browser storage. A test keeps a saved
version 1 table and checks it still loads and plays.

## Views

The view layer needs three changes, each small because of its allow lists:

- An Open creature's `sheet` is sent with it. A Seen creature's is not.
- Conditions shown on a Seen creature come from `visible` in the data.
- `state.effects` is sent filtered: an effect is included only if one of its
  targets is Open, or it is marked `visible` (a wall of fire is; a charm is not).

## Checking the data

`npm test` gains a content linter, with no dependencies:

- every file exports data only (no functions, no imports)
- required fields present and of the right type for each kind
- ids unique; every reference (a spell on a class list, an action in a
  multiattack, a feature on a level) resolves
- every effect step, hook, op and tag is in the closed lists
- dice strings parse; areas have a shape and size; ranges are numbers or
  known words
- `text` is present and `source` is set
- an entry marked `auto` contains no `manual` step

It prints a coverage table: entries per kind, per tier. That table is how
progress on the SRD is tracked.

A second check, for a human or a careful agent: each data pull request quotes
the SRD heading for a sample of its entries so a reviewer can compare.

## Known costs and risks

- **The vocabulary will be too small.** Expect amendments. The closed lists
  make each one a deliberate decision instead of drift.
- **`derive()` is where rule bugs will hide** (stacking AC formulas, which
  bonuses combine). It needs the densest tests in the project.
- **Manual-tier spells put work on the DM.** That is the honest state of the
  engine, and it is still less work than a tabletop with no automation.
- **Quick entry lets wrong numbers in.** They are labelled, and they are the
  player's own sheet.
- **Standing-instruction reactions are not the rules as written** for
  reactions that involve a choice. Those stay manual until stage B.
- **Migration touches every saved table.** The live server has few; the test
  with a saved version 1 table is the guard.

## Tasks

Order matters down to R4. After R4, the data tasks can run in parallel with
each other and with the engine tasks.

| # | Task | Who | Touches | Done when |
|---|---|---|---|---|
| R1 (built) | Content pack layout, loader, and linter; move the existing 6 spells, 3 monsters and 4 pregens into `srd52/` in the new format | Fable | `content/**`, new linter, `scenario.js` | Linter passes; all existing tests pass unchanged apart from ids |
| R2 (built) | Effect steps: resolve `attack`, `save`, `damage`, `heal`, `condition`, `manual` from data on a resumable stack; delete the four hard-coded spell kinds. `modifier`, `move` and `resource` steps are handed to the DM until R3 and R4. Weapon attacks stay flat records until R3 and R10 | Fable | `engine.js`, new `effects.js` | The six spells play identically from data; a `manual` spell enforces its costs and shows its text |
| R3 (built) | Modifier system and the fifteen conditions as data; state version 2 and `migrate()`. Version 2 makes conditions records; the split of a creature into record, sheet and state moves to R7, where `derive()` needs it | Fable | `engine.js`, new `modifiers.js`, `view.js`, `conditions.js` | Every existing advantage and disadvantage case comes from data; saved version 1 table loads |
| R4 (built) | Durations, `state.effects`, concentration | Fable | `engine.js`, `effects.js` | An effect ends at each kind of boundary; concentration breaks on each trigger |
| R5 | Quick entry: form, manual sheets, DM adds a character to the table | any agent, reviewed | `app.js`, `index.html`, small engine action | A level 5 character typed from a paper sheet can be claimed and played |
| R6 (part 1 built) | Standing-instruction reactions | Fable | `engine.js` | Opportunity Attack honours always / never; one spell reaction works |
| R7 | `derive()` and `validate()` for built sheets: species, backgrounds, one class to level 5 | Fable | new `derive.js` | A built Fighter 1 to 5 matches hand-checked numbers at each level |
| R8 | Character builder UI and `levelUp` | any agent, reviewed | `app.js`, `index.html` | A new player can make a level 1 Fighter on a phone |
| D1 | Spells, in batches by level | any agent | `content/srd52/spells-*.js` | Linter passes; tier set honestly; SRD headings quoted in the PR |
| D2 | Monsters, in batches by letter | any agent | `content/srd52/monsters-*.js` | as D1 |
| D3 | Equipment: weapons, armour, gear | any agent | `content/srd52/equipment.js` | as D1 |
| D4 | Remaining classes, species, backgrounds, feats | any agent | `content/srd52/*.js` | as D1; each class checked by `derive()` tests from R7 |

| R9 | Space: `z`, surfaces, movement modes, size and footprints, falling | Fable | `engine.js`, `hex.js`, `render.js`, map format | A Large creature blocks three hexes; a character climbs a tree and shoots from it; a flyer knocked Prone falls |
| R10 | Equipment states, hands, charges; attacks derived from what is held | Fable | `derive.js`, `engine.js` | An item's bonus applies only in its required state; drawing a weapon costs what the rules say |
| R11 | Forms | Fable | new `forms.js`, `engine.js` | A character becomes an SRD beast and back, with size, speed, attacks and hit points following the form's rule |
| R12 | Table rules: declaration, storage, rule points; encumbrance and spell materials as the first two | Fable for the mechanism, any agent for options | `engine.js`, content, DM panel | The DM switches encumbrance on and an overloaded character slows down with nobody entering a weight |
| T1 | Combat tracker v1 | any agent | `app.js`, `index.html`, `style.css` | The DM can run a fight from the tracker panel on a phone |
| T2 | Combat tracker v2 | any agent, after R4 | as T1 | Effects, concentration and delays are visible and editable |

D1 to D3 can start as soon as R1 is merged, because the linter defines the
format. Entries written before R2 to R4 land are simply entered at the tier
that is honest then, and promoted later.

R5 is the fastest route to your own campaign and depends only on R1. T1
depends on nothing and can start today.

Suggested order for the strongest model: R1, R2, R3, R4, then R9 (space),
because size and height change what "adjacent" and "in range" mean and are
cheaper to add before hundreds of monsters are entered than after.

#### Build notes: wave 3b part 1 (amendment, #786)

Tests in `packages/rules/test/wave3b1-spells.test.js`, and a `twin()` scenario in `packages/server/test/twin-worlds.test.js`. Globe of Invulnerability and Antilife Shell are built (both `assist`). Numbers compared with `reference/srd52/srd52-flow.txt` (Globe of Invulnerability 27505, Antilife Shell 24136: the 10-foot Emanation, Concentration, up to 1 minute and up to 1 hour, Constructs and Undead excepted, levels 6 and 5, "level 5 or lower", one level more for each slot level above 6).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Globe of Invulnerability | manual | assist | objects inside; spells the engine cannot aim; effects already running; the barrier's height |
| Antilife Shell | manual | assist | touch spells, Opportunity Attacks, forced movement through it; a creature whose type is unknown; the whole aura when its caster is hidden from the party |

**Added.**
- **Terrain keys `globe: true` and `shell: true`**, each alone in its `terrain`, on a lasting spell whose area is an Emanation (until now an Emanation could carry no terrain, as it moves with its caster). Schema lint, reader words, HOMEBREW tables (`terrain.globe`, `terrain.shell`) and a lint test. `terrain.js`: `globesOf`, `shellsOf`, `inGlobe`, `inShell`. `casting.js` lays out a globe's columns (the caster's own space too) and its origin where it went off; a shell keeps `follows: caster` and no hexes.
- **Globe**: in `cast`, a spell whose level is below the globe's (`fx.level`, the slot it was cast with, less one: 5 or lower from a level 6 slot; the level of the spell as cast counts: the SRD says a spell cast with a higher slot "takes on the higher level for that casting", so a level 1 spell cast with a level 6 slot is a level 6 spell and gets through) cast by a creature not inside that globe leaves out what is inside. Aimed at an area, the creatures inside are left out of its targets and the barrier's columns out of its hexes (so a zone or terrain it lays out leaves the inside bare). Aimed at creatures, one inside may be targeted and the cast is paid for, and the creature is treated as an invalid target (`warded`: a `note` "does nothing", never a faked save). Cast from inside, a spell is not looked at.
- **Shell**: `world.js` `shellsFor`, `shelledStep`, `shelledReach`, `shellRefusal`. `moveOptions` leaves out a step that takes a bound creature from outside the aura into it (walking, climbing, flying and ladders), so the AI never plans it, and `move` names the aura when that is the only reason a place is refused (`opts.unshelled` asks the question). `attack` (a melee attack) and `aimAction` (an action with a reach) refuse a melee attack of 5 feet reach with one end inside and the other outside, before anything is spent. The SRD lets an affected creature attack "with Ranged or Reach weapons through the barrier", so an attack record or monster action whose reach is more than 5 feet (a glaive, an ogre's or violet fungus's 10-foot reach) is let through, and a 5-foot weapon or natural attack is stopped (the decision: the engine has no Reach property on a monster action, so reach beyond 5 feet stands for it); the monster brain (`ai.js`) skips such targets (`shelledReach` is exported from `engine.js`: the one change there). A creature already inside is not pushed and may move within and out. After each step of the caster (`movement.js` `shellCatch`) the spell ends if a Huge or smaller bound creature is inside the aura that was not before. Constructs and Undead are not bound; the caster is not bound by its own; allies are.

**What players are sent.** A refused move or attack of a creature the party can see names the aura (`Antilife Shell keeps ... from passing into it`). A shell whose caster the party does not know of (hidden, hiding or unseen: `shellSeen`) binds nobody and ends for nobody, so a refusal, or a spell that ends, never tells a player that something stands in a place; the `manual` event at the cast is the DM's alone. The twin scenario holds a visible creature walking into a hidden caster's shell: the same bytes as on a bare cell. A globe judges by the caster's and the targets' places only, and a creature that is hidden inside is left out of an area by its hex, not by being there, so the cast event is the same with or without it.

The aura moving over a creature the party does not know of ends nothing; the DM alone gets a `manual` event to judge it (tested). A second twin scenario holds a hidden creature inside a Globe with a spell cast from outside at the area, through the real `cast`.

**Decisions.** The SRD's "Huge or smaller" ends the spell, so a Gargantuan creature the aura moves over does not. A creature whose type the engine cannot tell is bound (it cannot be shown to be a Construct or Undead). Opportunity Attacks and touch spells are not gated: they are reach, but go through other paths; the DM judges them (W51).

#### Build notes: wave 3b part 2 (amendment, #786)

Tests in `packages/rules/test/wave3b2-spells.test.js`, and a `twin()` scenario in `packages/server/test/twin-worlds.test.js`. Dispel Evil and Good, Confusion and Bestow Curse are built (all `assist`). Numbers compared with `reference/srd52/srd52-flow.txt` (Dispel Evil and Good 26077, Confusion 25161, Bestow Curse 24571: levels 5, 4 and 3; Concentration, up to 1 minute for each; the 10-foot-radius Sphere, range 90 feet, +5 feet of radius per slot level above 4; Wisdom saves for Confusion and Bestow Curse, Charisma for Dismissal; the four curses; the d10 table 1, 2 to 6, 7 to 8, 9 to 10 with 1d4 for the direction; Bestow Curse's levels 4, 5 to 6, 7 to 8 and 9).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Dispel Evil and Good | manual | assist | Break Enchantment and Dismissal (Magic actions of the spell, with the Charisma save and sending a creature home), and ending the spell with them |
| Confusion | manual | assist | walking a creature that rolled 1; creatures the party does not know of that a 7 or 8 could pick; the later attacks of Extra Attack at the chosen creature on a 7 or 8; the Sphere's radius for a slot above 4 |
| Bestow Curse | manual | assist | the Dodge action forced by the third curse (the engine rolls the save); the longer time and no Concentration from a higher slot |

**Added.**
- **Step `confuse: true`** (Confusion), with `ends` as a condition has (`ends: { on: 'save', save, at: 'turnEnd' }` only), in a spell that lasts. `rolls.js` `confuse`: a part `{ target, confuse: { had } }` on the lasting effect, with the repeated save the step gives (`durations.js` `boundary` rolls it, at the end of each of the creature's turns; a success ends it on that creature). While it holds, the creature's Reaction is marked spent (`reactionUsed`, which `canReact` reads), so no Reaction of any kind is offered or taken; `had` is what it was, and `endPart` gives it back when the last such part ends. `resolve.js` `confusedOn`, run at the end of `beginTurn`: no Bonus Action (`budget.bonus` 0), the Reaction marked again (the turn gave it back), and 1d10 rolled. 1: no movement and no action (the engine takes both) and a direction from 1d4 told to the DM, who walks the creature (it does not steer a creature on a compass heading). 2 to 6: no movement, no action. 7 or 8: no movement; the Attack action is left, the creature to attack is picked and the turn flags `confused:<id>` and `confusedFoe:<id>:<foe>` are set; `attacks.js` `attack` refuses another target (`confusedFoe`), and the brain (`ai.js` `confusedStep`) makes that one melee attack and ends its turn. 9 or 10: it chooses. All told to the DM alone, in `partial` `manual` events (a `note` would name a creature). `durations.js` `confusedNow` keeps the Reaction marked when a Confused creature joins a fight or one begins. Schema lint, reader words, HOMEBREW tables (`step.confuse`) and lint tests; the sample pack's Gloom Snare gained the step, so the pinned hashes in `homebrew-subclass.test.js` are re-measured.
- **Choice kind `curse`, and step key `ifChoice: [values]`** (Bestow Curse). `CURSES`: `str` to `cha` (Disadvantage on checks and saves with that ability), `attacks`, `dodge` and `damage`. A spell whose choice is of a curse says in each step which values it is for; `casting.js` `chooseIn` leaves out of the cast the steps for another curse (in branches too) and fills the chosen ability into `scope.ability: 'chosen'`. A step with `ifChoice` needs `choice: { of: 'curse' }`, and the values must be the choice's (`from` may narrow them). Schema lint, reader words (`CURSE_WORDS`), HOMEBREW tables (`step.ifChoice`), the dry run's sample and lint tests.
- **Modifier key `against: 'source'`**, on `attack.roll` only, in a modifier put on the target (no `to`): it holds only against the spell's caster (`rolls.js` `modifier` keeps `against: <caster>` on the part; `modifiers.js` already matched it to the creature rolled against). Without a caster the step goes to the DM. Schema lint, reader words and a lint test.

**What players are sent.** Nothing new for a table with no Confusion on it. A confused creature's roll, its direction, its pick and its reach are in `partial` `manual` events: the DM's alone (tested through `viewEvents`). The pick leaves out every creature the party does not know of, and the die for it is drawn whatever the pool (`rand` is called once), so what a player is sent, and the dice that follow, do not depend on a hidden creature; the turn flags `confusedFoe:<id>:<foe>` already drop out of a player's flags when a creature they name is hidden (`view.js`). The refusal of an attack at another target names the chosen creature, which the party knows of. A `twin()` scenario holds a hidden creature on the map while a confused creature rolls a 7 or 8 and its turn is taken; one inside the confused creature's reach cannot be built (a creature the DM hides is never in the fight, and one forced into the order shows as `someone` by design), so that the pick skips an unknown creature is tested in the rules test, with a creature that is hiding. Bestow Curse and Dispel Evil and Good add no event.

**Decisions.** Dispel Evil and Good's list has no Aberration (Protection from Evil and Good's does; the SRD text of this spell lists five types, tested against an Aboleth); the cast has no roll of its own, but the entry keeps `roll: "save:cha"` for the Dismissal save so the pinned counts by roll do not move. Break Enchantment and Dismissal are the DM's because a Magic action of a spell already cast has no hook (W52). Confusion: "within reach" is the longest melee reach of the creature (its attack records, or a monster action's `reach`), 5 feet at the least, through nothing that gives Total Cover; the creature itself is never in the pool; creatures at 0 Hit Points are. A 7 or 8 with nobody the party knows of in reach takes the creature's action (the SRD: no action; the DM makes the one attack by hand if it finds an unknown creature in reach); this depends only on creatures the party knows of, so it shows a player nothing about a hidden one. With a creature picked, only the one melee attack is allowed: Dodge, Dash, Disengage, Hide, Search, a feature, a spell and an `act` at another target are refused with the reason (`confusedOnly`). A party creature's player is sent a plain `note` with the roll and what it may do. Casting Confusion again on a creature it already holds keeps one part. Bestow Curse: "Disadvantage on ability checks and saving throws made with that ability" is two modifiers (`check`, `save`) with the one ability; the extra Necrotic damage is added to all damage the caster deals the creature through `damage.dealt` (an attack or a spell, as the SRD says), once for each damage roll. A curse cast with a higher slot keeps a minute of Concentration in the engine (W52).


#### Build notes: wave 4 part 1 (amendment, #786)

Tests in `packages/rules/test/wave4p1-spells.test.js`. No engine change: Fly is made of a modifier the engine already has, and the two spells the engine cannot do stay `manual`. Numbers compared with `reference/srd52/srd52-flow.txt` (Fly 27146: level 3, Action, touch, Concentration up to 10 minutes, Fly Speed 60 feet, hover, one more creature per slot level above 3; Feather Fall 26756: level 1, Reaction, 60 feet, 1 minute, up to five falling creatures, 60 feet per round, no damage on landing; Jump 28399: level 1, Bonus Action, touch, 1 minute, 30 feet for 10 feet of movement once on each of its turns, one more creature per slot level above 1).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Fly | manual | assist | hovering (the engine lends the Fly Speed through `speed.fly`, not `hover`, so a flyer knocked Prone or Incapacitated falls); a creature that can stop its own fall |
| Feather Fall | manual | manual | everything: the cast, the slowed descent and the landing without damage |
| Jump | manual | manual | everything: the engine has no jump |

**Added.** Nothing: no new step, hook or op.

**Found.** A lent Fly Speed that ends while the creature is aloft already makes it fall: `gravity` in `engine.js` runs after every action (and so after `endEffect`, Concentration breaking and an effect running out), and `aloft` reads the modifier. The tests show a creature at 30 feet dropping to the ground with damage when Fly ends. Nothing was needed to close that gap.

**What players are sent.** Nothing new. Fly adds a lasting effect and a `fell` event the engine already sends; a fall is shown to a player only for a creature they can see, as before.

**Decisions.** Fly keeps its `manual` step for hovering, and says so. Feather Fall: the SRD trigger is "a creature you can see within 60 feet of you", so the falling creatures must be ones the caster can see; the text says so and a test pins it. It stays `manual` because the engine has no reaction trigger on a fall (`reactions.js` has none, and `cast` refuses a Reaction spell without a standing instruction): adding one means a prompt in the middle of `fall` and the gravity pass, and a slowed descent the fall rule does not have. Jump stays `manual`: movement has no jump, so there is nothing for a spell to lend (W53).

#### Build notes: wave 4 part 2 (amendment, #786)

Tests in `packages/rules/test/wave4p2-spells.test.js` and two twin scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Find Traps 26926: level 2, Action, 120 feet, instantaneous, any trap in range and line of sight, its presence and general nature but not its location; Detect Magic 25933: level 1, Action or Ritual, Self, Concentration up to 10 minutes, 30 feet, a Magic action shows the aura and the school of a spell's magic, blocked by 1 foot of stone, dirt or wood, 1 inch of metal or a thin sheet of lead; Knock 28415: level 2, Action, 60 feet, V, one lock opened, Arcane Lock suppressed 10 minutes).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Find Traps | manual | assist | tells the player what the engine found; adds Alarm, Glyph of Warding and any trap the map does not hold as an object |
| Detect Magic | manual | assist | tells the player; adds magic the engine does not track (stat blocks, areas), magic that arrives later, and judges the thickness of a wall; the Magic action's aura and school |
| Knock | manual | manual | everything: a spell cannot be aimed at a map object (W54) |

**Added.** One step, `{ sense: 'traps' | 'magic', feet }` (`schema.js` `STEPS`, its lint and its closed key lists, with a `step.feet` homebrew range of 5 to 240; `reader.js`; `effects.js`; `sense` in `engine/world.js`, lent through `KIT`). It changes no state. It works out what the caster would sense and sends it to the DM as a `manual` event with `partial: true`, which `view.js` never sends a player. Traps: a map object with a trigger that has effects and fires from the object's present state, in line of sight (`clear`) and within `feet`, described by the kinds of danger its effects hold (damage types, a fall, a condition, or "a danger of another kind" for a manual step). Each trap is one line, sorted by its words: no place, no distance and no map order. Magic: magic items on a creature's sheet or in a pile, and spells running on a creature (named with their school), within `feet` and not behind total cover, with the distance in feet.

**Found.** `view.js` has `note` in `AS_IS`, so a `note` goes to every player: a caster-only line cannot be a note. There is no event only the caster's player may be sent, and adding one means a new case in `view.js` and a class for who the caster's side is. The DM-only `manual` event is what the engine already has, so the spell hands the finding to the DM, who tells the player ("The DM tells the player" was already the SRD-honest wording of the old entries).

**What players are sent.** Nothing new. The cast is sent as any cast is, with the spell's own `manual` text (which names no trap and no item). The twin tests send the same cast with a hidden trap in range, with one behind a wall and with none, and with a hidden creature carrying a magic item within 30 feet and with none, and every byte a player receives is the same.

**Decisions.** Knock stays `manual`: no spell target names an object, and aiming an effect at one needs a new target kind, a choice in `cast` of which object, and a state change for a lock that the objects' own `use` list has no name for (an unlock needs a key); it is a spec of its own (W54). Find Traps counts a trap only while it can still hurt (a sprung or wedged one is not sensed; a pit already open is). A trap behind total cover or farther than 120 feet is not sensed. A pressure plate is a trigger and not a danger of its own, so it is left to the DM. Detect Magic looks once at the cast; the engine does not watch the 10 minutes for magic that arrives, and the thickness of a wall is the DM's (the engine stops at total cover). Both spells keep a `manual` step that says what the engine leaves, and it is the spell's, so everyone sees it.

#### Build notes: wave 4 part 3 (amendment, #786)

Tests in `packages/rules/test/wave4p3-spells.test.js` and one twin scenario in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (True Seeing 31829: level 6, Action, touch, 1 hour, a willing creature has Truesight 120 feet; Heroes' Feast 27962: level 6, 10 minutes, Self, Instantaneous, a feast for up to twelve that takes 1 hour to eat, then for 24 hours Resistance to Poison damage, Immunity to Frightened and Poisoned, Hit Point maximum up 2d10 and as many Hit Points; Greater Restoration 27660: level 5, Action, touch, Instantaneous, one of: 1 Exhaustion level, Charmed or Petrified, a curse including Attunement to a cursed item, a reduction to an ability score, a reduction to the Hit Point maximum).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| True Seeing | manual | assist | the rest of Truesight: the Ethereal Plane, a shapechanger's true form, seeing through magical transformations and illusions; that the target is willing |
| Heroes' Feast | manual | assist | applies the same to up to eleven other creatures (each rolls 2d10), lets the hour of eating pass before the benefits "set in" (the engine starts the 24 hours at the cast), ends them on anyone who did not finish |
| Greater Restoration | manual | manual | everything (W56) |

**Added.** (1) A modifier hook `senses`: a modifier step `{ on: 'senses', op: 'set', value: <5 to 240 feet>, scope: { sense } }` (`schema.js` `HOOKS`, `scope.sense`, its lint, a range of -120 to 120 like a speed's; `reader.js`), read by `sensesOf` in `modifiers.js`: a creature's own senses, and for each sense the longer of that and any lasting effect's. `sight.js` (`sees`) and `vision.js` (`seesPlace`, Blindsight past a curtain, and the cache signature) read senses through it, so Truesight lent for an hour acts as the creature's own Truesight does. (2) In `engine/rolls.js` `modifier`, an `hp.max` `add` whose value is dice is rolled once for the creature and the number is what the part keeps (so ending the effect takes back what was given).

**Found.** `sees` already reads `viewer.senses`, so the only change to sight is where senses come from. The party shares what one member sees, as with any Truesight, so a player's table is sent an Invisible creature in range once any party member has the spell; a twin test pins that before the spell the bytes equal a bare cell's, and that after it the creature is described to the player exactly as it is when See Invisibility gives the sight.

**What players are sent.** Nothing new: the cast and a lasting effect as for any spell, `maxHp` for Heroes' Feast, and, for True Seeing, what the existing sight rules give a Truesight creature (an Invisible creature in range, and sight in darkness).

**Decisions.** Heroes' Feast: Range is Self, so the engine can aim it at the caster only (a spell's reach for creatures is its range; Self is 0); the other eleven are the DM's, in the spell's `manual` step. Its `duration` is "24 hours" though the SRD says Instantaneous, because the benefits are what lasts and a lasting effect is the only thing that holds a modifier. The hour of eating is the DM's: the engine has no way to start an effect later. Greater Restoration stays `manual`: a cast `choice` offers one value of one list, and `chooseIn` (`engine/casting.js`, not in this job's files) fills in a step for a `condition` or `curse` only. Charmed and Petrified could be ended by the `cure` step as Lesser Restoration does, but a choice limited to them would stop the caster using the spell on Exhaustion, a curse, an ability score or the Hit Point maximum, which the engine cannot end (an Exhaustion level is lowered only by rests; Bestow Curse's lasting effect has no step that ends it; the engine keeps no reduction to an ability score or Hit Point maximum other than lasting modifiers).

#### Build notes: wave 4 part 4 (amendment, #786)

Tests in `packages/rules/test/wave4p4-spells.test.js` and one twin scenario in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Teleport 31433: level 7, Action, 10 feet, V, Instantaneous, the caster and up to eight willing creatures it can see within range, or one Large or smaller object, to a known destination on the same plane; the Teleportation Outcome table 31451: Very familiar 01-05 Mishap, 06-13 Similar Area, 14-24 Off Target, 25-00 On Target; Seen casually 01-33, 34-43, 44-53, 54-00; Viewed once or described 01-43, 44-53, 54-73, 74-00; False destination 01-50 Mishap, 51-00 Similar Area; a permanent circle and a linked object 01-00 On Target; a Mishap is 3d10 Force damage to each traveller and a reroll; Off Target is 2d12 miles away in a direction rolled on 1d8, 1 east through 8 northeast; Water Breathing 32172: level 3, Action or Ritual, 30 feet, 24 hours, up to ten willing creatures breathe underwater and keep their normal breathing; Water Walk 32185: level 3, Action or Ritual, 30 feet, 1 hour, up to ten willing creatures move across any liquid surface as if it were harmless solid ground, a Bonus Action to pass into the liquid and back).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Teleport | manual | assist | the other travellers (up to eight creatures, or an object): the engine moves the caster alone, and applies the Mishap damage to the caster alone; a Similar Area or Off Target arrival (the engine rolls the miles and the direction and tells the DM); any destination not on this map, and the familiarity itself (the caster says it) |
| Water Walk | manual | assist | liquids that are not a water tile of the map (acid, mud, snow, quicksand, lava and the heat of lava); the Bonus Action to pass into the liquid and back; a creature left standing on water when the spell ends |
| Water Breathing | manual | manual | everything (W57): the engine keeps no breath and no drowning |

**Added.** (1) A modifier hook `surface`: a modifier step `{ on: 'surface', op: 'immune', scope: { surface: 'water' } }` (`schema.js` `HOOKS`, its lint, `scope.surface`; `reader.js`), read by `walksOn` in `modifiers.js`. In `engine/world.js` `moveOptions` a creature that walks on water treats a water tile as ground of normal cost, to cross and to stop on (a Monk's Acrobatic Movement, which may cross but not stop, is unchanged). (2) A choice `familiarity` (`schema.js` `CHOICES`, the list `FAMILIARITY`: permanent circle, linked object, very familiar, seen casually, viewed once or described, false destination) and a field on the teleport step, `familiarity: 'chosen'` (`schema.js`, `reader.js`, `engine/casting.js` `chooseIn`). `effects.js` holds the SRD's table as `TELEPORT_TABLE` (the highest d100 roll that is a Mishap, a Similar Area and an Off Target outcome, for each familiarity). A teleport step with it rolls 1d100 for the caster: a Mishap puts a 3d10 Force damage step on the stack for the caster and rolls again (so many Mishaps, each its own damage); On Target moves the caster to the space the cast named, by the same teleport as Misty Step (`kit.teleport`); Similar Area and Off Target move nobody. With no space named, nothing is moved on any result. The roll and its outcome are one DM-only note (`manual` with `partial: true`).

**Found.** The map has no water the engine lets a creature stand in: a water tile costs `Infinity`, and `moveOptions` has one exception, the Acrobatic Movement crossing. Water Walk reuses that exception and lets the walker stop, so the engine needs no swimming for it. The teleport step moves its target to a space on the same map within `step.teleport` feet (at most 1000, which is what the schema allows); the engine has no second map to send a creature to in a spell (`enter`, `leave` and `goTo` are the DM's and a party's travel). Teleport therefore reaches a place on the map in play, and any other place is the DM's.

**What players are sent.** The cast and its own `manual` text as for any spell; on On Target the caster's `moved` event as for Misty Step; Mishap damage as any damage. The outcome note (the table row, the roll's result, the miles and the direction) is `partial` and never sent. On Mishap the caster's player is sent the damage (3d10 Force, once for each Mishap) and nothing else; on Similar Area and Off Target the caster stays where it is and the player is sent no event but the cast, so the DM's placing of the group is what the player then sees. A creature the party does not know of standing on the destination: as for every teleport (the amended teleport rule above, Misty Step included), the caster arrives as intended and shares the space; the DM alone is told and decides where each ends up. A player is sent exactly what a bare cell gives (twin tests for Teleport and Misty Step with the hidden creature on the landing; forcing the old nearest-free-space landing makes both fail). The twin tests cast Teleport with a hidden creature near the destination and with none, for a permanent circle (On Target) and a false destination (Similar Area), and every byte a player receives is the same in both worlds and holds no word of the outcome.

**Decisions.** Teleport is `assist` and not `auto`: the engine moves and hurts the caster only. The other travellers are "up to eight willing creatures that you can see within range": the spell is aimed at its caster (the teleport step is for a spell aimed at its caster, `schema.js`) because moving several creatures to spaces around the destination, each by its own occupied-space rule, is a design of its own; the spell's `manual` step names them and says each takes the same Mishap damage. The caster names the familiarity because the engine has no memory of what the caster has seen (W57); the table is the SRD's. Water Walk lets the walker stop on water for the hour; when the effect ends the creature is in the water and the engine has nowhere to put it (the board's item "swimming" waits on the owner), so the DM places it (W57). Water Breathing stays `manual`: nothing in the engine keeps breath, holds a creature's breath underwater or drowns it, so a lasting effect that carried no modifier would be a label that does nothing. `checked: true` on all three after comparing every field with the text above.

#### Build notes: wave 4 part 5 (amendment, #786)

Tests in `packages/rules/test/wave4p5-spells.test.js` and one twin scenario in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Feather Fall 26756: level 1, Reaction, which you take when you or a creature you can see within 60 feet of you falls, 60 feet, V and M, 1 minute, up to five falling creatures within range, rate of descent slows to 60 feet per round until the spell ends, a creature that lands before it ends takes no damage from the fall and can land on its feet, and the spell ends for it).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Feather Fall | manual | assist | a fall of more than 60 feet: the engine lands the creature at once (a fall is instant in it), so the DM plays out the rounds of the descent; "can land on its feet" is the engine's own result (no damage, not Prone) |

**Added.** A reaction trigger `fall` (`schema.js` `REACTION_TRIGGERS`; `reader.js` `REACTION_WORDS`). A reaction spell with it may be aimed at up to five creatures (the lint's count limit is 5 for `fall`, 1 for `cast` and `damaged`). The engine's `fall()` (`engine/resolve.js`; every fall passes through it: pits, deep pits, the gravity pass, a mount's) calls `featherFall` just before it rolls the damage, for a fall of 10 feet or more by a creature that is not dead. `fall()` takes the place the fall began (`from`) so that range and sight are worked out from there, and not from the floor below that a deep pit has already put the creature on. `castReaction` no longer adds the spell's own tier note when its steps already handed the DM a `manual` note of that spell's name.

**How it is set.** By standing instruction, like Shield, Counterspell and Hellish Rebuke (Decision 4, stage A): the reaction `feather-fall` on the caster, `never` (the default, because it spends a slot), `always`, or `ask` (a player is asked which slot; for the DM's creature the DM is told with a `manual` event and nothing waits). A caster qualifies if it is the faller or not hostile to it, has a Reaction (`canReact`), a slot (`slotsFor`: Silence, one slot a turn, Verbal), and the faller is within 60 feet and seen (`seesFor`: the sight code, and never a creature the party does not know of). The first caster in the order of the creatures that qualifies casts it.

**What the engine does.** The Reaction and the lowest slot (or the chosen one) are spent; the spell's lasting effect is made and ended at once on the landing (`effectEnd`, why `landed`); the creature falls to where the fall would have put it, with no damage and not Prone (`fell` with `slowed: true`). One cast covers the other creatures that fall in the same action (a Fly that ends on two creatures, a pit under a group) until five are covered: the caster's `cast` event lists them in `targets`, and each is range- and sight-checked on its own. The spell's note tells the DM that a fall of more than 60 feet would take rounds.

**What players are sent.** The `reaction`, `cast` and `fell` events as for any reaction and fall; `fell` is sent to players as it was (`AS_IS`), and the cast's `targets` are filtered of creatures the party does not know of. A creature the party does not know of is never seen by a party caster (`seesFor`), so it sets nothing off, and a hostile creature is never covered. A caster the party knows of (a foe in plain view, say) also never reacts for a faller the party does not know of, whoever its side: its `reaction` and `cast` would tell the players of it. Nor does a caster the party does not know of react for a faller it does know of: the fall doing no harm would tell the players something is there (lead, after the second review). So a caster reacts for another creature only when the party knows of both or of neither; a hidden caster may react for a hidden faller, and its events are sent to nobody. The twin scenarios (a floor taken away under a creature) are a visible foe caster with a hidden ally that falls, a hidden caster with a visible ally that falls, and a hidden caster with a hidden ally, each against a world without the hidden creature; dropping either half of the rule makes one of the first two fail.

**Decisions.** Assist, not auto: the descent over 60 feet per round is not modelled. A creature that falls "far enough to be hurt" (10 feet) is the trigger, because nothing less is a fall the engine rolls. Only allies and the caster can be covered (the engine does not cast it on a foe's fall; the SRD allows any creature the caster can see). `checked: true` after comparing every field with the text above.

**Range and sight.** `fall()` takes `from`, the place the fall began, and the pit branch, the surface branch and `drop()` pass it. The gravity pass in `engine.js` (a Fly Speed ending, a floor removed) calls `fall()` after moving the creature and does not (W58).

#### Build notes: wave 4 part 6 (amendment, #786)

Tests in `packages/rules/test/wave4p6-spells.test.js` and one twin scenario in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Knock 28415: level 2 Transmutation, Bard, Sorcerer, Wizard, Action, 60 feet, V, instantaneous; an object the caster can see within range, such as a door, box, chest, manacles or padlock, "that contains a mundane or magical means that prevents access"; a target held shut by a mundane lock or that is stuck or barred becomes unlocked, unstuck or unbarred, and with several locks only one is unlocked; held by Arcane Lock, that spell is suppressed for 10 minutes; a loud knock audible up to 300 feet comes from the target).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Knock | manual | assist | the loud knock (who hears it); Arcane Lock (a spell the engine does not model) suppressed for 10 minutes; a stuck or barred object (the object definitions have no such state); which lock opens when an object has several (an object has one lock) |

**Amendment: a spell target of a map object.** A spell's `target` may now be `{ object: {} }` (`schema.js` `lintTarget`, its closed key lists; a spell only, never a monster's action or a feature's). Its profile aim is `object` (`effects.js` `spellProfile`). `cast` takes the object's id in `object` (a string), and `aimObject` (`engine/world.js`) checks it before anything is spent, in this order: (1) `objectOf` with the sender's role: an id that names no object and one the party does not know of (an undiscovered secret door, an object in a place not yet shown or, under the `los` and `light` rules, out of the party's view and memory) are both refused with `No such object.`, so a refusal never tells a player a thing is there; the DM names any object; (2) the caster is not Blinded; (3) some hex of the object is within the spell's range (60 feet) of the caster, in feet, with the object's own words in the error; (4) the caster has a clear line to it (`clear`, the test `findable` uses; a door's own closed line does not hide the door from its near side); (5) the object can be locked at all: its definition has a use named `unlock`, so a lever or a torch is refused. The object's id goes on the `cast` event (`object`) and into the steps' `src.object`, where the existing `set` step already reads it for traps. The spell's steps run with the caster as the creature they are aimed through, as a spell aimed at its caster does, so no creature is revealed or touched.

**Amendment: `from` on the `set` step.** `{ set: 'closed', of: 'self', from: 'locked' }`: the object is set only if it is in the state `from` (`schema.js`, key lists; `reader.js`; `engine/world.js` `objectStep`, which answers `'idle'` for an object in another state, and `effects.js`, which then tells the table `nothing is held shut that it can open`). An open door is not closed by Knock. The `set` step's own state must still be one the object has; every locked object of `objects.js` (the wooden and iron doors, the chest) goes from `locked` to `closed`, which is what its `unlock` use does without a key.

**What the engine does.** A locked object in range and sight goes to `closed`, with the objects linked to it (`links`) set as `setObject` always does; the slot and the action are spent; the `object` event is sent to the players as any object event is. An object that is not locked is left as it is and the cast is still paid for (SRD "Invalid Targets": nothing happens, the slot is spent). The key, the pick and force DCs are not touched: Knock is none of those.

**What players are sent.** The `cast` event as for any cast (the player view's `cast` fields leave out `object`, so the id is not sent in it), the `object` event as for any object the party knows of, and the note when nothing was held shut. The spell's own `manual` step (the knock, Arcane Lock, stuck and barred, several locks) is the spell's, so everyone sees it; it names nothing hidden. The twin test casts at an undiscovered secret door in one world and at nothing in the other (a secret door stands in a wall, so the other world has the wall): the refusal and everything a player is sent are the same, and a second cast at a known locked door in the same script is unlocked in both.

**Decisions.** Assist, not auto: the engine has no sound (the knock and who hears it are the DM's), no Arcane Lock (the spell is `manual`; Knock's own text hands the suppression to the DM), no stuck or barred state, and one lock per object. Sight is geometry and Blindness; the engine does not judge darkness or an Invisible or hidden object here (W59). `checked: true` after comparing every field with the text above.

#### Build notes: wave 4 part 7 (amendment, #786)

Tests in `packages/rules/test/wave4p7-spells.test.js`. No twin scenario: the spell adds no state a player might not see (a cure and a lasting effect that ends on a creature the party can touch; the same events as Lesser Restoration and a Bestow Curse that ends). Numbers compared with `reference/srd52/srd52-flow.txt` (Greater Restoration 27660 and the list at 27595: level 5 Abjuration, Bard, Cleric, Druid, Paladin, Ranger, Action, touch, V S M diamond dust worth 100+ GP which the spell consumes, Instantaneous; one of 1 Exhaustion level, the Charmed or Petrified condition, a curse including the target's Attunement to a cursed magic item, any reduction to one of the target's ability scores, any reduction to the target's Hit Point maximum).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Greater Restoration | manual | assist | any curse other than a Bestow Curse effect, and the Attunement to a cursed item; a reduction to an ability score and a reduction to the Hit Point maximum (the engine keeps neither); the diamond dust (the spell is `costly`, and no spell's Material cost is taken from a purse) |

**Amendment: the `affliction` choice.** `CHOICES.affliction` (`schema.js` `AFFLICTIONS`): `exhaustion`, `charmed`, `petrified`, `curse`, `ability-score`, `hit-point-maximum`. The caster names one in `choice` when casting, checked before anything is spent (`engine/casting.js`; a refused cast changes nothing). `ifChoice` is now for a spell whose choice is of a curse or an affliction (`lintChoice`, `lintSteps`, `reader.js` `choiceOf`), and `chooseIn` removes the steps of the other values and strips the key for either (it did so for a curse alone). The reader says which affliction it ends. The client's cast menu already lists a choice from `CHOICES`, so it needs no change.

**Amendment: two words for the `cure` step** (`schema.js` `CURE_WORDS`; `engine/rolls.js` `cure`). `exhaustionLevel` lowers the target's Exhaustion by one level, and ends the condition at level 1, as a Long Rest does (a creature with none is passed over). `curse` ends one lasting effect on the target whose spell has a choice of a curse (Bestow Curse with a part on the target, not ended; the oldest when two casters cursed it: the SRD says "a curse"), whole, with everything it put on anyone, as `endEffect` does; `endEffect` is the way a lasting effect ends elsewhere, so the caster's Concentration on it goes with it. Other `cure` steps are as before: a condition, or `chosen`; `exhaustion` as a condition is still refused by the linter, and `cure` called with it (a creature made immune to it) still ends it whole.

**Decisions.** Assist, not auto: Exhaustion, Charmed, Petrified and a Bestow Curse effect are the engine's; a reduction to an ability score or the Hit Point maximum is not kept anywhere (only lasting modifiers are), and a curse the engine does not keep, or an Attunement to a cursed item, is the DM's, so those options are `manual` steps chosen by the same choice, and the curse option adds one `manual` step for what the engine cannot see. A step with no ending to run is never approximated. A lasting reduction made by a modifier (a hit point maximum or ability score that a spell's `modifier` lowers) is not ended by this spell: the DM ends that effect with `endEffect`. `checked: true` after comparing every field with the text above.

#### Build notes: wave 4 part 8 (amendment, #786)

Tests in `packages/rules/test/wave4p8-spells.test.js`, and three twin scenarios at the end of `packages/server/test/twin-worlds.test.js` ("leap: ..."). Numbers compared with `reference/srd52/srd52-flow.txt` (Jump 28399: level 1 Transmutation, Druid Ranger Sorcerer Wizard, Bonus Action, Touch, V S M a grasshopper's hind leg, 1 minute, no Concentration, "once on each of its turns until the spell ends, that creature can jump up to 30 feet by spending 10 feet of movement", one more creature per slot level above 1; Long Jump 33774: up to Strength in feet with at least 10 feet of movement immediately before, half standing, each foot costs a foot, DC 10 Dexterity (Acrobatics) or Prone on landing in Difficult Terrain, the low-obstacle Athletics check at the GM's option).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Jump | manual | auto | the low obstacle check; a leap between levels, a High Jump |

**The action `leap`** (`engine/movement.js` `leapOn`): `{ type: 'leap', id/actor, to: { q, r }, spell?: true }`. Named `leap` because `jump` is the travel action between pins (`engine/travel.js`, `known.js`). One leap is a one-step walk to the landing hex, so `walk`'s own pieces do the rest and are not copied: Opportunity Attacks for leaving a reach (Disengage prevents them; Flyby), the budget spend, noticing, a fight starting, what is on the landing hex (`trip`: traps, pits and their falls; `stepped` and `entered`: zones), the party following. The hexes between are only passed over: nothing on them fires, creatures on them do not block, nothing hidden on them is found. The history label is `{who} leaped`.

**Distance.** Strength in feet with a running start, half that standing, both rounded down to whole 5 feet (Strength 15: 15 ft running, 7 standing so 5 ft; 14: 10 ft). In a fight a running start is 10 feet of the turn's movement used since its last leap (`flags['leapm:<id>']` holds the movement used after the last leap; the used feet are Speed times Dashes less what is left); outside a fight it is always, and no movement or flag is spent or kept. Each foot costs a foot of movement in a fight; a leap the movement left cannot pay for is refused in the words `move` uses (`Too far. X has N ft of movement left.`) before anything changes. A leap beyond what it could make says how far it can (`Too far: X can leap 5 ft from a standing start. With a running start ... 15 ft.`), which depends on nothing hidden.

**The Jump spell** lends the hook `leap` (`{ on: 'leap', op: 'set', value: 30 }`, a modifier step; schema lint: `set`, a multiple of 5 from 5 to 40, no other key; `modifiers.js` `leapOf` reads the longest). While it lasts, once on each of the creature's turns (`flags['leaps:<id>']`, cleared with the turn's flags) a leap may go up to that far for 10 feet of movement, running start or not. The creature chooses with `spell: true` (the spell's leap: refused if there is none, or it is used this turn); without it the engine takes the **cheaper legal way** (the ordinary leap where its feet cost 10 or less, otherwise the spell's), and a tie goes to the ordinary leap so that the once-a-turn use is kept for a leap only it can make. Outside a fight the limit is the longer of the two and nothing is counted. The Ring of Jumping's activation (`{ spell: "jump", self: true }`) casts the same entry on its wearer and so lends the same hook (`item-use.test.js` now expects no manual step); its own `tier` and `text` in `magic-items.js` still say "the DM applies it" (DEBT W61).

**The line and the landing.** A wall or a shut door across the straight line between the two hex centres refuses the leap with `A wall or a shut door is in the way.`; a secret door is a wall to everyone (`barriers`), so the same words are said whether or not the party knows of the door. The landing is on the same level and within a step of the creature's height (`A leap stays on one level`); no floor there is `There's nothing there to stand on.` as for a move. A creature the party knows of on the landing hex refuses the leap (`That hex is occupied.`) before anything is spent. One it does not know of (the DM's hidden creature outside a fight, a creature hiding, or one unseen under the los rules) is judged as `move` judges it: the leap is legal and costs as if it were not there, then stops in the last free hex of the line before it (cost and Opportunity Attacks of that shorter leap) and finds it; with no free hex short of it the creature does not leap and finds it. Landing in Difficult Terrain (a tile of cost 2, or ground a spell made difficult; not for a creature with Freedom of Movement) rolls DC 10 Dexterity (Acrobatics) with a `check` event, and a failure gives Prone. A mounted or ridden creature, a Prone one, one that holds another, a flyer and one with no Strength score are refused.

**Decisions.** `leap` is not in `UNLOCKED` (shared.js): a command-locked creature only Dodges and moves to avoid harm, and a leap is a deliberate act beyond that. No new event kind: the walk's `moved` event and a `note` (the DM's creature's, a `manual`) say what happened. No state shape change (flags are the turn's own; state version stays 31). The hook is not in the sample pack: `dryrun.test.js` checks step kinds and the pinned hashes of `homebrew-subclass.test.js` are unchanged. Existing tests changed: `wave4p1-spells.test.js` (Jump's tier is `auto`) and `item-use.test.js` (Ring of Jumping: no manual step now, a Jump effect instead).

**Twin tests.** A hidden creature, a hidden spiked pit and an undiscovered pit-trap on hexes a leap passes over: players are sent the same bytes as with a bare cell. Each was checked by opening the leak on purpose (a leap refused when any creature or object stood on the line): all three twins failed on the first leap (`update` against `error`); with the leak taken out again they pass.

#### Build notes: wave 4 part 9 (amendment, #786)

Tests in `packages/rules/test/wave4p9-spells.test.js` and one twin scenario in `packages/server/test/twin-worlds.test.js` ("stone shape: ..."). Numbers compared with `reference/srd52/srd52-flow.txt` (Stone Shape: level 4 Transmutation, Cleric, Druid, Wizard, Action, touch, V S M, instantaneous; a stone object of Medium size or smaller or a section of stone no more than 5 feet in any dimension, formed into any shape, e.g. a weapon, statue, coffer, a small passage through a 5-foot-thick wall, or a door shaped shut; up to two hinges and a latch, nothing finer).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Stone Shape | manual | assist | any shape but a passage; whether the wall is stone (the engine keeps no wall material) |

**Amendment: a spell target of a wall.** `target: { wall: {} }` (`schema.js` `lintTarget`; a spell only, with a `cut` step), profile aim `wall` (`effects.js`). I chose a **point in map feet**, not a hex edge: walls are free line segments (`walls.js`), so `cast` takes `wall: { level, x, y }`. `aimWall` (`engine/world.js`) checks before anything is spent, in this order: (1) a point within 1 foot of a wall segment on that level (the map's walls, and an undiscovered secret door, which every player is sent as a plain wall and so is a wall here too); a player must also have a sent tile within the hex corner reach of the point (the test `view.js` `clipWall` applies, so exactly the wall pieces a player is sent); no wall at all and an unknown wall both give `No such wall.`; the DM names any; (2) the caster is not Blinded; (3) touch: the point is within the spell's range (5 feet) of the caster's space, on the caster's level; (4) the segment's kind is `wall` (a window, rail or curtain is refused in its own words). A malformed pick (`Pick a point on a wall`) depends on nothing hidden. The point goes on the `cast` event (`wall`, which the player view leaves out) and `src.wall`.

**Amendment: the `cut` step** (`{ cut: 5 }`, 5 or 10; `HOMEBREW_RANGES` `step.cut`). `cutWall` takes a window of that many feet along the aimed segment, centred on the point and moved to lie inside the segment (a cut near an end is still a whole 5 feet; a segment of 5 feet or less goes whole). Other `wall`-kind segments and undiscovered doors on the same line that overlap the window are cut with it; what is left of one is a wall of its own (the first piece keeps the id). The change is made by `editMap` (`engine/world.js`), the body of the DM's `mapEdit` moved out of `dm.js` so both call one path: a copy, `lintMap`, the nowhere-to-stand check, `lookAround`; the `mapEdit` event is sent as for a DM edit. `cutWall` is in the `KIT` literal of `resolve.js` (one line, allowed by the lead). Vision updates by the ordinary rules.

**Amendment: `CHOICES.shape`** (`passage`, `other`; `ifChoice` now also for a shape choice; the reader has `SHAPE_WORDS`). `other` runs only a `manual` step for everyone and names no wall: the cast names none and none is aimed.

**Hidden things.** An undiscovered secret door in the cut stretch is cut away with the wall (its uncut part becomes plain wall); the DM alone is told (a `partial` manual note, with the note that the engine does not know the wall's material and the DM undoes the cut if it is not stone). Players are sent the same as for a plain wall: the twin test casts at a secret door in one world and a wall of the same shape in the other, with a refusal first. A hidden creature beyond is seen through the gap only by the ordinary vision rules.

**Dry run and the sample pack.** `dryrun.js` gives a `wall` spell a long wall beside the caster (through `mapEdit`) and the first shape. The sample pack gained Stone Door (a `cut` step), so the pack has 20 spells and `homebrew-subclass.test.js` was re-measured (player hash `dadf6727e9` to `9665481789`, whole-pack `e714081f2b` to `01489c0191`).

**Existing tests changed:** `dryrun.test.js` (spell cap 19 to 20), `hb-cli.test.js` (20 spells), `homebrew-subclass.test.js` (hashes), `reader.test.js` (a `wall-gap` golden fixture and `reader-golden.txt`), `reader-kinds.test.js` (`cut` is spell-only), `apply-terrain.test.js` (the map-edit path is in `engine/world.js`).


#### Build notes: wave 4 part 10 (amendment, #786)

Tests in `packages/rules/test/wave4p10-spells.test.js` and the "meld into stone" scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Meld into Stone: level 3 Transmutation, Cleric, Druid, Ranger, Action or Ritual, touch, V S, 8 hours; no sight outside and Disadvantage on Wisdom (Perception) checks to hear; spells on itself; leaves with 5 feet of movement, which ends the spell; partial destruction or a change of shape expels it with 6d6 Force damage, complete destruction or transmutation with 50; expelled into the nearest unoccupied space, Prone).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Meld into Stone | manual | assist | whether the wall is stone and large enough; Truesight and other senses; the "to hear" limit of the Perception Disadvantage; any damage or destruction of the stone other than a Stone Shape cut (6d6 / 50 Force) |

**The aim** is Stone Shape's: `target: { wall: {} }`, `aimWall` with the same refusals and words (casting.js lets a spell with a `cut` or a `meld` step aim at a wall). **The `meld` step** (`{ meld: true }`; schema, reader, `effects.js`; spell only, target a wall) calls `meldInto` (resolve.js, `KIT`): the caster gets `melded = { fx, level, x, y, at }` (the effect that holds it, the aimed point, the space it entered from; its `pos` stays at `at`), loses its `hiding`, stops following, and the effect gets a part `{ target, meld: true }`. The spell's data also holds a `modifier` step, Disadvantage on `check` with `scope.skill: perception`, and a `manual` note. The effect is an ordinary 8-hour one (no Concentration). `melded` is a new creature field, classified `sent` in `view-fields.js` (a creature of the party is known to its party; a foe's record is never sent). No state version bump (the field is optional).

**Occupancy and being found.** `living(s)` (engine/shared.js) leaves a melded creature out, so every place that asks "who is there" (occupancy by `overlapAt`, placing, area and creature targets, Search, the AI's lists, cover, `lookAround`) does not see it; what must still reach it goes by `s.entities` (its turn, its effects, ending the spell). Also: `sees` (sight.js) says no in both directions; vision.js leaves it out of the party's eyes and of `partyView`, and `unknown` is true for a foe; `classify` (view.js) says `hidden`; `holds` (zones.js) puts it in no zone; `creatures()` names it with the words for an id that is no creature; `ai.js` never picks it and a melded creature's turn only passes; a creature merged with stone reacts to nothing (attacks.js). A fight's start leaves a melded foe out of the order (`startEncounter`), as it would a creature it does not know of: it would otherwise take dice the other table never rolled; a melded creature of the party takes its place.

**One refusal.** `control` (shared.js) refuses every action but `cast`, `unmeld`, `endTurn`, `check`, `reactions`, `react` and `companion` from a melded creature with one message. `castSpell` refuses any spell not aimed at itself (`self`, or a `creature` spell whose every target is the caster) with another, before anything is spent; a mounted caster, or one with a rider, cannot cast Meld.

**Leaving: a new action `unmeld`** (casting.js; history label `left the stone`), not `endEffect`: `endEffect` is the DM's and Concentration's way and has no movement to pay, so a player's `endEffect` on a Meld effect is refused (`use unmeld`), the DM's works and costs nothing. `unmeld` costs 5 feet of movement on the creature's turn in a fight (refused out of turn, or with less left, nothing changed) and nothing outside one. Every way the effect ends (leaving, time, Dispel Magic, the DM, the expel) runs `ON.meldEnd` (durations.js `endPart`, set by resolve.js): the creature comes out through `teleport`, so at `at` or the nearest unoccupied space by the rules of any arrival (a creature standing there that the creature's side does not know of is shared with, and told to the DM), not Prone, no damage. One a foe that the party does not know of comes out does not join the fight's order (that would reveal it); the DM is told.

**Expelled.** `cutWall` now returns the stretch it took out; `effects.js` passes it to `expelMelded` (resolve.js, `KIT`): a creature merged at a point within 2.5 feet of that stretch is thrown out: the effect ends, it comes out as above, and it is made Prone and takes 6d6 Force damage (Prone first, so one the damage drops is Prone too). Any other damage or destruction of the stone is the DM's, said in the spell's manual note.

**Twins.** (a) A foe the DM hid, merged beside the party, against no creature: the party walks onto its space, Searches, casts an area spell over it, and it leaves by the DM's `endEffect`: the same bytes in both worlds for both players. (b) The same with a foe the DM never hid (it is the merging alone that keeps it from them), and under the `los` and `light` sight rules. (c) A party member merged against one that stepped out of view is compared (rules test) only for what the other player is sent of creatures outside the party and the party's sight; the wizard's own record differs on purpose. Leaks forced open and confirmed to fail: `living` keeping the merged creature (twin fails), `classify` (twin fails), a melded foe taken into a fight's order (twin fails), the exit joining the fight (twin fails); in the rules test: eyes, `partyView`, `sees`, `creatures()`, `control`, zones and the AI. `unknown`'s melded clause is defence in depth: removing it alone fails nothing, because `classify` and `partyView` already say it.

**Dry run and the sample pack.** The sample pack gained Stone Merge (a `meld` step), so it has 21 spells and `homebrew-subclass.test.js` was re-measured (player hash `9665481789` to `2813f27dcf`, whole-pack `01489c0191` to `66e4281a17`). `dryrun.js` needed no change (it already gives a wall spell a wall and a point).

**Existing tests changed:** `dryrun.test.js` (spell cap 20 to 21), `hb-cli.test.js` (21 spells), `homebrew-subclass.test.js` (hashes), `reader.test.js` (a `stone-hide` golden fixture and `reader-golden.txt`), `reader-kinds.test.js` (`meld` is spell-only), `apply-terrain.test.js` (a script that merges and then `unmeld`s; the `gridOf` import), `wave4p9-spells.test.js` (the lint message now reads "has a `cut` step (or a `meld` step)"; the test itself is unchanged).

**Files outside the issue's list, edited with a reason.** `engine/shared.js` (`living` and `control`: the one place each of the above is decided), `zones.js` (`holds`), `history.js` (the label), `engine/attacks.js` (one line). Not edited: `engine.js`, `tables.js`, the client.

#### Build notes: wave 5 part 1 (amendment, #786)

Tests in `packages/rules/test/wave5p1-spells.test.js` and two twin scenarios in `packages/server/test/twin-worlds.test.js` (Darkvision and Produce Flame). Numbers compared with `reference/srd52/srd52-flow.txt` (Darkvision 25808: level 2 Transmutation, Druid, Ranger, Sorcerer, Wizard, Action, touch, V S M a dried carrot, 8 hours, a willing creature has Darkvision with a range of 150 feet; Remove Curse 30214: level 3 Abjuration, Cleric, Paladin, Warlock, Wizard, Action, touch, all curses on a creature or object end, a cursed item keeps its curse but its owner's Attunement is broken; Produce Flame 29931: Conjuration cantrip, Druid, Bonus Action, Self, V S, 10 minutes, Bright Light 20 feet and Dim Light 20 feet more, ends if cast again, a Magic action to hurl fire at a creature or object within 60 feet, ranged spell attack, 1d8 Fire, +1d8 at levels 5, 11 and 17).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Darkvision | manual | **auto** | nothing (that the creature is willing is the caster's choice) |
| Remove Curse | manual | assist | a curse the engine does not keep (only Bestow Curse is a lasting effect), and a cursed magic item's Attunement (the spell touches an object too) |
| Produce Flame | manual | assist | the hurl at an object; a caster who already carries a light; the damage dice are set at the cast |

**Darkvision.** One `senses` modifier, `{ on: 'senses', op: 'set', value: 150, scope: { sense: 'darkvision' } }`, as True Seeing's. `sensesOf` (modifiers.js) keeps the longer of the creature's own and the lent one, so a creature with Darkvision 200 keeps 200 and one with 60 gets 150. `sight.js` and `vision.js` already read it through `sensesOf`; nothing there changed. The lint cap for a `senses` value was 120 though its comment said 240: it is **240** (`lintModifier`), and `HOMEBREW_RANGES` has its own `senseModifier.value` of 5 to 240 (a speed's modifier stays at 120: `speedModifier` was shared with senses). The twin scenario: a creature in the dark 140 feet away is sent to the caster's player after the cast and to nobody before, and one at 155 feet, and one behind a wall, are sent as a bare cell is.

**Remove Curse.** A `cure` word `curses` (`CURE_WORDS`, `engine/rolls.js` `cure`): every lasting effect of a spell whose choice is of a curse that has a part on the target, each ended whole with `endEffect` (the caster's Concentration on it goes with it), re-read after each so one ending cannot leave another. `curse` (Greater Restoration) still ends the one, the oldest. The spell's `manual` step is kept for the cursed item and curses the engine does not keep. No twin scenario: nothing new that a player might not see (the same events as Greater Restoration's curse).

**Produce Flame.** The mechanism was there: Flame Blade's `arm` step (a lasting effect gives its caster one more action in `e.actions`, taken with `{ type: 'attack', attack: <spell id>, target }`, taken away with the effect). Two small extensions: `arm.range: <feet>` (5 to 120, a multiple of 5; `HOMEBREW_RANGES` `arm.range`) makes the action a ranged spell attack at a creature within that many feet instead of a melee one (`rolls.js` `arm`; schema, reader and the effects summary), and `scaleSteps` grows an `arm`'s damage by `higher.level` as a cantrip's damage (so 2d8 at character level 5, 3d8 at 11, 4d8 at 17, fixed at the cast). The light is the `light` step with `replaces: true`, which also ends the earlier casting ("the spell ends if you cast it again"), and so its hurl. **The hurl does not end the spell**: the issue said it does, but the SRD text has no such rule (the flame is hurled "until the spell ends", each Magic action), so the action stays for the 10 minutes. The Bonus Action is the cast; the hurl is the Action (Extra Attack does not apply to it), on the cast's turn or a later one. The twin scenario: the flame's 40 feet of light show a creature in the dark inside it to the caster's player, and one just past it is sent as a bare cell is.

**Existing tests changed:** none (a `homebrew-values` B1 test for senses was added; `reader.test.js` golden for every SRD spell passes with the new reader line for `arm.range`).

#### Build notes: wave 5 part 2 (amendment, #786)

Tests in `packages/rules/test/wave5p2-spells.test.js` and twin scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Daylight 25820: level 3 Evocation, Cleric, Druid, Paladin, Ranger, Sorcerer, Action, 60 feet, V S, 1 hour, no Concentration, sunlight fills a 60-foot-radius Sphere from a point in range with Bright Light and sheds Dim Light 60 feet more; or cast on an unworn, uncarried object for a 60-foot Emanation, blocked by covering it; overlapping Darkness from a spell of level 3 or lower is dispelled).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Daylight | manual | assist | the version cast on an object, and dispelling Darkness (a spell of level 3 or lower) the light overlaps |
| Enlarge/Reduce | manual | assist | what the target wears and carries (a weapon's own size and damage), items dropped or thrown, an unwilling creature on the caster's side, an object target |

**Daylight.** A new `terrain` key, `light: <feet>` (`terrain: { light: 60 }`, a lasting spell whose area is a sphere; `HOMEBREW_RANGES` `terrain.light` 5 to 120): the sphere is Bright Light, and the key is the Dim Light beyond it. `casting.js` keeps it in `fx.terrain` as for Silence; `sight.js` `lightSources` reads it as a light held at the sphere's origin (radius `area.size` bright, `light` dim), so `lightAt`, `canSee` and the party's view all see it, and it goes with the lasting effect. `vision.js`'s cache signature now counts a lit sphere as it counts fog (a file outside the issue's list: one line, otherwise the party's view would stay stale after the cast). **A DM-hidden caster:** the cast is not sent to the players (view.js drops events whose actor is hidden), so, as for a hidden creature's carried light (W66), the `party: true` build leaves its sphere out; the engine's own judgements keep it. **A hidden creature in the sphere** stays hidden: the area catches nobody (`casting.js`, `lightOnly`: a lit sphere with only a `manual` step skips the "caught in the area" reveal), so the cast sends the players the same bytes as with a bare cell. What the light rule shows: the lit cells, and any creature that is not DM-hidden by the usual sight rules. Forcing the reveal back on fails the twin (an extra `revealed` event).

**Enlarge/Reduce** (SRD 26489: level 2 Transmutation, Bard, Druid, Sorcerer, Wizard, Action, 30 feet, V S M, Concentration up to 1 minute; Enlarge: one size category up, Advantage on Strength checks and saves, +1d4 weapon or Unarmed Strike damage on a hit; Reduce: one down, Disadvantage on them, 1d4 less, not below 1; an unwilling creature makes a Constitution save). Five small additions, each a vocabulary change the issue allowed:
- **Choice `resize`** (`enlarge`, `reduce`; `CHOICES`, `RESIZES`), used with `ifChoice` as Bestow Curse's is.
- **Step `resize: 'larger' | 'smaller'`** (`engine/world.js` `resize`, in the KIT): changes `e.size` one category and puts a part `{ target, size: { was, now } }` on the lasting effect; `durations.js` `endPart` calls `ON.sizeEnd` (`world.js` `sizeEnd`) to put it back if the creature is still the size the effect left. Reduce stops at Tiny, Enlarge at Gargantuan (a note to the table). One change at a time: a creature already changed is left alone and the DM told (the part list is the record). **Fitting ("the largest that fits")**: one category is all it can grow, so no room means no change (a public note) while the spell's other steps still apply. Room is judged on what the caster's side knows: whoever the caster is (a visible foe's growth is sent to the players too), a DM-hidden creature or one the party cannot know of (`unknown`) is not counted, and the DM alone is told (`partial` manual) if one is in the new space. A refusal or a smaller result would tell the players it is there. Going back up when a Reduce ends is not refused either: the DM is told if there is no room. The twin (hidden creatures on all six neighbours) fails when the hidden ones are counted.
- **Tag `target.ally`** (`modifiers.js` `judge`): the target is on the source's side. The unwilling save is `{ save: 'con', when: ['target.enemy'] }`, and the same steps run with `when: ['target.ally']` and no save (a creature on the caster's side is taken to be willing: the caster's choice; an unwilling ally is the DM's). `spellProfile` and the reader no longer count a save guarded by `target.enemy` as harm, so buffing an ally outside a fight starts no fight (Reduce on a foe outside a fight therefore does not start one either).
- **Modifier key `atLeast: 1`** on a `damage.dealt` add of `-NdM` (`rolls.js` `dealt`): after every add, the first part is at least 1 (or what it was, if less); a critical hit doubles the -1d4's dice like any damage dice. Reduce's `-1d4`; `when: ['attack.weaponOrUnarmed']` limits both sides to weapons and Unarmed Strikes.
- Advantage or Disadvantage on Strength checks (`check` with `scope.ability: 'str'`) and Strength saves (`save.str`) are ordinary modifier steps.

**Existing tests changed:** `reader-kinds.test.js` (a creature's action may not hold a `resize` step: added to the exclusions); `reader-when.test.js` (a `MAKE` entry that puts the target on the attacker's side, for the new tag); `reader.test.js` and `reader-golden.txt` (a golden spell for the new step, tag and key; the golden file only gains lines); `homebrew-subclass.test.js` (the two pinned sample-pack hashes: the sample pack's Stone Hide gained a `resize` step, as `dryrun.test.js` requires every step kind be used and the pack is at its 21-spell ceiling); `fixtures/sample-pack.json`. Files outside the issue's list that were touched: `vision.js` (one line, the cache signature) and `rolls.js` (`dealt`, the `atLeast` floor).

#### Build notes: wave 5 part 3 (amendment, #786, #833)

Tests in `packages/rules/test/wave5p3-spells.test.js` and twin scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Conjure Animals 25200: level 3 Conjuration, Druid, Ranger, Action, 60 feet, V S, Concentration up to 10 minutes, a Large pack of spectral intangible animals in an unoccupied space you can see; Advantage on Strength saves within 5 feet of it; when you move on your turn you can move it up to 30 feet to an unoccupied space you can see; Dexterity save when it moves within 10 feet of a creature you can see, or such a creature enters within 10 feet or ends its turn there; 3d10 Slashing on a failure and nothing on a success; once a turn; +1d10 per slot level above 3. Magic Circle 28641: level 3 Abjuration, Cleric, Paladin, Warlock, Wizard, 1 minute, 10 feet, V S M (salt and powdered silver, 100+ GP, consumed), 1 hour, a 10-foot-radius 20-foot-tall Cylinder on a point on the ground; one or more of Celestials, Elementals, Fey, Fiends, Undead; cannot willingly enter by nonmagical means, a Charisma save first to teleport or travel between planes in; Disadvantage on attack rolls against targets inside; targets inside cannot be possessed by it or gain Charmed or Frightened from it; reversed; +1 hour per slot above 3).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Conjure Animals | manual | assist | the animals' form (a name only), what the spirits' blows hit besides creatures, a creature the engine cannot tell the caster sees |
| Magic Circle | manual | assist | possession, interplanar travel, a creature whose type the engine cannot tell, a circle of a hidden caster against the party's creatures |

**Vocabulary added** (`schema.js`, with reader sentences, `HOMEBREW_RANGES` and the type table): `target.area.space` (a sphere laid out from a space), `zone.seen`, `zone.foes`, `zone.with: 'move'`, `zone.beside: { feet, modifier }`, `zone.ward: true` (a zone with no `on`), the choice `ward` (`WARDS`), `higher.slot.hours`. No new step kind, so the sample pack is unchanged.

**Conjure Animals.** *Layout.* The pack is the footprint of a Large creature anchored on the space named (`zones.js` `spaceOf`): on hexes 3 hexes (anchor and two neighbours), and the area is every hex within 2 hexes (10 feet) of any of them, 27 hexes; on squares the 2 by 2 block and the squares round its box by the table rule `areaFill` (the Emanation rule, the block's own squares in it). Nothing is a sphere stretched. Height is judged from where the pack stands, within 10 feet. The zone keeps `body` (the pack's own cells) beside `hexes`. *Who goes off.* `on: ['enter','turnEnd']`, `once: 'turn'`; `foes`: a creature on the caster's side is never made to save, a newcomer included, whatever `spare` says (the caster may also name others in `spare`); `seen`: only a creature the caster can see (`KIT.seen`: sight rules, not hiding, and for a party caster not DM-hidden or unknown to the party). A creature left alone is not counted as having gone off, and nothing is rolled, said or sent. *Moving* (`moveZone`, no action): in a fight only on the caster's own turn, once a turn, and only after it has moved at least 5 feet that turn; outside a fight only the distance (30 feet) limits it. The pack goes at once to the named space (it is intangible: it does not roll over what lies between): on the ground, whole space on the map, unoccupied by a creature the caster's side knows of, and a space the caster can see. A creature newly within 10 feet as it moves saves as one that entered; one already within is not made to save by the move. *Hidden creature in the end space (or the cast space):* neither refused (which would tell the players it is there) nor a silent overlap: the pack goes there, nothing goes off on it, and the DM alone is told by a `partial` note. *Strength:* `zone.beside` is read in `modifiers.js` `sources` from the pack's own cells. *Form:* a name only; no `CHOICES` entry.

**Magic Circle.** A zone with `ward` and no `on`: the Cylinder's cells and height, `ward: { types, reverse }` from the cast (`choice` is a list, validated; `reverse` a boolean). Duration `1 hour` plus `higher.slot.hours` per slot above 3. A creature of a chosen type (its type as the engine can tell; unknown is not held) is barred: in `moveOptions` the circle is a barrier like Antilife Shell's, so walking, climbing and flying route round it, and a move to a place it bars (and a leap) is refused whatever stands there (`movement.js`, before any hidden creature is looked for). *The stop is a refusal*, as the shell's: "Magic Circle keeps X from passing into it", naming only the mover; forced movement (a push, the DM's place) still takes a creature in. A teleport into the circle (out of it, reversed) by the creature itself (its own spell or feature, not another creature's effect moving it) needs a Charisma save against the caster's spell save DC as it was cast; on a failure the creature stays, the slot and action stay spent (the engine has no other failed-teleport rule) and the step's `blocked` steps do not run. Disadvantage on attack rolls against targets inside (outside, reversed) is read in `modifiers()`; Charmed and Frightened are refused through `immuneTo` with a note carrying the giver as `actor`, so a giver the players cannot see tells them nothing. *Hidden:* a circle of a caster the party does not know of binds no creature of the party in any of its parts: not the walk, the teleport save, the Disadvantage on its attack rolls, nor the refusal of Charmed or Frightened it would give (`wardsBinding` in `modifiers.js`, which `circlesFor` uses; `shellSeen` is lent to it when `world.js` loads, to avoid a new import cycle). Each would tell the players it is there; the cast tells the DM, who judges it. Twin scenarios hold the attack and the Charmed cases, forced open. A creature the DM plays is held by every circle (the refusal goes to the DM alone). The Material component's cost is the cast's usual note. "A circle used to hold a summoned creature" is not in the SRD text and is not built.

**Twins** (`twin-worlds.test.js`), each forced open and seen to fail: the cast and the move onto a hidden creature's space (the refusal), a hidden creature the zone reaches (the sight filter), a party creature of a chosen type walking toward a hidden creature's space inside the circle (the early refusal); and a DM-hidden creature walking into the circle, which sends the players nothing either way.

**Existing tests changed:** `reader-kinds.test.js` (`space` joins `placed` as an area key no monster action has); `spells-srd.test.js` (an assist spell may rest on a circle's barrier, `zone.ward`, as on terrain); `reader.test.js` and `reader-golden.txt` (two golden spells; the golden file only gains lines).

**Hallow (B3b, #918, beside Magic Circle).** Numbers compared with `reference/srd52/srd52-flow.txt` (Hallow 27785: level 5 Abjuration, Cleric, 24 hours, Touch, V S M (incense worth 1,000+ GP, consumed), until dispelled; a radius up to 60 feet round a touched point, failing if it includes an area already under Hallow; Hallowed Ward: any of Aberration, Celestial, Elemental, Fey, Fiend, Undead cannot willingly enter, and a creature possessed, Charmed or Frightened by them is not while inside; Extra Effect: one of ten). Manual to assist. *Vocabulary:* `Aberration` joins `WARDS` and Magic Circle keeps its five by `choice.from`; `zone.ward: 'bar'` (a sphere or a cylinder, alone in the zone, on a spell whose `choice` is of `ward`) is the barrier and the Charmed or Frightened guard of a circle and nothing more: no Disadvantage on attack rolls (`modifiers.js`), no reverse (the cast refuses `reverse: true`), and the cast zone carries `ward: { types, reverse: false, bar: true }`. *Teleporting in* by the creature itself is refused outright, no Charisma save, since the text gives none: the teleportation does not happen and what was spent stays spent, as for a circle's failed save (`resolve.js`). *Sphere:* `inWard` counts a sphere within its radius above and below its centre (`|z - origin.z| <= size`); the cylinder is as it was. *Touch range* is 5 feet (the touched point is within reach), and the reader now says so for an area (it said "the caster's own space"). *Hidden:* the rule of `wardsBinding` covers it, the walk and the teleportation alike; a twin scenario holds the walk and the teleport. *Left to the DM* (the one `manual` step): the Extra Effect, a possession, Charm or Fright already on a creature being lifted while it is inside (the engine stops new ones only), the failure over an area already under Hallow, a radius smaller than 60 feet, and the 24 hours of casting if the table does not keep them. Tests: `packages/rules/test/hallow.test.js`.

#### Build notes: wave 5 part 4 (amendment, #786, #835)

Tests in `packages/rules/test/wave5p4-polymorph.test.js` and two twin scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` (Polymorph 29577: level 4 Transmutation, Bard, Druid, Sorcerer, Wizard, Action, 60 feet, V S M (a caterpillar cocoon), Concentration up to 1 hour; a creature the caster can see makes a Wisdom save or shape-shifts into a Beast of the caster's choice with a Challenge Rating equal to or less than the target's (or its level, with none); its game statistics are replaced by the Beast's stat block, it keeps alignment, personality, creature type, Hit Points and Hit Point Dice; Temporary Hit Points equal to the Beast's Hit Points, which vanish if any remain when the spell ends, and the spell ends early on the target when it has none left; limited by the anatomy of the form, it can't speak or cast spells; its gear melds into the form).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Polymorph | manual | assist | what the form's anatomy allows, the magic of its gear and class features that the engine reads anyway (DEBT T107), an unwilling creature on the caster's side, a creature the caster cannot see |

**Vocabulary added.** Step `polymorph: 'chosen'` (`STEPS`; a spell that lasts, with `choice: { of: 'beast' }`); the choice `beast` (`CHOICES.beast`, `BEASTS`: the 83 Beast ids of the SRD pack, held to the pack by a test; the cast refuses any other); the reader's sentences. The sample pack's Stone Hide carries the step (the dry run needs every step kind used), so `homebrew-subclass.test.js`'s two pinned hashes moved.

**The form.** `takeForm(e, block, name, tpl, actions, fx, { whole, size })`: with no `opts` it is Wild Shape's, unchanged (its tests did not change). `whole: true` lays the whole stat block: Intelligence, Wisdom, Charisma, saves (each the block's own number or its modifier; never the creature's proficiency), skills (the block's; the creature's `skills`, `expertise`, `saveProf` and `tools` are emptied and kept), Proficiency Bonus, Resistances, Immunities, Condition Immunities. Hit Points, Hit Point Dice, alignment, name and creature type are not in `FORM_FIELDS` and stay. The record is `form: { block, name, fx, kept, absent, whole: true }`; `kept` also holds `WHOLE_FIELDS`. An older save is valid as it was, and `validForm` takes the new keys only with `whole`, so **no state version bump**. A creature already in a form (Wild Shape, another Polymorph) goes back to its own first, as the new form is laid on that.

**Rulings.**
- *Willing save.* As Enlarge/Reduce's: a creature on another side than the caster's rolls its Wisdom save (`when: ['target.enemy']`); one on the caster's side fails without a roll (`when: ['target.ally']`: the caster's choice; an unwilling ally is the DM's). Because the save is guarded by `target.enemy` it is not counted as harm, so Polymorph on a foe outside a fight starts none (DEBT T107).
- *Challenge Rating.* The target's rating is its stat block's; with none, its level (a character's total level). A cast that the DM makes, or on a creature of the party, is refused before anything is spent, naming the numbers; a player's cast on any other creature goes ahead and, where the Beast is too strong, does nothing and tells the DM alone (a refusal would tell the players the rating).
- *Too strong a Beast, for a player's cast on a creature not of the party.* It does nothing and tells the DM alone. Players see the cast (the save, if any) and no form: what they would see at a table where the DM says "the spell finds no hold". A refusal would tell them the creature's Challenge Rating.
- *Size with Enlarge/Reduce.* Decided by who holds the size, never by comparing sizes. A creature in a form shows the form's size, and the size under it is `form.kept.size`. A change of size on a creature in a form (cast in it, or running from before it) is made to and ended on `kept.size` and leaves the live size alone (`world.js` `resize`, `sizeEnd`; the part carries `under: <form fx>` when it was cast in the form). When the form ends, `kept.size` already carries the change, so the creature is that size while the change runs and goes back with it. No room is judged for a growth under a form. A whole form also ends in `tick` for a creature with no Temporary Hit Points, wherever they went (a rest).
- *Temporary Hit Points.* The Beast's Hit Points replace whatever Temporary Hit Points it had (the "keep the larger" rule would leave the form with nothing holding it), tied to the effect (`tempFx`). Damage soaks first; when they are gone `damage` (`resolve.js`) ends the effect on the creature (a form with `whole` and no Temporary Hit Points), after the rest of that damage has gone to its real Hit Points. Ending the effect any other way (Concentration, `endEffect`, the hour) takes any that remain.
- *Concentration.* A target that was concentrating on a spell keeps its Concentration: the SRD says it can't *cast*, and Concentration is not casting. Its Constitution saves for damage are the Beast's now. Concentration on Polymorph itself is the caster's, as any spell's.
- *Speech and spells.* `castSpell` refuses with "can't speak or cast spells in the form of a X", adding that a spell with a Verbal component is speaking; a reaction spell is not offered (`slotsFor`). The form's gear gives nothing: its attacks are the Beast's, its armour is not read (`armourWorn`).
- *Size and room.* The Beast's size is taken as far as it fits: the largest size at or below the Beast's that fits where the creature stands, judged on what the caster's side knows. A known creature or the terrain makes a public note and a smaller size; a creature the DM hid or the party does not know of is not counted, so there is no refusal, no smaller size and no note, and the DM alone is told by a `partial` manual that one is in the new space. The size goes back with the form.
- *Monster AI.* A polymorphed foe's `actions` are the Beast's (`ai.js` already reads `e.actions`, and refuses spells for a creature with a `form`); a test holds it.
- *Hidden caster (decided).* A creature of the party that is polymorphed is sent the change whoever cast it: the form, the size, the Temporary Hit Points and the effect, with the caster left out by the existing view rules for an unknown source. The cast, the caster's name and position, and any note carrying the caster as `actor` go only where the caster is known. A foe in the form is sent as the Beast and nothing else (`view.js`'s existing `inForm` rule; checked, nothing new reaches a player).

**Twins** (`twin-worlds.test.js`), each forced open and seen to fail: a DM-hidden caster polymorphing a party member, the two worlds differing in who and where the caster is (a note naming the caster fails it); a party member polymorphed into a Large Beast beside six hidden creatures against six bare cells (counting the hidden creatures, or sending the DM's note as a public one, fails it).

**Existing tests changed:** `reader.test.js` and `reader-golden.txt` (a golden spell for the step and the choice; the golden file only gains lines), `reader-kinds.test.js` (a creature's action may not hold a `polymorph` step), `homebrew-subclass.test.js` (the two hashes), `fixtures/sample-pack.json` (Stone Hide). `content/dryrun.js` (a `beast` entry in its table of first choices) is outside the issue's list: the dry run needs one for a spell with that choice. Not edited: `engine.js`, `tables.js`, `view.js`, `world.js`, `modifiers.js`, the client.

#### Build notes: Control Water (amendment, #786, #853)

Tests in `packages/rules/test/control-water.test.js` and two twin scenarios in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` ("Control Water", `checked: true`). The mechanism, the rulings (what is in the cube, how the water goes back, when a trench fills) and the leftovers are in `docs/specs/fly-swim-control.md`, "Build notes (E4, #853)", and DEBT T112.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Control Water | manual | assist | Redirect Flow, Whirlpool, the wave in a large body of water and the vehicles it carries, a change of effect on a later turn, a Flood of less than 20 feet |

**Vocabulary added.** Step `water: { mode, by?, size }` (`STEPS`; `schema.js` shape `water`, `water.by` 5 to 20 and `water.size` 5 to 200 in `HOMEBREW_RANGES`) and the choice `water` (`WATERS`, `CHOICES.water`; a spell with it may use `ifChoice`). **Existing tests changed:** `reader.test.js` and `reader-golden.txt` (a golden spell for the step and the choice; the golden file only gains lines), `reader-kinds.test.js` (a creature's action may not hold a `water` step), `dryrun.test.js`, `hb-cli.test.js`, `homebrew-subclass.test.js` (pinned hashes) and `scripts/smoke/homebrew.mjs` (the sample pack gained Rising Pool: 22 spells, not 21).

#### Build notes: manual spells A1 (amendment, #786, #859)

Content only, no new step, hook, op or tag. Tests in `packages/rules/test/wave-manual-a1.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` ("Continual Flame", "Conjure Fey", "Conjure Celestial", "Wind Walk"). Spell tiers after: 57 auto, 140 assist, 142 manual (before: 57, 137, 145).

- **Continual Flame** (assist): the `light` step as Light, with no `replaces`, lasting until dispelled; the object, the ruby dust and covering it are the DM's.
- **Conjure Fey** (assist): a new summon block `fey-spirit` in `content/srd52/summons.js`, copied from Spiritual Weapon (the caster's melee spell attack, 3d12 plus the modifier Psychic, 1d12 per slot above 6), whose hit also gives Frightened with `ends: turnStart of source`. Two deviations from the SRD, said in the entry's manual step: (a) the attack "when the spirit appears" is not part of the cast; the spirit attacks on its own turn straight after the caster's (the first is free, later ones cost the caster's Bonus Action through the command bond); (b) `ends.of` knows only `target` and `source` (the spirit), so Frightened ends when the spirit's next turn starts, which is after the caster's next turn: the fear lasts one caster turn too long. The SRD gives the spirit no stat block, so its numbers are stand-ins like Spiritual Weapon's. The teleport is the DM's.
- **Conjure Celestial** (assist): a Cylinder zone as Moonbeam (`seen`, on enter and turn end, once a turn, at cast), `save dex half 6d12 radiant` for `target.enemy` and `heal 4d12 addMod` for `target.ally`; the linter accepts `heal` in a zone's steps. `zone.move` is for spheres, so moving the Cylinder stays a `manual` step, as does overriding the side's light. `seen` holds on later enters and turn ends but not for creatures caught as the Cylinder appears (DEBT W69).
- **Wind Walk** (assist, #901): Resistance to Bludgeoning, Piercing and Slashing and Immunity to Prone for up to eleven creatures; the Fly Speed of 300 is outside `HOMEBREW_RANGES` (DEBT W69), so the flight, the action limits, the Stunned revert and the descent are a `manual` step.
- `summons-385.test.js` moved Conjure Fey from the list of spells with no summon step to the list that has one.
#### Build notes: manual spells A2 (amendment, #786, #861)

Content only, no new step, hook, op or tag. Tests in `packages/rules/test/wave-manual-a2.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` ("Earthquake", "Storm of Vengeance", "Tsunami"). Spell tiers after: 57 auto, 140 assist, 142 manual (before: 57, 137, 145). The linter puts no upper bound on an area's size for an SRD entry (only `HOMEBREW_RANGES` limits homebrew), so 100, 300 and 300-foot areas are accepted.

- **Earthquake** (assist): a cylinder of 100 feet (height 5, as the ground), `terrain: { difficult: true }`, a Dexterity save with Prone and `endConcentration` on a failure, at the cast only; the caster is in the area and saves too, as the SRD has it. Its Prone is held by the spell (a part of the lasting effect, as Grease's) and clears when the spell ends; the entry says the DM keeps it. If the caster fails its own save, its Concentration breaks and the spell ends at once, terrain included (the entry says so; tested). The save at the end of each of the caster's turns (`zone.on` knows a creature's own turn end, not the caster's), creatures not on the ground, the fissures and the structures are the `manual` step.
- **Storm of Vengeance** (assist): a cylinder of 300 feet (height 100, a stand-in: the SRD gives none), a Constitution save with 2d6 Thunder and Deafened on a failure, at the cast. The terrain is NOT set: the SRD gives Difficult Terrain and Heavily Obscured from turns 5 to 10, and `terrain` holds for the spell's whole duration. Turns 2 to 10 are the `manual` step.
- **Tsunami** (assist): a placed line of 300 by 50 feet, height 100 (the SRD says 300, but `area.height` tops out at 100 in `HOMEBREW_RANGES` and `homebrew-values.test.js` B1 refuses more; `schema.js` was not this job's to change, so the wall is 200 feet short for a creature that high), a Strength save with 6d10 Bludgeoning, half on a success, at the cast. It takes a minute to cast, so it cannot be cast in a fight (outside one, a hostile cast starts the fight, or lands first under `strikeFirst`). The wall's moves, the 5d10 save, the shrinking, and swimming are the `manual` step (DEBT W70).

#### Build notes: manual spells B1, the revive family (amendment, #786, #899)

Tests in `packages/rules/test/wave-manual-b1.test.js` and a twin scenario in `packages/server/test/twin-worlds.test.js`. Numbers compared with `reference/srd52/srd52-flow.txt` ("Raise Dead", "Resurrection", "True Resurrection", `checked: true`).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Raise Dead (5) | manual | assist | the 500 GP diamond; a body lacking parts or organs integral to survival (the spell fails); that the creature was not Undead when it died; missing body parts stay missing |
| Resurrection (7) | manual | assist | the 1,000 GP diamond; old age; that it was not Undead when it died; restoring missing body parts; the caster's penalty for reviving a creature dead 365 days or longer (cannot cast spells, Disadvantage on D20 Tests, until a Long Rest) |
| True Resurrection (9) | manual | assist | the 25,000 GP diamonds; old age; magical contagions; replacing organs and limbs; the Undead's return to its non-Undead form; a new body where the original is gone |

**Vocabulary added (three small keys, no new step).**
- *How long ago.* `revive` takes a new key `unit`: `minute` (the default, so every entry and pack there is keeps its meaning), `day` or `year`. `within` stays a whole number, now of that unit: Revivify `within: 1`; Raise Dead `10, 'day'`; Resurrection `100, 'year'`; True Resurrection `200, 'year'`. The engine reads it in minutes (a day is 1,440, a year is 365 days) against `diedAt`, which is already the world clock in minutes. The lint caps `within` at 1,440 minutes, 365 days or 500 years; `HOMEBREW_RANGES` `step.within` goes from [1, 2] to [1, 500], 2.5 times the SRD's largest (200).
- *All its Hit Points.* `revive: 'max'` returns the creature with its Hit Point maximum. It is used only where the text says "all its Hit Points" (Resurrection, True Resurrection); Raise Dead keeps `revive: 1`. `step.revive` stays [1, 2] for a number.
- *A penalty that fades.* A modifier may carry `fades: 'longRest'`. Its `value` (a whole number, not dice) moves 1 toward 0 each time the creature it is on finishes a Long Rest (`engine/rests.js` calls `durations.js` `fadeOnRest`), and the part ends at 0. An instant spell may hold such a modifier on its bound effect (`rolls.js` `modifier`, `boundEffect`), as it may one with `ends` or `uses`. Raise Dead and Resurrection say `{ modifier: { on: 'd20', op: 'add', value: -4, fades: 'longRest' } }`.
- *The `d20` hook, a number.* `d20` was only for `onFail` dice (Bardic Inspiration). A plain `add` of a whole number on `d20` now applies to every D20 Test: `modifiers.js` reads it when asked for `attack.roll`, `check`, `save` or `initiative` (a death save and a Concentration save ask for `save`). `d20` with `fades` must be a number `add`; the linter says so.

**A revive that fails stops the steps after it.** `rolls.js` `revive` marks the creature's frame `unrevived` until it has brought the body back; `effects.js` `exec` skips every later step of that frame but a `manual` one. So a body dead too long gets no cure and no penalty, and the cast changes nothing but the slot, the clock, the log and the DM's card.

**Where the engine stops.** `revive` is as it was for a body with no `diedAt` (the DM is told) and for one that died too long ago (an invalid target: the slot is spent and nothing happens, state compared whole in the test). The step's `manual` note on every revival names what the entry's tier leaves to the DM. Poison: each spell adds `cure: ['poisoned']` after the revival ("neutralizes any poison"); True Resurrection adds `cure: ['curses']` ("lifts any curses"). The caster's 365-day penalty and everything in the table above stay a `manual` step (DEBT W40).

**Twin.** A revive aimed at the body of a creature the party does not know of: both worlds send every player the same bytes (`twin-worlds.test.js`).

#### Build notes: manual spells B4, the polymorph family (amendment, #786, #903)

Numbers compared with `reference/srd52/srd52-flow.txt` (Animal Shapes 24011: level 8 Transmutation, Druid, Action, 30 feet, V S, 24 hours, no Concentration; any number of willing creatures the caster can see in range each become a Large or smaller Beast of Challenge Rating 4 or lower, a different form for each, and a Magic action on a later turn transforms them again; Temporary Hit Points equal to the Hit Points of the first form; the target keeps creature type, Hit Points, Hit Point Dice, alignment, ability to communicate, Intelligence, Wisdom and Charisma, cannot cast spells, its gear melds; it may end the change as a Bonus Action. Shapechange 30611: level 9 Transmutation, Druid and Wizard, Action, Self, V S M (a jade circlet worth 1,500+ GP), Concentration up to 1 hour; the caster becomes a creature of Challenge Rating no higher than its level or Challenge Rating, not a Construct or an Undead; Temporary Hit Points equal to the first form's Hit Points; it keeps creature type, alignment, personality, Intelligence, Wisdom and Charisma, Hit Points, Hit Point Dice, proficiencies, communication and Spellcasting).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Animal Shapes | manual | assist | a different form for each target (one form per cast, see below), the Magic action that changes the targets again, the Bonus Action that ends it, whether a target is willing |
| Shapechange | manual | assist | the Magic action that changes the form again, whether the caster has seen the sort of creature, whether the gear drops or resizes, communication, the Spellcasting the caster keeps (the engine's cast refuses in any form: DEBT) |

**Vocabulary.** The `polymorph: 'chosen'` step takes optional keys, each tested: `cr` (a fixed Challenge Rating cap; left out, the target's own Challenge Rating or level, as Polymorph), `types` (the creature types the form may be; left out with no `not`, Beast only, as Polymorph), `not` (types it may not be; with no `types` it is any type but these), `size` (the largest size), `keep` (a list of `mental`: the creature's own Intelligence, Wisdom and Charisma; `proficiencies`: its skills, saves, tools and Proficiency Bonus, each with the stat block's number where that is higher, as Wild Shape's layer does), and `early: false` (the form does not end when its Temporary Hit Points do: they are only a buffer; left out, as Polymorph). The choice `beast` is as it was (the Beasts: Polymorph and Animal Shapes). A new choice `form` (`CHOICES.form` is `FORMS`, every stat block of the SRD pack) is for a step with `not` (Shapechange); `chooseIn` in `casting.js` does not fill it, so `polymorph()` reads the cast's `choice` from `RUN.action`. What the choice may be is then the step's. Animal Shapes keeps `mental` (it keeps Intelligence, Wisdom and Charisma and its ability to communicate; only casting spells is refused). `step.cr` ranges 0 to 4 (the SRD's largest).

**The form.** `takeForm(..., { whole: true, size, keep })`. `form.whole` is `true` (Polymorph: ends with its Temporary Hit Points, no speech or spells) or `'lasting'` (Animal Shapes and Shapechange: the same stat block laid whole, but `durations.js` and `damage` read only `=== true` for the early end, so it stays until the effect ends). `form.spells: true` marks Shapechange's retained Spellcasting. `validForm` accepts both; older saves are valid as they were, so there is no state version bump. A form with `keep` stores the creature's kept fields as usual and recomputes saves and skills over its own scores.

**Refusals.** A form the SRD forbids for a reason the table may know (not a stat block of the pack, a type the step excludes, a size above `size`, a Challenge Rating above a fixed `cr`, or above the caster's own when the caster is the target) is refused with a rule error and the state compared whole. The one case that still does nothing and tells the DM alone is Polymorph's, a Challenge Rating above a target's own that the players must not learn.

**Known gaps (reported, outside this job's files).** (DEBT T114.) (1) `engine/casting.js` reads the choice once per cast, so Animal Shapes gives every target the same form; a form per target is a `casting.js` change (an `a.forms` map). Its cast-time check of a Beast's Challenge Rating against the target's (for Polymorph) also applies to Animal Shapes' targets, where the SRD's cap is the fixed 4: a target whose level is below the Beast's Challenge Rating is refused wrongly. (2) `casting.js` and `rolls.js` `slotsFor` refuse any spell in any form, so Shapechange's retained Spellcasting is the DM's until they read `form.spells`.

**Twin.** A willing party member who is a homebrew monster the party does not know of, polymorphed by Animal Shapes: both worlds send every player the same bytes.

#### Build notes: B5b, Telekinesis moves a creature to a chosen space (amendment, #786, #910)

Numbers compared with `reference/srd52/srd52-flow.txt` (Telekinesis 31380: level 5 Transmutation, Sorcerer, Wizard, Action, 60 feet, V S, Concentration up to 10 minutes; Creature: a Huge or smaller creature, Strength save, on a failure moved up to 30 feet in any direction within range, Restrained until the end of the caster's next turn).

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Telekinesis | manual | assist | the Magic action on later turns (the creature again, or the object part), lifting a creature so it hangs in the air and falls, fine control of objects |

**Vocabulary.** A `move` step takes a third `dir`, `"chosen"`: the target goes to the space the cast names. `largest` works as for push and pull (a bigger creature is passed over, with a note).

**Where the space comes from.** The `cast` action's `hex`, as for a teleport. `engine/casting.js` `chosenSpot` checks it up front, before the slot is spent or the save rolled: it must be given, be on the map with ground to stand on (a `z` above the ground there is refused: "held aloft" is the DM's), not be where the target already stands, be within the step's `move` feet of the target and within the spell's range of the caster, have room for the target, be unoccupied (a creature the caster does not know of does not count, as for a teleport), and, for a player, be a place the party has seen. The spell moves one creature. The cast is refused otherwise and nothing changes.

**The move.** `effects.js` hands the step to `kit.teleport` with `forced: true` (the `moved` event carries `forced` and `teleport`): straight there, no path, no Opportunity Attack, no difficult terrain, zones it lands in go off, and Magic Circle's save is not asked (another creature's effect moves it). A cast with no space (not through `cast`) hands the move to the DM.

**A creature the caster's side does not know of on the space** (#911 review). The cast is refused only for an occupant the caster knows of. At the move, a teleport's rule holds, with what the mover's side knows counted too (`step.by`): the target lands on the named space, as on a bare cell, and the DM alone is told to settle it. A twin() scenario holds it.

**Gaps.** The client's aim for `hex` (DEBT T115).


#### Build notes: manual spells B5a, Hit Point gates (amendment, #786, #907)

Two situation tags with a number, judged on an effect step's `when` (effects.js already gates every step through `judge`): `target.hpAtMost:N` (the target's current Hit Points are N or fewer) and `target.hpAbove:N` (more than N). N is a whole number from 1 to 999, no sign, no leading zero. They are not in `TAGS`: `schema.js` `HP_TAG` is the pattern, and the linter takes it only on a step's `when` (a modifier's `when` and a save's or attack's `advantageIf` still name only `TAGS`). Temporary Hit Points are never counted. `judge` answers null with no target (or no number for Hit Points), so the step is handed to the DM as for any other tag it cannot judge. A `kill` step may stand at the top level, or under a save's `onFail`, when its `when` holds one of these tags (before, only under a damage step's `onZero` or `onKill`). The reader says them in words and lists N among the entry's numbers.

| Spell | Before | After | What the DM still does |
|---|---|---|---|
| Power Word Kill | manual | auto | nothing |
| Power Word Stun | manual | auto | nothing |
| Divine Word | manual | assist | ends the conditions after 1 hour, 10 minutes or 1 minute (a condition step cannot last a set time on an instant spell), and sends a Celestial, Elemental, Fey or Fiend that fails home for 24 hours |

Divine Word's "each creature of your choice in range" is an Emanation of 30 feet with `choose: 20` (the highest count the vocabulary takes; the same as Aura of Life). Numbers compared with `reference/srd52/srd52-flow.txt` (Divine Word, Power Word Kill, Power Word Stun).

#### Build notes: Magic Resistance (amendment, #914)

A modifier `{ on: "save", op: "advantage", magic: true }` (or `save.<ability>`) is Advantage on a saving throw whose source is magical. The `magic: true` lint, which allowed it only on the condition hook and on `speed`, takes this third form, with no other key. `savingThrow` (engine/rolls.js) has a last parameter `magic`: `true` (a spell's save: a cast, a zone, a lasting effect's repeated save, a Magic Circle or Sanctuary ward, a reroll of one), `false` (known not to be: Concentration, which comes from damage, a rider's fall, Relentless Rage, a Shove or Grapple, a trap or other thing on the map that no spell made) or left out (not known: a creature's own action or feature, a feature's effect, a repeated save of an effect no spell made). `modifiers` reads it from `sit.magic`; only `true` gives the Advantage. A save left unclassified gets no Advantage and, where its caller passes the action's events, a partial `manual` note for the DM, once for each creature in an action, and only when the saving creature has such a modifier. The DM's own `save` action takes an optional `magic` (true or false) for the same reason. Legendary Resistance and the other save hooks are untouched. The 34 SRD monsters whose Magic Resistance reads "Advantage on saving throws against spells and other magical effects" carry the modifier; the Rakshasa's Greater Magic Resistance (automatic success, a different trait) stays text for the DM.

A map object entry may carry `magic: true` (#927; linted in `lintObject`, a homebrew object may set it too): the saves its steps force (`objectEffects` in engine/resolve.js puts `magic: true` in the step's source) then count as against a magical effect. Left out, they are as before (`false`). Only the Fire-Casting Statue is marked: its SRD text says "magical flame" and a Detect Magic aura of Evocation magic; no other sample trap's text says it is magical.

#### Build notes: Conjure Minor Elementals (amendment, #786, #916)

Conjure Minor Elementals goes from manual to **auto**. Three forms, none of them a step kind:

- **`target.within:N`**, a situation tag with a number (as #907's, by pattern: `schema.js` `WITHIN_TAG`, `modifiers.js` `judge`, `reader.js` `withinTagWords`). N is feet, a multiple of 5 from 5 to 300. It holds when the target is within N feet of the source, measured as attacks measure (`apart`, so a Large creature's nearest hex counts); null (handed over as any tag the engine cannot judge) when either is unknown. The linter takes it on a `damage.dealt` modifier's `when` and on an effect step's `when`, not on another hook's modifier.
- **The extra damage** is the existing `damage.dealt` modifier on the caster (`to: "caster"`) with `types: ["acid","cold","fire","lightning"]` and `when: ["attack.hit", "target.within:15"]`. `dealt()` already picks one of several types with `bestType` (the one that hurts the target most, Isaac's ruling at hit-q5), so nothing changed there. The spell is aimed at its caster, so the modifier is put on once, whoever stands in the Emanation (an area spell runs its steps once for each creature in the area, and not at all for none). A higher slot adds `higher.slot.damage` (1d8) to the dice of a `damage.dealt` modifier of plain dice when the spell has no damage step (`effects.js` `scaleSteps`; the reader says it).
- **`terrain: { difficult: "foes", size: 15 }`**, an Emanation that moves with the caster (`fx.terrain.follows`) and is Difficult Terrain only for a creature hostile to the caster. It is the whole of its terrain, on a lasting spell aimed at its caster; `size` is feet, a multiple of 5 from 5 to 30 (`HOMEBREW_RANGES` `terrain.size`). `terrain.js` `difficultAt(s, pos, mover, seen)` now takes the mover: the old call with a position alone still answers for every other terrain, and a `"foes"` terrain answers false without a mover. A party creature's walk does not see the aura of a caster the party does not know of (`shellSeen`, as Antilife Shell), and the DM is told at the cast. The shell's `follows` shape is reused (`inShell`); `shellsOf` still means barriers only.

Where it is not exact: the SRD's difficult terrain is "for your enemies", and the engine reads that as a creature on another side than the caster's. Like Antilife Shell, the effect ends when the party leaves a place (`dm.js`, `places.js` end or park every terrain effect). `effects.js` was edited for the slot dice (outside the issue's list; the smallest form that could grow a modifier's dice).

#### Build notes: Conjure Elemental, a zone that holds one creature (amendment, #786, #921)

Conjure Elemental goes from manual to **assist**. A Large intangible spirit laid out as Conjure Animals' pack is (`area.space: "large"`, a sphere of 5 feet round the space), `zone: { on: ["enter", "turnStart"], seen: true, foes: true, hold: true }`, the caster's choice of Lightning, Thunder, Fire or Cold (`choice: damageType`, `type: "chosen"` on both damage steps). Three small widenings, and one new step:

- **`zone.hold: true`**: the zone goes off only while no creature is Restrained by this lasting effect (a part of it with the `restrained` condition that has not ended, on a creature that is not dead). Counted as nothing when it does not: no event, no turn used. A spell's zone only. The lint demands the zone's steps Restrain a creature with no ending of their own and carry a `release` (and the other way about). The zone record made at the cast has no key for it (casting.js builds that record, and `view-fields.js` classifies every key of it for players), so zones.js `holding` reads it from the `release` step.
- **`release: true`** (new step; durations.js `release`, called from effects.js), only inside an `eachTurn`: every part of the lasting effect on *that creature* ends (its condition, its `eachTurn`) and is forgotten, and the spell goes on. The parts are dropped, not only marked ended: an effect whose every part has ended is taken for spent and ends (`spent`), and the spirit must outlast the one creature it let go. Contrast `endSpell`, which ends the spell. Put in a save's `onSuccess`.
- **A save inside an `eachTurn`** may have `damage` in its `onFail` (the repeated 4d8), as well as `endSpell` and `manual`; `onSuccess` takes `endSpell`, `release` and `manual`.
- **A higher slot** grows the 8d8 (the first damage step) by `higher.slot.damage`, and effects.js `scaleSteps` now finds the damage of an `eachTurn` also inside a save's failure, so the 4d8 grows by the same dice (reader: "The damage it does at the start of a turn grows by the same dice"). `area.space` no longer needs `zone.move` when the zone `hold`s (the spirit does not move).

Where it is not exact: the caster "can" force the save, the engine always does on a foe it can see (the DM undoes it); A creature released at the start of its turn is, by the zone's turn-start, forced again at once if it stands within 5 feet and the spirit holds no one. Concentration ending (or the DM's `endEffect`) frees the held creature with everything else.

A held creature the party does not know of (hidden, or out of the party's view) does not count when the caster is the party's: the zone goes off as if it held no one, and the DM alone gets a partial `manual` event saying the rule would have kept it from forcing this save (the DM may undo). For a DM caster, or a held creature the party knows of, the strict rule stands. The twin `conjure elemental` in `packages/server/test/twin-worlds.test.js` holds this: the players are sent the same bytes with and without the hidden held creature. (The zone forces only foes of its caster, so it is the caster's side that decides, not the target's.)

On entering, a hold zone with the spirit's own cells (`zone.body`) goes off only on entering one of them ("enters the spirit's space", `snapshot` keeps `fxN/body`); a turn that starts within 5 feet still goes off.

The sample pack's Thorn Ward gained the hold (a `zone.hold`, a Restrained condition, an `eachTurn` with a `release`) so that the dry run covers the new step and key (the pack is at its 22-spell cap, so no spell was added). Conjure Elemental is now the dearest spell the engine counts: 210 steps of work and 480 dice (`homebrew-values.test.js`, `homebrew-dice.test.js`).

#### Build notes: Plant Growth (#786, #923)

Plant Growth goes from manual to **assist**: the Action cast is Overgrowth; Enrichment (8 hours) stays the DM's, in the spell's `manual` step. The spell is Instantaneous, so the overgrowth is a change of the map, as a tide's water is, not a lasting effect.

- **A tile field `overgrown: true`** (`map.js`). Only grass and forest hold plants (`VEGETATION`); the linter refuses the field on any other tile or any value but `true`, and the DM's `tile` edit drops it when a tile is painted as something else (painting a plain grass tile also clears it: that is how the DM undoes the spell). Views send it like any tile field (`view.js` copies tiles whole but for `dry`). A tide that floods an overgrown tile keeps it in `dry`, and drains it back.
- **Movement** (`engine/world.js`, `moveOptions`): a walking or climbing step onto an overgrown tile costs `OVERGROWN_COST` (4) feet a foot, the dearer of that and the tile's own cost, so it never adds to Difficult Terrain (4 on forest, not 8). A flying creature does not take those steps. **Freedom of Movement does not remove it**: its SRD text frees the target's movement of Difficult Terrain only, and overgrowth is a plain extra cost the spell sets, not Difficult Terrain; a creature with the spell still pays 4 a foot there (and 1, not 2, on forest it has not overgrown).
- **The step `{ "overgrow": true }`** (`schema.js` STEPS; `effects.js` runs it once for the cast in the same once-only frame as `water`; `engine/resolve.js` KIT `overgrow`, which calls `map.js` `overgrow`): every grass and forest tile of the cast's sphere whose top lies within 100 feet (`OVERGROW_REACH`) above or below the point aimed at, on any level, becomes overgrown. For a spell that does not last, aimed at a sphere within range. The table is told the same words whatever the ground held; the DM alone is told how many tiles changed.
- **`except`**: the `cast` action may carry `except: [{ q, r }, ...]`, cells of the area to leave out ("the caster can exclude areas of any size"). Only a spell with an `overgrow` step takes it; every cell must lie in the area, or the cast is refused with nothing changed. It lives on the step's `src` for the cast only (`engine/casting.js`).
- Not done: nothing ends the overgrowth but the DM's map edit; plants the map holds no tile for (a crop, a hedge, a tree as an object) are the DM's; the client draws an overgrown tile as it does any other (DEBT T116).

#### Build notes: B5d, Goodberry, a step that grants items for as long as a spell lasts (amendment, #786, #925)

Goodberry goes from manual to **auto**. The SRD's berries are real things a creature carries, hands over and eats, so the step puts real items in hand.

- **`{ "grant": { "item": "<id>", "count": n } }`** (`schema.js` `STEPS`, `lintSteps`): a pack item id and 1 to 20 of them (`HOMEBREW_RANGES` `grant.count`), only in a spell that lasts (the same gate as `arm` and `water`). It works on the creature the step is aimed at. The lint checks the id's shape, not that the table has the item: the engine reads it at the cast, and hands the step to the DM with a `manual` event if it does not (as it does for a creature with no sheet).
- **The mark.** Each item lands on the target's sheet (`landItem`, carried, not worn) with `from: <the lasting effect's id>`, and the effect gets one part `{ target, items: { item, name } }`. `from` is an optional key of a sheet item (`derive.js` `ITEM_ENTRY`: a string like `fx12`) and of a pile's content (`world.js` `CONTENT_KEYS`, `wellFormed`), so it travels with the item through `pass`, `drop` and `pickUp` (which already copy an item's whole entry). It is the engine's bookkeeping: `view-fields.js` `partyFields` takes it off the sheet a player is sent, and `view.js` already picked a pile's fields by name.
- **The end.** `durations.js` `endPart` runs `vanishItems` for a part with `items`: every item marked with the effect's id goes, wherever it is: on any creature's sheet, in any pile of the place in play or a parked one (a pile left empty goes from the map). The way the effect ends does not matter (its 24 hours on the game clock, Dispel Magic, `endEffect`). A holder it was taken from is told with a `gear` event (`why: 'ended'`), which a player is sent only for a creature of theirs (view.js `gear`), so a hidden creature's berries or a pile it left say nothing (`twin-worlds.test.js`). Items already eaten are gone and stay so.
- **A creature with no sheet** keeps its gear as names, which carry no mark. The grant is then handed to the DM (`manual`), and an item with the mark given to such a creature says the same.
- **The berry** is `goodberry` in `srd52/spell-items.js`, a new small list of things a spell makes. It joins `CONTENT.items` but not the pack's `items` list, whose count the guides quote (76 magic items). It is a potion in the engine's sense (`category: potion`, `activate: Eat`, a Bonus Action, `consumed`, `heal: "+1"`; a flat number is written with its sign for the linter), so it is eaten through `use`, or given to a creature in reach to eat. The day's nourishment stays in the text: the engine has no hunger rules.
- **No state version bump.** `from` and the part are optional additions; a saved game without them reads as before.

Where it is not exact: a creature with no sheet (above); a sheet already holding 60 items cannot take the berries, and the DM is told; the lint does not know the table's items, so a homebrew spell that grants an item no table has is handed to the DM at the cast.
#### Build notes: manual spells C1, Reverse Gravity (amendment, #786, #939)

Reverse Gravity goes from manual to **assist**. One new step, `upfall: true`, one new part kind, `held`, and no new creature field and no new state. Nothing needs a state version bump.

- **The spell's shape.** A cylinder 50 feet in radius, 100 feet high (`target.area`, range 100), Concentration, 1 minute, and a `zone: { on: ["enter"], atCast: true }` whose one step is `upfall`. So the creatures in the cylinder at the cast, and each creature that enters it later (it walks, is pushed, teleports, or a flyer comes down into it), are run through the same step. `zones.js` `entered` already makes "enters" cheap, so late arrivals are the engine's, not the DM's. `zones.js` `holds` already judges a cylinder by its height from the cast point's ground. A creature already held at the top does not re-enter and is not run again.
- **The step, one creature at a time** (`effects.js`; it finds the zone's origin and height from the effect, as `water` finds its origin). In order:
  1. A creature that is `aloft` by its own Speed is not anchored either: it is carried and held like any other (the lead's ruling: it is not exempt). Every flyer carried gets a partial `manual` event: the DM may undo to let it hold its place. A creature that is dead or merged with stone is skipped. A creature that rides or is ridden is the DM's (`manual`: the pair would be parted), as `fall` already says for a pit.
  2. **What a creature can grab.** The engine can know a wall or door segment (`walls.js`) and a map object that stands (not a creature) in the creature's own hex or the hexes touching it, whose height reaches the creature's own height. If there is one, the creature makes the Dexterity save against the caster's spell save DC (an ordinary `savingThrow`, magical); on a success it grabs the fixed thing, stays where it is, and is not held (no part). It does not save again on a later turn: the engine never re-runs the step for it (it does not re-enter), and what happens if it lets go or the thing breaks is the DM's. If there is none, there is no save and it falls. Every cast with a creature that fell with no save adds one partial `manual` event, once: the engine knows only walls and objects, a tree, a ledge or a fixture it cannot see is the DM's, and the DM may undo to let a creature save. This is the honest line: "anchored" is not a flag on a creature, so the engine does not guess at it (no Grappling or burrowed test: a Grappled creature is held by the grappler, which falls too; burrowed is the DM's).
  3. **The rise.** It rises in its own column to `min(top, ceiling)`: `top` is the cast point's ground plus 100 feet; `ceiling` is the lowest surface above it in the column (`space.js` `surfaces`) less the creature's headroom (`HEADROOM`, 5 feet). It lands at the new height, nowhere else (a creature of more than one hex rises in its anchor's column, the same simplification as the gravity pass). A column with no room above it (nothing between it and the surface) is not moved, and the rest is the same step.
  4. **Striking.** Only a ceiling is struck: `fall(s, t, feet, ev)` is called with the feet it rose, so it takes 1d6 Bludgeoning for each 10 feet, to 20d6, and the Prone condition when that hurt, exactly as in a fall (Feather Fall may be offered, being a fall). Reaching the top without striking anything: no damage and no Prone. An anchored object met on the way is the DM's (the same `manual` line as above).
- **Held.** On arrival at the top or at a ceiling the creature gets a `held` part on the spell's lasting effect: `{ target, held: { z } }` (`durations.js`). The spell holds it there for as long as the effect does, as Earthquake's Prone is held by the spell. `world.js` `aloft` is true for a creature with an unended held part, so the gravity pass in `engine.js` leaves it where it is; a new `flies` (aloft and not held) is what `moveOptions` uses, so a held creature, a flyer too, cannot step up or down by its own power while the spell lasts. It has nothing under it, so it cannot walk (`moveOptions` already says "aloft" of a non-flyer in the air). It may take its action, cast, and make attacks; its reach does not change (a foe on the floor 100 feet below is 100 feet away, measured as `apart` does), and Opportunity Attacks are the ordinary ones. It may stand up (an ordinary Stand ends Prone). Nothing is added for a held creature's Prone beyond what a fall does.
- **The end.** Concentration broken, the minute, the DM's `endEffect` or a Dispel Magic end the effect, and with it every held part (`endPart`). Nothing else is needed: the gravity pass after the same action finds each creature with nothing under it and not `aloft`, and drops it to the surface below by `fall` (1d6 per 10 feet, to 20d6, Prone if hurt; Feather Fall is offered). A creature that can fly (`aloft` once its held part has ended) does not fall, as the Flying rule says: it stays at the top, and its player flies it down. A dead creature comes down with no damage, as the pass already does.
- **Objects and loose items.** The step acts on creatures. Objects not anchored (a pile of loose items, a barrel) are the DM's: the spell's `manual` line says so. The engine does not move piles.
- **Vocabulary.** The step `upfall` (`schema.js` `STEPS`, shape `upfall: 'b'`, `step.upfall`; the linter takes it only in a spell whose target area is a cylinder, that lasts, with a `zone` whose `on` has `enter`; the reader says it: "A creature in the area that is not anchored falls upward ... "). It has no number, so `HOMEBREW_RANGES` does not change. The part kind `held`. `reader.js` and the goldens say the step (reader.test.js, reader-kinds.test.js, reader-when.test.js: a creature's action may not hold it). The sample pack must use it (`dryrun.test.js`): a spell goes in the pack (or one of its spells takes the step, as Thorn Ward took the hold), moving the pinned hashes in `homebrew-subclass.test.js` and the counts in `scripts/smoke/homebrew.mjs`.
- **View.** A held part names a creature and a height, both already known to a player who knows the creature; a hidden creature's part is scrubbed as every part is. The twin has a creature the party does not know of inside the cylinder and shows the players the same bytes.

**Review changes (#940).** A map object offers a grab only if the party's sight rules show it (never a hidden one: a plate, a secret door) and its state blocks movement (a standing statue or crate, a closed or locked door, a lowered portcullis); a pile, an open pit, a trap, and an open or broken door do not. The `held` part also records where the creature was put (`{ q, r, z }`): a creature moved by any means (the DM's `place`, a teleport, a push) is no longer held, and the gravity pass drops it. A held creature's `move` is refused with the reason that Reverse Gravity holds it aloft.

**As built.** The entry's cast `effects` are the `upfall` step and one `manual` line (loose objects and the rest above); the zone has its own `effects: [{ upfall }]` so the manual line is not said again at each entry. The lint wants the `upfall` step as the only working step of a Concentration cylinder with a range and a zone that has `enter`. A hidden creature caught by the cast is revealed by the cast, as by any area spell (`casting.js`); the twin therefore sends a hidden creature in from outside the cylinder after the cast. `world.js` gained `held` and `flies`; `movement.js` reads `flies` where it asked whether a creature may leap or move. The sample pack gained Upward Fall (25 spells).

Where it is not exact: the grab test (walls and objects only), a flyer is left to the DM, a creature that rides is the DM's, a creature of several hexes rises by its anchor, objects and anchored things met on the way are the DM's, and a creature that leaves the cylinder sideways while held cannot (it has no way to move).


#### Build notes: manual spells C2, Wall of Stone (amendment, #786, #941)

Spec only; no code. Wall of Stone goes from manual to **assist** once built (the shape beyond straight, vertical panels, bridges and ramps stay the DM's). Settles DEBT W45 (1) for this spell.

**Decisions**

1. **A panel is a map wall**, a record in `map.walls` of kind `wall` (blocks move and sight), with optional fields `from` (the lasting effect's id), `hp`, `maxHp`, `ac`. `walls.js` `barriers` reads only `a`, `b`, `kind`, so movement, sight, light, areas ("a wall shelters what is behind it", `aimArea`), cover and `lookAround` treat it as any map wall with nothing taught. Why: the 6-inch panel has no cell of its own; map walls are already free segments in feet, and objects are cell-sized (a spell wall as an object would fill a hex).
2. **A panel is one segment of 10 ft** (ten panels), or **20 ft** (the 3-inch form: `a.thick: false`, 90 Hit Points each, 10 panels, 200 ft); the 6-inch form has 180. The cast sends `panels`: a list of up to 10 `{ a: [x, y], b: [x, y] }` in feet, each of the right length (0.5 ft slack), each touching an earlier one at an end, all on one level, each end within `range` (120) of the caster and on a cell of that level. Why: any shape in the SRD is a chain of straight panels; free segments already work in `crosses`.
3. **A shortcut for a straight wall:** `hex` and `toward` as for Wall of Fire (`aimArea` placed Line) lay the 10 panels end to end through `hex` toward `toward` (`a.wall` is not used: that is `aimWall`, a wall that exists). The engine turns it into `panels` in one function (`casting.js` `layPanels`). Why: a phone player should not have to place ten segments (client job).
4. **Refused, nothing changes** (`fail` before anything is spent): a panel that crosses a map object's segment (a door) or lies within a solid object's hex (`objectSegment`, `barriers().solid`); a panel crossing another panel of the same cast except at ends; more than the allowed count or length; an end outside range or not on the map; a level the map does not have. A panel may pass through a map wall: "merge with existing stone" is the DM's, so it is allowed and unchecked.
5. **Creatures it cuts** are those whose cell the segment enters (`distToSegment(centre, seg)` under the cell's apothem, on the panel's level and height). Each is pushed to the nearest free cell on one side (`a.side: 'near' | 'far'`, default `near`, the caster's side) with `world.js` `fitsOn`/`placeCreature`, as other pushes are, with no damage and no save. One with no free cell on either side is left where it is, and the cast hands the DM a `manual` event naming it (the Dexterity save and Reaction move out are the DM's). Why: the push is the rule's; the trapped creature's reaction is a prompt the engine has no path for here.
6. **The cast is a lasting effect** (`durations.js` `startEffect`, Concentration, 10 minutes). Its one part is `{ target: caster, wall: { ids: [wall ids], kept: false } }`, as Control Water's part keeps its tiles. `endPart` removes every wall in `ids` still in `map.walls` (and `map.seen`'s memory of it) when the effect ends by any means: Concentration broken, `endEffect`, or a dispel while the spell still holds it. Why: reuses the `water` part's end, and undo is the history snapshot as for every other cast. Concentration ending before 10 minutes removes only the panels still standing (ids already removed by the DM are skipped).
7. **Permanence:** `durations.js` `expire` (time ran out, Concentration unbroken) is the only way an effect with a `wall` part reaches its end while held, so it sets `kept: true` on the part before `endPart`; `endPart` then keeps the walls and deletes only their `from`. The walls become ordinary map walls that still carry `hp`, `maxHp`, `ac` and can be broken; nothing is left to dispel. An effect ended any other way before that removes them.
8. **Breaking a panel is the DM's at first; no `hitWall` action.** Nothing in the engine hits a map wall today (attacks, saves and areas address entities; objects have no Hit Points). The DM removes a destroyed panel with the existing map `wall`/`unwall` edit; the map editor and the DM's view show a panel's `hp`, `maxHp` and `ac` (the DM is sent the whole wall record). The cast's `manual` text gives AC 15, the Hit Points and the Poison and Psychic immunities. `hitWall` (an attack against a stand-in like `objectActor`) is the follow-up, named in DEBT. Why: the one new engine path in the issue, and the lead kept it out of the first build.
9. **History and patches.** A cast changes `map.walls` inside `apply()`, which history snapshots already cover (no new op); `history.js` labels are unchanged. `patch.js` diffs what each viewer is sent, so a new wall is a changed `map.walls` and goes to those who may see it.
10. **What players are sent.** `view.js` builds `walls` as `{ id, level, kind, a, b }` clipped to the hexes players know, renumbered: a panel is sent as an ordinary wall, nothing of `hp`, `ac`, `from` or its ids. A panel the party cannot see is sent only as the existing wall and vision rules send any wall (clipped to known hexes, nothing otherwise). Events: the cast event keeps its `hexes` as today's walls do; the new `wallRaised` (DM only, with the segments) is not sent to players (`view-fields.js` unchanged: map fields are not creature fields). The lasting effect itself is sent as every effect is; the `wall` part is stripped of `ids` for players (`theirFx` cleaning).
11. **Twin** (`packages/server/test/twin.js`): the cast of a panel in an unrevealed region, and a creature the push moves out of the party's sight. Two worlds, the panel in one, none in the other: every player is sent the same bytes (views, patches, events, errors, message counts, sequence numbers). A leak is an issue, not a hidden test.
12. **Map format and state version.** `hp`, `maxHp`, `ac` (whole numbers, 1 or more; `hp <= maxHp`) and `from` (text) are optional wall fields; `map.js` `lintMap` checks them and the DM's `wall` edit drops `from` (a DM-drawn wall never claims an effect). A saved game without them reads as before: **no state version bump**, no migration. A wall whose `from` names no effect in `s.effects` is kept as an ordinary wall by `migrate.js` (a game saved with the caster dead). Note in `maps-and-objects.md`.
13. **Tier.** `assist`: the engine lays and removes the wall and breaks panels; bridges, ramps and any panel not vertical, a wall that must merge with stone, the enclosed creature's save, and collapse are in the spell's remaining `manual` step.

**Jobs**

*Engine* (one PR): `packages/rules/src/engine/casting.js` (`panels`, `side`, `thick`, `layPanels`, the refusals, the push), `engine/world.js` (the cut test), `durations.js` (the `wall` part, `expire`), `map.js` (lint, `wall` edit), `content/schema.js` (a `{ "wall": { "panels": 10 } }` step: approved by the lead), `effects.js` (step run, once), `history.js` (label), `view.js` (the `ids` cleaning), `content/srd52/spells-5.js` (tier), `fixtures/sample-pack.json` and its pinned counts and hashes (BRIEF), reader goldens, `apply-terrain.test.js`, `docs/DEBT.md` (W45 (1)). Acceptance: a cast lays 10 panels that `barriers` blocks for move and sight at once; a door or a solid object in the way is refused and changes nothing; a cut creature is pushed to the chosen side, a boxed one is told to the DM; `endEffect` and Concentration loss remove every panel, undo restores the state byte for byte; at 10 minutes held the walls stay without `from`; the DM's `unwall` removes a panel and the walls of an ended effect skip it; players are sent an ordinary wall; the twin passes; `e23-replay`, `starters-built-golden`, `items-between` and the other pinned replays are unchanged.

*Client* (a later issue): `packages/client/wallaim.js` (a chain mode: tap an end, then each next end, up to 10, each snapped 10 ft from the last, a straight tap pair as the shortcut; pure functions, plus tests), `app.js` and the spell panel (a thick/thin choice, the near/far side), the map drawing (a wall that has `hp` need not look different: players see a wall). Acceptance: a chain of 10 can be laid and cast on a phone with touch at 390x844 and on desktop at 1280x800; the preview is the engine's own cut-creature list; no page errors.

**Left to the DM**: bridges, ramps and any panel that is not upright; merging with stone; the enclosed creature's Dexterity save and Reaction move; collapse of panels after one is destroyed; attacks, area damage and other spells on a panel, and removing a destroyed one (`unwall`); a panel's Hit Points after a long fight (the DM edits `hp`).

**Build notes (as built, #943)** Where the code showed the spec to be wrong or short, what was done and why:

1. **The entry's target is the placed Line** (`{ area: { shape: "line", size: 100, width: 5, height: 10, placed: true } }`), so the spell's `aim` is `area`: the dry run and the client's wall aim give it a `hex` as they give Wall of Fire. The cast does not use `aimArea`: `casting.js` `wallPlan` reads `panels`, or `layPanels` lays the straight wall through the centre of `hex` toward `toward` (absent, across the line from the caster). The cast catches no creature (`targets` is empty, so a hidden creature in the line is not revealed). `level` names the level (default the caster's), `thick` (default true) and `side` (`near` default, or `far`) are as in decision 2 and 5.
2. **The work is in `casting.js` (`raiseWall`), not in a step run of `effects.js`.** `effects.js` cannot import `engine/world.js` (`world.js` imports it), and the push needs `placeCreature` and the zone `entered`. The `wall` step is therefore the entry's declaration (schema, reader, `describe`); `exec` leaves it, and `begin` gives it the once-only frame so the `manual` step is said once.
3. **The effect's part is `{ target, wall: { map, ids, kept } }`**: `map` (as the `water` part) so that an effect ending on another map leaves the walls and tells the DM. A panel's id is `<effect id>-<n>`. `durations.js` `endWall` removes the ones still standing whose `from` is this effect; `expire` sets `kept` (and only for a Concentration effect) so that `endWall` deletes `from` instead. `map.seen` keeps no memory of walls (tiles and objects only), so there is none to clear.
4. **Players**: `clipWall` already sends `{ id, level, kind, a, b }` and renumbers, so `view.js` needed only `delete q.wall` on the part (the whole record, not only `ids`). No `wallRaised` event (DEBT W73).
5. **The push** looks for the nearest free cell (within 4 cells) on the side asked for and, failing that, the other side, and says so to the DM (the plan's "either side"). A creature the caster's side does not know of does not count as occupying a cell while the landing is chosen, so where a seen creature lands never tells the players something stands there. Then (review of #944) nobody is left sharing a space: each unknown creature that shares one (with a pushed creature, or with another unknown one it was pushed onto) moves to the nearest free cell the party cannot see (out of sight of every party creature, or in a region not shown), and nothing is told but to the DM; if every free cell within 8 cells is in the party's sight it moves to the nearest and is found, as a bump finds a lurker (`reveal` and `unhide`), and the DM is told. A rider or mount is the DM's.
6. **Refusals** also cover a missing battle map, a map already holding 5000 walls, and a panel whose end is off the level's tiles. A door of any state is refused; an object in a hidden state (a secret door) stands as the wall it passes for and is allowed. A player's cast is refused for a door or solid object only if the party knows of it (shown, or known by the sight rule): a refusal for one in a place not yet shown would tell them it is there. The panel then stands through it and the DM alone is told (the simplest honest rule; the twin holds it). The DM's `wall` edit keeps `from` when it re-posts a panel in the same place with the same id (a Hit Points edit) so the effect can still take it down, and drops it for any other change. A wall may cross a map wall, as decided.
7. **Tests**: `packages/rules/test/wall-of-stone.test.js`, `map.test.js` (the wall fields), two twin scenarios in `packages/server/test/twin-worlds.test.js` ("wall of stone: ..."); `apply-terrain.test.js` now names the two lines that write a spell's walls in place (`casting.js` `raiseWall`, `durations.js` `endWall`); the sample pack gained Stone Screen (a `wall` step), which moved the hashes in `homebrew-subclass.test.js`, the spell counts in `dryrun.test.js`, `hb-cli.test.js` and `scripts/smoke/homebrew.mjs`, and the reader golden gained its reading. No state version change.


**Build notes (hitWall, amendment to decision 8, #976, DEBT W72).** Decision 8 left breaking a panel to the DM. This adds the `hitWall` action; nothing else of C2 changes.

1. **The action** is `{ type: 'hitWall', actor, at: { x, y }, level?, attack, wall? }`. `at` is a point in feet on the actor's level (or `level`), as a client already names a point for Stone Shape. The engine takes the map wall of kind `wall` whose segment passes nearest `at`, within 2.5 feet (`HIT_ON`; a tie goes to the first in the map's list). Undiscovered secret doors stand as the walls they pass for (`wallSegments`), so they are picked too and are ordinary walls here. A player never names a wall id: `wall` is the DM's alone, and a player who sends it is refused with one fixed sentence whether or not the wall exists. For a player, only walls the party is sent count (`aimWall`'s clip: a stretch of wall no sent hex is near), so a wall the party does not know of and a point on no wall are both "No such wall." `attack` is the id of one of the attacker's attack records (`e.attacks`), as in `attack` ("Unknown attack." otherwise; there is no default, as `attack` has none), or of a creature's own action whose first step is a weapon attack roll (`def.effects[0].attack`, a melee or ranged `kind: weapon` with a numeric `bonus`): its `onHit` damage steps with no `when` tag are the damage, the rest is told to the DM in a `manual` event and not applied. A Multiattack is not an attack: its parts are.
2. **What it costs** is what one `attack` costs: in a fight, on the actor's turn, one attack of the Attack action, of Extra Attack, of a Multiattack pool, of Flurry of Blows or a Bonus Action attack (`fromPool`, the budget's `bonusAttacks`, `need`); a creature's own action costs what `act` costs it (its time, its pool, its recharge and uses). Outside a fight the attack is made at once and spends nothing: a wall is no foe, so no fight starts (settled here: `attack` at a creature starts one, and a wall has no side). Refused before anything changes: the actor cannot attack now (the refusals of `attack`: down, `able`, no hands, a familiar, Confusion's one target, not its turn, no action left); no wall within 2.5 feet of `at`; the wall out of reach (melee: the attack's `reach`; ranged: its long `range`; measured from the nearest cell of the actor's space to the nearest point of the segment, as `aimWall` measures a point). A blow at a wall shows nobody's place (`attack` shows where both stand, since the fight is theirs): a creature in a region the party has not seen stays there, found by the twin. Nothing else on the way is checked (a second wall between them, cover): the DM's. Brutal Strike, Cunning Strike, on-hit choices and the Unarmed Strike's options are refused as fields of an attack at a creature.
3. **A panel** (a wall record with `hp` and `ac`) is attacked by a stand-in built like `objectActor` (`world.js` `wallActor`: Poison and Psychic immunity, which are the spell's words, and nothing else). The roll is `1d20 + bonus` against the wall's `ac`; the attacker's own Advantage, Disadvantage and bonuses apply (`modifiers`, long range, a Blinded attacker), and no condition, cover or trait of a target does, since there is none. A natural 20 or the attack's `critOn` hits and is a critical hit; a natural 1 misses. A hit rolls damage as the attack does (critical dice doubled, `dealt` adds from features) and each part of Poison or Psychic does nothing; the rest lowers `hp`. A miss changes nothing but the dice. At 0 the wall is removed by the map's `unwall` edit (`editMap`), so undo, the map's lint and the lasting effect's `endPart` (which skips ids no longer on the map) work as for the DM's own removal. The lowering of `hp` replaces the wall's record in a new `map.walls` array (never a write in place), because `apply()` keeps the terrain by reference for its restore copy unless the action is in `TERRAIN_ACTIONS` (`engine.js`, not edited here): `apply-terrain.test.js` lists `hitWall` with `water` as copy-on-write. The effect stays while other panels stand; nothing collapses (the DM's, as before). Reactions of a target (Shield) and a Bardic Inspiration die the attacker may spend (`rescue`) are as for any attack roll of the attacker; a Sanctuary ward is not asked.
4. **Any other wall** (no `hp`): the roll is made against nothing and damage is rolled; both are reported, and the DM gets a partial `manual` event with the totals to judge it. Nothing in the map changes. The `attack` event carries no `hit`.
5. **What players are sent.** One `attack` event, `target: null`, `wall: true` (`ac` is never sent: the view deletes it when the target is not one of theirs), and for a panel a `note` of the damage dealt; a creature the party does not know of sends nothing of itself (every event names it as `actor` or `id`, and `view.js` drops those). The removal of a wall they see is an ordinary change of `walls`, and the `mapEdit` event as the DM's removal sends it. A panel's `hp` and `ac` are never sent. Whether a wall is a panel shows by the outcome (a hit takes damage, or the DM is asked): accepted. A wall the party does not know of cannot be the nearest wall for a player's `at`, so a player's point near one is refused as no wall or picks a known wall, as if it were not there.
6. **Not touched:** the state version (no new field: `hp` is on the wall already), `engine.js` (the handler is a spread of `attacks.js`), `view.js` and the client (the attack's line with no target is the client's to draw: a follow-up if it needs one).
7. **Tests:** `packages/rules/test/hit-wall.test.js`; a twin in `packages/server/test/twin-worlds.test.js` where a creature the party does not know of breaks a panel the party cannot see, and one it can; the payload in `apply-terrain.test.js`.
8. **What an attack at a wall leaves out, settled (#989, DEBT W84 (2)).** Built: (a) the DM's `adv` is taken as `attack` and `act` take it (`attacks.js` `granted`; a player's is refused as there) and read by `strikeWall` through `rolls.js` `grantNow`, since it builds its own list, not `rollMode`'s; (b) Underwater Combat's Impeded Weapons, shared with `rollMode` as `rolls.js` `underwaterWeapon`: a melee weapon attack by a submerged attacker with no Swim Speed and no Piercing damage has Disadvantage; a ranged one by a submerged attacker misses automatically beyond normal range and has Disadvantage within it (a wall is under nothing, so only the attacker is judged); spell attacks and Unarmed Strikes are not weapon attacks; (c) Total Cover: if another segment that blocks sight on the level (a wall, a shut door, an object) crosses the line from the attacker's nearest cell centre to the nearest point of the struck segment, the action is refused before anything is spent, "Another wall is in the way." (`world.js` `pickWall`); the struck segment and one that only touches the line's end do not count. Half and three-quarters cover from creatures are not applied to a wall. One gap of the cover check is DEBT W86 (a): a player may be refused by a wall between that the party is not sent, which tells them it is there. A sight-blocking object that fills a hex with no segment is cover too (#1003, W86 (b)): it counts when the line from the attacker's nearest cell centre to the nearest point of the struck segment passes through its hex, not merely a corner of it; the attacker's own hexes and the struck wall's do not. A player counts only an object it is sent (`objectShown` or `objectKnown`, as the walls are limited), so an object the party does not know of never refuses a player's attack, and the DM is refused by any: the same narrow case as W86 (a), where the DM is to judge a hidden thing by hand. Right as built, no code: Sneak Attack (SRD: "extra damage to one creature you hit"; a wall is not a creature), Rage renewal (SRD: "Make an attack roll against an enemy"; a wall is not an enemy) and the Sanctuary ask (SRD: "any creature who targets the warded creature"; nobody is warded).
9. **Total Cover the party is not sent (#1006, DEBT W86 (a) and the hidden-object half of (b)).** `pickWall` judges a player's attack in two passes. (i) A barrier the party is sent crosses the line: a sent piece of a sight-blocking segment (clipped to the sent hexes, as the struck one is) or a sight-blocking hex-filling object it knows of (`objectShown`/`objectKnown`). That is refused, "Another wall is in the way.", as before. (ii) Otherwise, if any barrier or object it is not sent crosses the line, the attack is not refused (a refusal costs nothing, so a player could probe for the thing; the creature finds it by trying, as `movement.js` `bumped`): `pickWall` returns `stopped: true` and `by` (text for the DM), and `hitWall` takes what the attack costs as always (budget, Extra Attack, loading, reactions to the attacker) and calls no `strikeWall`: nothing is rolled and the remembered wall takes nothing. Everyone is sent one `note` of fixed words, "`<name>`'s attack is stopped by something in the way.", naming no wall, object, id or kind; the DM alone gets a `partial` `manual` event naming what stopped it. The unseen thing is not made seen or remembered. A stopped attack is not an attack roll, so it ends neither a Sanctuary ward nor hiding (the SRD ends Sanctuary when the warded creature "makes an attack roll", and Invisible from Hide when you make an attack roll); pinned in `hitwall-unseen.test.js`. The DM is refused by every barrier, as before. Outside a fight it is the same with no budget. Tests: `packages/rules/test/hitwall-unseen.test.js`; a twin in `twin-worlds.test.js` (an unseen wall in one world, an unseen secret door in the other).

#### Build notes: manual spells C3, spell-laid glyphs (amendment, #786, #951)

Spec only; no code. **Glyph of Warding** (level 3) and **Symbol** (level 7) go from manual to **assist** once built. Settles DEBT W54 (2) for the glyph part of Find Traps. SRD text: `reference/srd52/srd52-flow.txt` (Glyph of Warding 27530, Symbol 31311). Both are one idea: an object on the map that waits, is hidden, goes off when something steps near it or opens its container, and then does something. The map already has that (the pit trap: `objects.js`, `movement.js` `trip`, `world.js` `findable`); what it lacks is an object whose effect, DC and trigger are chosen at the cast, not written in a definition.

**Decisions**

1. **A glyph is a map object of one new generic definition, `glyph`** (`content/srd52/objects.js`, source Hextable, `kind: thing`, `magic: true` so Magic Resistance helps the save as it does for the Fire-Casting Statue, #927). States `hidden` (`hidden: true`), `found`, `spent`; `find: { to: 'found' }`. Its instance carries `dc: { find, save }` (the spell save DC for both: the SRD's Perception DC) and a new optional field `glyph: { fx, on, feet?, types?, within?, from }`. `dc` is already an instance field: `findDC` and `objectEffects` read `o.dc.find` and `o.dc.save` before the definition's. Why: a second object kind per effect, DC and trigger would be some thirty definitions; the instance already may override the numbers, so only the effect needs a home, and that home is decision 3.
2. **The 10-foot size is cells, one object each.** Hexes are 5 ft, so a glyph "no larger than 10 feet in diameter" is up to 7 objects (a cell and its six neighbours; on squares up to 4, a 2 by 2 block), all sharing one `glyph.fx`. The cast names `at` (a cell within reach: Touch, 5 feet) and `cells` (1 to 7, each touching the first). The first to go off spends the effect and sets the others `spent`. Why: objects stand on one cell (`map.js` lint: `at`); a footprint for an object would touch the map format, the view and the editor for one pair of spells.
3. **The effect lives on a lasting effect, not on the object.** The cast starts one (`durations.js` `startEffect`, no Concentration, `lasts: 'until dispelled'`, `until: null`: the SRD's duration) with one part `{ target: <caster>, glyph: { map, ids } }`, as Wall of Stone's `wall` part keeps its ids. `fx.glyph` holds what the cast chose, frozen then: `{ kind: 'rune' | 'symbol', steps, src: { dc, name, level, caster }, area }`. The object's `glyph.fx` names it. Why: `src` and the steps must outlive the caster (a dead caster's glyph still goes off); a lasting effect is what Dispel Magic, `endEffect`, undo, saving and parked places already carry; and the zone of decision 7 can be started on this same effect.
4. **What the cast refuses, before anything is spent** (`fail`, so nothing changes): not Touch range of the cell; a cell off the map or with no ground; a cell holding a door (a creature standing on the cell is allowed); a closable container that is not a map object of a def with a `use` named `open` (a chest; a book exists only as an item, see 5); Symbol's `choice` missing or not one of the six. A glyph inside a container is also a `glyph` object, on the container's cell, with `within: <container id>` and no `cells`; it stands where the container stands. Why: "within an object" needs a closable thing the engine knows, and the engine knows map objects; a book or a chest carried on a sheet is not on the map, so it is the DM's (`manual` line, no object made).
5. **Broken by moving:** "moved more than 10 feet from where you cast" is `glyph.from`, the cast point. The engine moves a map object only through the DM's `mapEdit` (`world.js` `editMap`), so `editMap` ends every glyph whose container or cell is now more than 10 ft from `from` (`endEffect`, the DM told with a `manual` line, no trigger). Anything else that "moves the surface" (a collapse, Stone Shape cutting the floor, a creature carried off) is the DM's. Why: one place to check, and the one that exists.
6. **Triggers the engine plays; the rest stay the DM's.** `on: 'enter'` (stepping on or touching a surface glyph), `on: 'near'` with `feet` (5 to 30, a multiple of 5: approaching within a distance), `on: 'use'` (opening the container: the `open` use of `features.js` `use`). `glyph.types`, a list of creature types, restricts who sets it off (`creatureType`, `movement.js`; a creature whose type the engine cannot tell is left alone and the DM is told, as `shellSeen`/Magic Circle do) and `who: 'foes'` (default `any`) spares the caster's own side, as a zone's `spare` does. The DM's: seeing the glyph, a password, "removing another object covering it", types beyond the SRD's list, and anything that does not walk a creature there (below). The DM silences a glyph with the existing `setObject` action (to `spent`), which also ends its effect (`setObject` in `dm.js` is the DM's one tool; the engine job makes it end `fx` when it is a glyph). Why: those three are what `trip` and `use` already see; "seeing" and "password" need a creature's eyes and speech.
7. **Where the code makes this harder than it looks (triggers).** (a) `trip` fires only from a walking step (`movement.js`); a creature pushed, pulled, teleported or dragged onto a glyph is not run through it. The pit trap already answers this with a partial `manual` event, "Whether it goes off is the DM's call" (`pullAlong`, and the same in `resolve.js` push); a glyph does the same, and the event must be sent to the DM only. (b) `trip` returns at once for a creature off the ground, so a flyer never sets off a `near` glyph, which the SRD would. This is left to the DM; the engine says so in the cast's text. (c) A `trip` that fires ends the creature's movement there; it is the existing rule for a trap, kept. (d) `trip` and the party's path-finding (`hazards`, `peril`, `notice`, the monsters' own avoidance in `moveOptions`) all read `def.triggers` with `effects`. If the glyph definition had none, monsters would walk over it unaware but so would a party that found it, with no warning. So the definition has `enter` and `near` triggers (`from: ['hidden','found']`, `to: 'spent'`) whose `effects` hold one placeholder `manual` step; `trip` sees `o.glyph` and runs the effect of decision 3 instead, taking `feet` from the instance (a small change to the `find` of `trip`). A glyph the party has found is then avoided by path-finding like any known trap, and one it has not is not. A lair's monsters "never step on its traps" (`moveOptions`): an enemy's own glyph is kept off the AI's path the same way, a party's glyph is not.
8. **Explosive Rune: the engine does all of it.** The steps are the vocabulary's own `save` (Dexterity, the spell DC) with `damage` `5d8` of the chosen type (acid, cold, fire, lightning, thunder: the cast's `choice: { of: 'damageType', from: [those five] }`, which exists) and half on a success, for every creature in a 20-foot-radius Sphere centred on the glyph. Higher slots add `1d8` a level over 3 and are read at the cast (`higher` as for Fireball), frozen in `fx.glyph.steps`. The creatures are found as a Fireball cast finds them (`world.js` `areaTargets`, which honours total cover and height), not by `trip`'s flat `t.area` test (it ignores a sphere's height and a wall in between). The effect ends (`endEffect`, "triggered") when it goes off. Why: it is a trap with a spell's numbers; nothing in it is new.
9. **Spell Glyph stays the DM's.** The cast may name `stored`: a spell id of level at most the slot's whose target is a creature or an area. The engine checks that and records the name; when the glyph goes off it hands the DM one `manual` event naming the stored spell, the triggering creature and the caster's saved DC. The slot for the stored spell is the DM's too (the SRD says it is cast "as part of creating the glyph": the lead should rule on whether it costs a second slot, below). Why: casting from a lasting effect has no caster to run `cast` for (dead, away, no slot, Concentration to hold for the spell's "full duration"); that is a larger mechanism than this wave, and the entry's `manual` step already hands the DM everything.
10. **Symbol: a zone started by the trigger, on the same effect.** When the glyph goes off, the effect is not ended: `fx.until` is set to 10 minutes on (`{ clock }`, or `{ enc, round }` in a fight, as `startEffect` does) and `zones.js` `startZone` is called on it with `def: { on: ['enter','turnEnd'], once: 'turn', atCast: true }`, `area: { shape: 'sphere', size: 60 }`, `origin` the glyph cell at its height, `hexes` laid out by the same area code as a cast, and the steps and `src` of decision 3. `atCast` makes everyone already inside targeted at once, and appearing counts as that creature's go of the turn (`startZone` sets `last`): the SRD's "targeted only once per turn". `entered` and `turnInZones` do the rest, with no new zone code. A zone already carries a creature that enters later by any means, which a flat trigger would not. The six effects are the spell's `choice` (a new `CHOICES` kind `symbol`, six values: **an engine and schema change**, approved by the lead) and steps with `ifChoice` as Control Water's are. Why: it is what the SRD says (a Sphere that lasts and catches creatures entering or ending a turn there) and it is already the engine's idea.
11. **Where the code makes Symbol harder than it looks.** (a) A zone's steps put whatever they give a creature on the zone's own effect, which lasts as long as the effect (`zones.js` header); Symbol's conditions are 1 minute (Discord, Fear, Pain, Stunning) or 10 (Sleep), the effect 10. Left alone, Stunned would last 10 minutes. So a Symbol's condition is put on a **child lasting effect per target** (`startEffect` with the condition's own length, source the caster), the way a spell cast at a creature does; this is the one new path in `zones.js`/`effects.js` and has its own test. (b) `startZone` expects a holder creature; the caster may be dead or on another map. `src.caster` names it and `holder` is the glyph's own cell: the effect `source` stays the caster id, and an unknown or missing caster is a name only. (c) The effect's `lasts` text and `until` are set at the trigger: an effect whose `until` is null is never swept by the clock, so the trigger must set it. (d) `terrain.light` of a spell makes the sphere Bright Light with Dim beyond; Symbol's is Dim throughout. The Dim Light is left to the DM (`manual` line), or a map light if the lead wants `lights.js` used (below). (e) The zone and its child effects are saved state (`fx.zone`, parts) and `view.js` sends effects: see 13. (f) Fear's "move at least 30 feet away", Discord's talk, Sleep's waking on damage or a shake are `manual` lines (the vocabulary has no such condition end).
12. **The cost and the casting time.** `costly: true` already says the spell's Material component has a cost; the engine charges no gold for any spell (`casting.js` reads `costly` only for Subtle Spell and Counterspell). The diamond (200 gp, 1,000 gp, consumed) is the DM's: the cast's `manual` line names the cost and the DM takes the stone from the caster. Why: the diamond is an item with a price, and nothing checks a spell component against a sheet; making one that does is larger than the glyphs. The long casting (`time: 'hour'`, `'minute'`) already refuses in a fight (`casting.js`: "takes longer than a turn to cast"); the engine job checks whether the cast advances `s.clock` by that time and, if not, does so (as a rest does, `rests.js`) so the 10-minute and until-triggered clocks are right.
13. **What players are sent (the hard rule).** A glyph the party does not know of must be indistinguishable from a bare cell: views, patches, events, errors, message counts, sequence numbers. What guards that today, and what must be added. (a) **The object:** `view.js` drops an object in a hidden state and sends only `id, def, level, at, state, edge, seg, name, key`, so `glyph` and `dc` never leave, and a `found` glyph is sent as the definition's name ("Glyph") and nothing of its effect or DC. Unchanged. (b) **The lasting effect: this is the new leak.** `view.js` sends every lasting effect (`theirFx`). An effect with a `glyph` part, whose caster is visible (a monster that cast it in sight), would appear in the list and say a glyph exists. So `view.js` and `view-fields.js` withhold an effect with a `glyph` part from a player unless the party knows of one of the glyph's objects (state not `hidden`), and the part is stripped to nothing for those who may see it (the `wall` part's `q.wall` is deleted as C2 does). After the trigger, a Symbol's zone effect is sent as a zone is. (c) **Events:** `triggered`, `noticed` and `object` events carry an object id and `view.js` sends them only for an object in the view (`sm.doc`), so a hidden glyph's `triggered` event is dropped for players while what the effect does (a save, damage, a condition) is told as the pit trap's is: that is the trigger, and "until it is noticed or triggered" allows it. The cast event of a visible caster is told as any cast is; it must carry no cell, object id or choice (`wallRaised` is not sent either, W73). (d) **Errors:** `aimObject` already answers "No such object." for an unknown one, so Dispel Magic aimed at a hidden glyph tells nothing. (e) **Find Traps** (`sense: traps`, `world.js`) is the DM's list; a glyph counts as the SRD says it does ("would sense the Alarm or Glyph of Warding spell"): it is a trap with effects, and the DM is told it is a "danger the engine cannot name" until found. W54 (2) is struck. (f) **The caster's own side knows its glyphs:** a glyph a party creature inscribes starts `found`, not `hidden`; one the DM or a monster inscribes starts `hidden`. (g) **Search and notice:** `features.js` `search` rolls once and then filters (`findDC`), so the dice do not depend on a glyph; a glyph with `dc.find` over the roll leaves no trace, and `notice` (`passiveFind`) compares passive Perception with that DC as it does for any hidden thing, so a pass-by notice is the one allowed difference.
14. **Dispelling.** The effect is a lasting effect, so `endEffect` (the DM's) and ending it by any path (`endPart`, a `glyph` part: removes every object in `ids` still standing) work from the start. Dispel Magic: `rolls.js` `dispel` finds spells with a part on a *creature*. Aimed at a found glyph object (`target.object`, as Knock, `aimObject`) it is made to end the glyph's effect by its level, with the ability check above 3 as for any spell: a small change to `dispel` (the entry's target gains `object`, **a schema amendment**). A hidden glyph cannot be aimed at. An effect ended by a saved game without its object, or an object without its effect (a caster's effect removed by the DM), is made `spent` by `migrate.js` and the DM told.
15. **State shape.** Optional additions: the object's `glyph` field, the effect's `glyph` part and `fx.glyph`, a Symbol's zone later. A saved game without them reads as before: **no state version bump, no migration** beyond decision 14's repair. `map.js` `lintMap` checks the field (`on` in the three, `feet` 5 to 30, `types` valid creature types, `fx` a string); the DM's `object` edit drops `glyph` on any object it re-posts (a DM-drawn object never claims an effect), as `wall` drops `from`.
16. **Tier.** Glyph of Warding: **assist**; the Explosive Rune is the engine's; Spell Glyph, the diamond, seeing, a password, a covering object, a surface that moves, a book or carried chest, and a flyer's approach are in its remaining `manual` step. Symbol: **assist**; the trigger and the six saves and conditions with lengths are the engine's; Dim Light, Fear's flight, Sleep's waking and Discord's talk are `manual` lines. History labels: no new action type, so `history.js` is unchanged.

**Twin scenarios** (`packages/server/test/twin-worlds.test.js` form; the hidden case varies itself, as the brief says): (1) a hostile NPC's hidden glyph on a cell the party walks beside, its DC above passive Perception, against the same map with none: the party is sent the same bytes; (2) the party's `search` fails against the glyph, in both worlds, with the same dice; (3) a glyph in a chest, `types` that exclude the party, the party opens it, both worlds; (4) the glyph with a visible caster whose lasting effect would list it: both worlds, the effect list the same (decision 13b); (5) a creature pushed onto the glyph: the DM alone gets the `manual` event; (6) Symbol after its trigger with a hidden creature in the Sphere at the trigger and another walking in later, as C1's twin does; (7) Dispel Magic aimed at the glyph's cell by a player gets "No such object." in both worlds.

**Jobs**

*Engine 1, Glyph of Warding, `inscribe` and the rune* (one PR, about 450 lines): new `engine/glyphs.js` (above `resolve.js`, below `movement.js`: `inscribe`, `glyphFires`, `goOff`, ending the object set), `engine/casting.js` (the cast's `glyph` aim and `cells`, `choice`, `stored`, the refusals), `engine/movement.js` (`trip` reads `o.glyph`; the DM's `manual` for a forced move), `engine/features.js` (`use` of a container with a `within` glyph), `engine/dm.js` (`setObject` ends the effect; the `editMap` break), `durations.js` (the `glyph` part, `endPart`), `map.js` (lint), `view.js` and `view-fields.js` (decision 13b), `content/schema.js` (a `{ glyph: 'rune' }` step as the entry's declaration, approved by the lead), `content/srd52/objects.js` (`glyph`), `spells-3.js` (tier), `reader.js` and goldens, the sample pack's spell and its pinned counts and hashes (BRIEF), `apply-terrain.test.js`, `docs/DEBT.md` (W54 (2)). Acceptance: a cast on a cell makes the objects and the effect and spends the slot; a party glyph starts `found`, a DM's `hidden`; stepping on it (or coming within its `feet`, or opening its container) sets off one rune for every creature in the sphere, and ends it; `types` and `who` filter; a forced move hands the DM a `manual` event and does not fire; moving the container with `mapEdit` ends it; undo restores the state byte for byte; the twins 1 to 5 pass; `e23-replay`, `starters-built-golden`, `items-between` and the pinned replays are unchanged.

*Engine 2, Symbol and dispelling* (about 350 lines): `engine/glyphs.js` (`goOff` for `symbol`), `zones.js` (the start of a zone on an existing effect, child effects for the condition lengths), `content/schema.js` (`CHOICES.symbol`, `Dispel` target `object`), `rolls.js` `dispel`, `spells-7.js` and `spells-3.js` (Dispel Magic's target), the sample pack, reader goldens, and tests: each of the six effects, Concentration not required, a creature entering later, once per turn, the Stunned minute ending before the zone, a dead caster, Dispel Magic at a found glyph. Acceptance: twins 6 and 7 pass; a Symbol left a day then triggered runs its zone for exactly 10 minutes.

*Client* (a later issue): `packages/client` spell panel for the cast (the cell or cells, the trigger, its distance, the type filter, the effect or damage type, the stored spell) and the map's mark for a found glyph. Acceptance: laid and set off on a phone at 390x844 and a desktop at 1280x800; a hidden glyph's cell is drawn as any cell; no page errors.

**Left to the DM**: seeing and password triggers, removing a covering object, a book or carried chest, a surface that moves or is destroyed, a flyer's approach, a creature moved onto a glyph by force, the stored spell of a Spell Glyph and its slot, the diamond's cost and consuming it, Symbol's Dim Light, Fear's flight, Sleep's waking and Discord's speech.

**Open questions for the lead**: (1) does Spell Glyph's stored spell cost a second slot? (2) is Symbol's Dim Light worth a map light from `lights.js`? (3) should a glyph's 10 feet be up to 7 cell-objects, or one object with a footprint? (4) a party's own glyph visible to the whole party at once (the caster's side knows), or only to its caster's player?

**The lead's answers (V032)**: (1) **Yes.** The stored spell is cast as part of creating the glyph, so its slot is spent then: the cast names `stored` and `storedSlot` (at least the stored spell's level), the engine refuses without such a slot and spends it with the glyph's; the stored spell's effect when the glyph goes off stays the DM's (decision 9). (2) **No map light for now**: Symbol's Dim Light is a `manual` line; a map light is a DEBT line for the client job. (3) **Up to 7 cell-objects**, as decision 2. (4) **The whole party**: a glyph a party creature inscribes starts `found`, so every party player sees it (decision 13f). The schema additions named here (a `glyph` step, `CHOICES.symbol`, Dispel Magic's `object` target) are approved for the two engine jobs.

**Build notes (as built, #953)**: Engine 1 is built; where the code showed the spec short, this is what was done.
1. **The cast's fields**: `at` (the first cell), `cells` (up to six *more* cells, each touching `at`; on squares up to three more inside one 2 by 2 block), or `within` (a container's id, never with `at`); `on` ('enter' by default, 'near' with `feet` 5 to 30 in fives, 'use' for a container, which is the only trigger a container has); `types`, `who`, `stored` and `storedSlot`. All checked in `planGlyph` before anything is spent. A glyph is made only outside a fight (the spell's hour), as for any long cast.
2. **The step**: `{ glyph: 'rune' }` declares the spell (aimed at its caster, within Touch, `until dispelled`, no Concentration, a `choice` of a damage type with a `from` list); it does nothing when steps run. The Explosive Rune's steps are built by the engine from the cast (5d8, plus the spell's `higher.slot.damage` for each level over its own) and frozen in `fx.glyph.steps`, so they are not a data step a pack could change.
3. **The clock is not advanced** by the hour of casting (no long cast advances it today, and a visible clock jump would tell the players a hidden glyph was made). DEBT W75.
4. **A triggered glyph leaves `spent` marks**; an effect that ends any other way (dispelled, broken, ended by the DM) takes the objects not yet spent off the map (`durations.js` `endPart`, `ON.endGlyph`). The DM's `setObject` to `spent` ends the effect and leaves that one mark.
5. **The caster's side decides the starting state**: a creature whose side is `party` makes `found` glyphs, any other makes `hidden`, whoever sends the cast.
6. **Monsters keep off every glyph cell**, found or hidden, party's or not: `moveOptions` (`world.js`, outside this job) reads the definition's `enter` trigger for any non-party creature, as it does for a pit. The spec's "a party's glyph is not kept off the AI's path" is not built. DEBT W75.
7. **Path-finding for a found `near` glyph** sees the definition's 5 feet, not the instance's `feet` (`peril`, `world.js`). The trigger itself uses the instance's. DEBT W75.
8. **A forced move or a teleport onto a glyph** is already a DM-only `manual` event (the pit trap's, `pullAlong` and `resolve.js`), so no new code was needed; it says "dragged onto" or "teleported onto" even for a `near` or `use` glyph.
9. **Events**: the cast event carries no `choice`. The effect list is the leak decision 13b guards (`view.js` `glyphKnown`: some object of the effect is not `hidden`); the `effectStart` and `effectEnd` events of a glyph are sent only where the caster is of the party, as any effect's are. A hidden glyph of a party caster (the DM set it so) is therefore told by those two events; twin 4 plays the list, not these two (DEBT W75).
10. **`migrate.js` is not touched** (outside the job): decision 14's repair is not built. A glyph whose effect is gone is made `spent` and the DM told when something sets it off (`goesOff`); an effect whose objects are gone ends at the next `mapEdit` (`glyphsBroken`). **Covered (#1006, DEBT W75 (4)):** the load-time repair adds nothing a player could notice beyond those two, so decision 14's repair is struck and will not be built.
11. **Also touched outside the issue's list**, each a few lines and needed: `effects.js` (the `glyph` kind: its description and its no-op), `content/dryrun.js` (the dummy fight is over before a long cast; `at` for a glyph) and `AGENTS.md`, `docs/DESIGN.md`, `docs/ROADMAP.md` (the guides test: the new module, 26 objects).

**Build notes (as built, #957)**: Engine 2 is built; where the code showed the spec short, this is what was done.
1. **The step and the choice**: `{ glyph: 'symbol' }` declares Symbol (a `choice` of `symbol`, `CHOICES.symbol`, no `from`); `{ glyph: 'rune' }` keeps its damage-type choice. The six effects' steps are built by the engine from the choice (`SYMBOL` in `engine/glyphs.js`) and frozen in `fx.glyph.steps` with `kind: 'symbol'`, `effect` and, for the five conditions, `lasts` (`1 minute`, Sleep `10 minutes`): they are not data steps, as the rune's are not. `stored` (Spell Glyph) is refused for Symbol.
2. **When it goes off** (`startSymbol`): the marks are spent as the rune's are, but the effect is kept: `lasts` becomes `10 minutes` and `until` is `{ clock }` or, in a fight, `{ enc, round }` ten minutes on from that moment; `startZone` runs on the same effect with `on: ['enter', 'turnEnd']`, `once: 'turn'`, `atCast`, a 60-foot Sphere laid out by `aimArea` from the glyph's cell and height, and the creatures it finds are targeted at once with one shared roll. A Symbol left a day is timed from the trigger. If the Sphere cannot be laid out the effect ends and the DM runs it (a `manual` line). One `manual` line says the Sphere went off and that its Dim Light is the DM's (V032).
3. **What a failed save puts on a creature** goes on a **child lasting effect** of its own length: the zone's `src.child` (`{ lasts, level, spell, source }`) makes `rolls.js` `condition` and `modifier` start one (`kid`, `durations.js` `startEffect` with `here`, timed by the fight in play whoever the caster is) the first time something is put on that creature in that run, and the later things of the run (Discord's two modifiers) share it. The child carries `spell: 'symbol'` and the cast's level, so Dispel Magic at the creature ends it by the usual rule. Death has no child (damage lingers nowhere).
4. **A caster who is gone**: the zone's steps run with the caster as actor while the caster exists and with the glyph's spent mark as the stand-in (`src.object`, as a trap's steps run) when not; `zones.js` `fire` does the same for a creature that enters later. A dead caster still has an entity and runs as itself. DEBT W76 (4).
5. **Hidden creatures in the Sphere** are not revealed when it goes off (the rune's `reveal` is not copied): twin 9 would otherwise tell the players one is there. The effect still works on them and only the DM is told. A child effect's `effectStart` and `effectEnd` carry `kid: true`, and `view.js` sends them, and the effect itself, only where the party knows of a creature the effect is on (twin 9 failed on both before this).
6. **Dispel Magic at a glyph**: the entry's target is `{ creature: { count: 1 }, object: {} }` (the linter lets only a spell with a `dispel` step name both; `spellProfile` says `orObject`), the cast names `object` or a creature, never both, and `aimObject` takes a `what` of `'glyph'`: the object must be one the party knows of (`objectOf`: a hidden glyph, a spent mark and an id that names nothing are all "No such object." to a player; the DM may aim at any unspent glyph), within range, in a clear line, the caster not Blinded. `rolls.js` `dispel` ends the glyph's effect by its level (`fx.level`: the slot it was cast with) with the ability check above the slot, and the objects come off the map as for any ended glyph. Twin 10.
7. **Also touched outside the issue's list**, each a few lines: `effects.js` (`spellProfile` for the two-kind target, the symbol's description), `content/reader.js` (the words of the symbol choice and step, the Dispel Magic target), `content/dryrun.js` (a symbol's choice) and `engine/world.js` (`aimObject`'s `what`).
8. **Shared rolls**: the Sphere's roll at the trigger is always shared (also the rune's), so a hidden creature caught or not never changes the dice players see (twin 11). A lasting effect timed by rounds in a fight records whose turn it began on (`until.turn`, #993) and ends at the start of that creature's turn in round now+N, whoever made it (an effect with no `turn`, saved before, ends at its source's turn as it did; `roundStarted` still ends one whose turn-taker left the fight; players are never sent `turn`; a cast that lands first and then starts the fight, `strikeFirst` 'casts' or 'all', is made before the fight exists, so it is timed by the world clock and has no `turn`), and a running Sphere whose objects are spent is ended by the DM: DEBT W76 (8).
9. **Left**: DEBT W76. Not done: a sample-pack Symbol (the `glyph` step kind is already in it; a new value of it moves no pinned count), and `migrate.js`'s repair (W75).
10. **Who knows a glyph** (#984, W75 (2)): a glyph (Glyph of Warding, Symbol) is known by the side it was cast for (`fx.glyph.src.side`, kept when its caster is gone) and, for the party, once found (its object's state is no longer `hidden`). A party cast is `found` at once; a monster's or the DM's is `hidden`. `moveOptions` keeps a creature off a glyph cell only when it knows it: the caster's side, or the party and the glyph not `hidden`. So the AI walks a monster onto the party's glyph and it goes off by its own `enter` trigger. A monster never learns of a party glyph by itself (there is no monster search): the DM steers it if one would have spotted it (DEBT W75 (9)). Other traps keep the old rule, and so does a DM-placed glyph object with no `glyph` record or no effect: the party knows it once it is not `hidden`, everyone else always.
11. **`peril`** (#984, W75 (3)) reads a glyph's own `on` and `feet` (the cast's), not the definition's 5 feet; a glyph that goes off by `use` is no hazard of the ground.

#### Build notes: manual spells C4, Teleportation Circle (amendment, #786, #955)

Spec only; no code. **Teleportation Circle** (level 5, `manual`) goes to **assist** once built, which plays the first, simplest reading of `docs/specs/travel.md` Decision 9 (its "Teleportation Circle" paragraph) and amends it where the code (read 29 November) disagrees: the `travel` step, `s.world.sigils` and the `teleportation-circle` object are not built, so this note says how. SRD text: `reference/srd52/srd52-flow.txt` 31564 (Teleportation Circle); the circle is a **5-foot radius** (the issue's "10-foot" is the diameter) and the spell is 1 minute, 10 feet, 50 gp of inks consumed, 1 round. Teleport, Plane Shift and Word of Recall are not this job.

**What the code already does** (so the job stays small): a party **can** be split across places today. `arrive` (`engine/travel.js`) takes `ids` (the movers and their bonded creatures, `places.js` `goingWith`), parks the place left with whoever stays (`park`), and `split` ends or carries lasting effects (`places.js` `effectFate`); `goTo` moves the table's focus to a parked place; `place` puts a creature into a parked place without moving the table; `known.js` `partyAt` counts party creatures in parked records, so a place with one party member in it is known to the players. What does not exist: the cast's step into another place, a record of sigils, a way to make a creature walk into a place mid-`move`.

**Decisions**

1. **The cast lays one-way portal objects.** Like C3's glyph: a new generic definition `portal` in `content/srd52/objects.js` (source Hextable, `kind: thing`, `magic: true`), one object per cell, up to 7 (a cell and its six neighbours; squares: a 2 by 2 block) as C3 decision 2, all naming one lasting effect (`durations.js` `startEffect`, no Concentration, parts `{ target: caster, portal: { map, ids } }` as Wall of Stone's `wall` part; `fx.portal = { node, entry, src }` frozen at the cast). The portal is a gate **out**: the permanent circle at the far end opens nothing back (SRD). Why: the object, the lasting effect and the per-cell footprint are already built for walls and (C3) glyphs; Dispel Magic, `endEffect`, undo and saving come with them.
2. **A permanent circle is an entry of kind `circle` of a battle place, with a `sigil`.** The map already says so: `ENTRY_KINDS` has `circle` and `lintMap` makes it name a map object (`map.js` 219-229); `worldpack.js` copies each entry as `{ id, name, kind }` into the index (line 489). The job adds an optional `sigil` (a string of 1 to 40 runes' names, the DM's words; the pack linter checks that no two entries of one world share one) and carries it into `node.entries`; the object at the entry is the generic `teleportation-circle` definition. Why: places and entries are the atlas's addresses (`arrive` takes `entry`); a circle that is not an entry could not be arrived at. A world pack with no sigils plays as before.
3. **"Knows a sigil" is a table field, not a sheet field.** `s.world.sigils: { [creature id]: [{ node, entry }] }`, kept beside `at` and `came`, as travel.md has it. The DM gives two when the spell is learned (new DM action `sigil { who, node, entry }`, one line in `history.js` and `UNLOCKED` no), and a caster learns another by studying the circle (decision 7). Why not the sheet: a party creature's record is sent whole to players (`view-fields.js`), and a sheet field would send pack ids; the table field is withheld and each player is sent only their own creature's list in player ids (`known.js` `playerNode`/`playerEntry`). **Harder than it looks:** `worldIndex` replaces `s.world` with a copy of the new index and carries only `at` and `came` (`engine/travel.js`, `worldIndex`: `next.at`, `next.came`); `sigils` must be carried too or loading a newer pack wipes what everyone knows, and an entry the new pack lacks is dropped from the list with a DM line. `migrate.js` needs nothing: absent reads as empty.
4. **The cast.** `cast { spell, node, entry, at, cells }`. Refused before anything is spent (`fail`): in a fight (`casting.js`: "takes longer than a turn"); the caster not knowing that sigil; `node` not the destination of the sigil; no world, or the caster's own place is not a place of the world (`s.place === null`: `arrive` already says why, "Add it as a place first"); a cell off the map or with no ground or a door cell (as C3 4); not within 10 feet. The player names the destination by player ids, which `known.js` `translate` already turns (`cast` is in `PLACE_ACTIONS`): an id not given to them is "There is no such place." as for any guess. **Learning a sigil makes its place and entry known to that table** (`knowPlace`, `showPlace`'s entry rule), so the player can name it: the DM's `sigil` action does that, and so does studying. Why: otherwise the caster could not name the target without the pack's own ids.
5. **The portal's time.** 1 minute of casting must move `s.clock` by a minute (C3 decision 12 said the engine job checks that; do it once, in `casting.js`, for both). The portal's `until` is `{ clock: now + ROUND }` out of a fight (`durations.js` `ROUND`, 0.1 minute). **Harder than it looks:** nothing outside a fight advances the clock but a rest or the DM's `advanceTime`; walking does not. Left alone the portal would stay open for a whole scene, and a whole party could cross over ten minutes of play. So the portal's `until` is the clock as above and it closes when the clock reaches it (the DM's `advanceTime` or a rest, as any timed effect); the DM can `endEffect` it sooner. A crossing does not move the clock. **A fight beginning closes it** (`resolve.js` `startFight` ends a `portal` effect, "a fight began"). Open question 1 asks whether to close it after N crossings instead.
6. **Stepping in.** `trip` (`movement.js`) ends a walk on an object with a trigger; a `portal` has an `enter` trigger whose one effect step is a placeholder `manual` (as C3 decision 7d: so path-finding and `hazards` treat it as a known place of danger the party can see), and `trip` sees `o.portal` and **queues** the passage, `s.crossing = [ids]` for the end of the action; it never calls `arrive` inside the walk, because `arrive` replaces `s.map`, `s.entities` and `s.effects` (`bring`) while the walking loop still holds `e` and the old map. After the handler, `engine.js` (where `learn` and `staleCheck` already run; **this job names `engine.js`**) calls the new `engine/crossing.js` `crossOver(s, ev)`, which groups the queued creatures, finds the destination, and calls `arrive` with `ids`, `entry`, `portal: true`. `arrive` is reused whole: `goingWith` takes companions, mounts and riders (a rider cannot be left); `split` unfollows and ends grapples with those who stay; `catchUp` ticks the destination; `answerStale` already has a `portal` answer ("kept as left, the DM told"), written for this (W8). **Not walked:** a creature pushed, teleported or carried onto the portal is not run through `trip`, so it does not cross; the DM sends it with `place`. A flyer is off `trip`'s ground check: the DM's. Both get the DM-only partial event as the pit trap does.
7. **Where they arrive.** `arrive` sets the movers down by `arrivalSpots(map, count, entry)`, which uses the entry's starts then the spiral from the first start, and `spotsFor` passes the creatures already there as `taken`. For a circle it must be the cells **within 5 feet of the circle's object** ("or in the nearest unoccupied space"): the entry's `starts` are the map-maker's, so the job requires a `circle` entry to have starts around its object (lint warning, not refusal, so old maps load) and otherwise falls back to the spiral from the object's cell, not the first start. If no room: refused, nothing changed. **Harder than it looks (first visit):** `targetOf` refuses a battle node nobody has visited unless the map comes with the action ("its map must come with the action"), which the transport adds only for the DM's `loadMap`. A player's `cast` crossing must get it too, from the world pack the table already holds; and the refusal for a missing map, `CAP_TEXT` (sixteen places parked) and the stale question all differ from each other and from a cast that works. A visited and an unvisited destination, and a full and a free parked list, must give players the same bytes: refuse them as the **DM's** problem (a DM-only event and the portal simply does not take the creature this time), never as an error a player's action returns. Studying a circle (the DM's `use`, 1 minute, outside a fight) adds the sigil of an object of kind `teleportation-circle` the creature is standing beside; studying one in a place the party stands in is the only way a sigil is learned in play.
8. **The table follows the party.** Crossing by all of the party's creatures in the place in play leaves nobody behind: the destination is the place in play (`arrive` brings it) and the origin is parked with its portal, which `catchUp` ticks closed when anyone returns. A **partial crossing** (some stay) is supported as the engine stands: the table's focus goes where the crossing creatures go, `lookAround` and the events follow them, and the others are in a parked record for `goTo`. The portal's effect must **stay** with the place: `effectFate` returns `go` when every creature the effect names goes, and the caster is its source, so a caster who steps through would carry the portal off and end it ("the party moved on"). The job adds `fx.portal` to the `laid` test in `effectFate` (`places.js`) so it stays. The portal closes at its time with nobody there, and a creature the caster left behind is simply left in a parked place the DM can `goTo`: the engine does not warn them. Why this scope: the whole machinery exists; "party split across two places" is the DM's to run, not a new multi-table view.
9. **The permanent circle made by 365 days of casting: the DM's.** The engine records nothing of days. The DM adds the circle to the world pack, or at the table by `nodeAdd` and `mapEdit` of an object of the `teleportation-circle` definition, and gives it a sigil. Why: "the same location every day" needs a place, a day count and a caster to be kept for a year of play; none is.
10. **What players are sent (the hard rule).** (a) A destination the party has not visited is in nothing a player is sent: `known.js` numbers places by first knowledge, so the sigil's place becomes `plN` only when decision 4 learns it, which is the caster's own knowledge and is allowed. (b) The portal effect is a `portal` part; `view.js` `theirFx` would send it with the destination's id in `fx.portal`. As C3 13b: it is sent with `fx.portal` and the part stripped to nothing (`view-fields.js` withholds `portal` and `src`); an effect of a caster the party does not know of is withheld whole. (c) Arrival: `arrived` and `map` events are sent as they are today (W4: only where the place is known, `view.js`, the arrival line of #650), and `lookAround` shows only what is seen. **Creatures there that the party has not seen (a hidden watcher, a monster parked at the circle) shift the spiral:** the cells chosen depend on `taken`, so which cell a party creature lands in differs, but only after arrival and for things in sight; a creature **not in sight is taken as occupying** its cell and the arrival must not reveal why a cell was skipped (it does not today for `loadMap`). (d) Errors: the failures of decision 7 are DM-only events, not action errors; the refusals of decision 4 are about the caster's own knowledge. (e) A hidden `portal` object (a DM's trap-portal, a monster caster's) follows C3 13: `hidden` until found; a monster that casts it uses the same cast. (f) The caster's sigil list is sent only to its own player (`view-fields.js` field `sigils`, withheld from every other view).
11. **State shape and tier.** Optional additions: `s.world.sigils`, the `fx.portal` part, `entry.sigil`, `s.crossing` (transient: cleared by `crossOver`, never saved: it is empty between actions). A saved game without them reads as before: **no state version bump**. `s.crossing` must be asserted empty after `apply` in `apply-terrain.test.js`. **Tier: assist.** The portal, the sigil check, the crossing and the arrival are the engine's; the manual step keeps the 365 days, the ink (consumed, 50 gp: the DM takes it, as C3 12), a flyer or a forced move, another plane (the spell says the same plane: a destination in another plane is a place not in the atlas), and the DM's word on a place the engine cannot build. History: a `sigil` action label in `history.js`; `cast` is unchanged.

**Twin scenarios** (`twin-worlds.test.js` form; the hidden case varies itself): (1) the party crosses to a destination place with a hidden monster in the pack beside the circle, against the same pack with none: the party is sent the same bytes except the one cell they land in, which is in view; (2) the destination place with a first visit (map from the pack) against one already parked: the same refusal-free cast, events and sequence numbers; (3) the same with sixteen parked places against fewer (the cap): the party is sent the same bytes, the DM alone is told; (4) a monster caster's portal, hidden object, the party walks beside it, both worlds; (5) the party's `cast` naming a place id it was not given, and one it was given but whose sigil it does not know: "There is no such place." and the same refusal, in both worlds; (6) split party: the caster crosses alone and the rest stay in a place with a creature the party does not know of; the stayers' view is the same with and without it; (7) Dispel Magic aimed at a hidden portal's cell: "No such object." (C3 14).

**Jobs**

*Engine 1, the atlas side (about 250 lines):* `worldpack.js` (the `sigil` field and its uniqueness), `content/srd52/objects.js` (`teleportation-circle`, `portal`), `map.js` (lint: a circle's starts), `engine/travel.js` (`sigil` action; `worldIndex` carries `sigils`), `places.js` (`effectFate`: `fx.portal` stays), `known.js` (learning a sigil), `view.js` and `view-fields.js` (decision 10b and f), `history.js`, `docs/specs/travel.md` (the Teleportation Circle paragraph amended to this note). Acceptance: a sigil given and carried through a `worldIndex` replace; the player's own list in player ids and no one else's; a pack with duplicate sigils is refused.

*Engine 2, the cast and the crossing (about 450 lines):* `engine/casting.js` (the `portal` aim, refusals, the minute), `engine/crossing.js` (`crossOver`), `engine/movement.js` (`trip` queues), `engine.js` (calls `crossOver` after the handler: named here), `engine/resolve.js` (`startFight` closes it), `content/schema.js` (a `{ portal: true }` step as the entry's declaration, approved by the lead), `content/srd52/spells-5.js` (tier), `reader.js` and goldens, the sample pack and its pinned counts (BRIEF), `apply-terrain.test.js`. Acceptance: the cast lays portals and spends the slot; stepping in crosses the party whole or partly; companions and riders go with their master; undo restores byte for byte; twins 1 to 7 pass; `e23-replay`, `starters-built-golden`, `travel-places` and the pinned replays are unchanged.

*Client (a later issue):* the spell panel's destination list (the caster's sigils by place name), the portal's mark, a line when the party is split. 390x844 and 1280x800.

**Left to the DM**: the 365-day circle, the ink, a creature moved onto the portal by force, a flyer, a destination on another plane, a place the pack cannot build, and when the portal closes outside a fight.

**Open questions for the lead**: (1) outside a fight, should the portal close after one crossing group, after N seconds the DM sets, or only on the DM's clock? (2) may the whole crossing be `engine.js`'s post-handler (this note), or is there another seam you prefer for a movement that changes the place mid-action? (3) may a monster use the cast (a lair's portal), or is it the DM's `place` only? (4) is the caster's sigil list the player's own knowledge only, or shared with the party? (5) is `sigil` on a world-pack entry acceptable as a pack-format change (a worldpack version bump?).

**The lead's answers (V032)**: (1) **Outside a fight the portal closes after one crossing group**: it stays open until the caster's next action that is not a move into it, or until the clock moves (the DM's `time`, a rest), whichever comes first; the DM can end it at any time (`endEffect`). In a fight it is the SRD's end of the caster's next turn. (2) **Yes**, the post-handler seam in `engine.js`, kept to one small call; the engine job's issue names `engine.js` and it is the only engine job open while it runs. (3) **Yes, a monster may cast it**, to a circle the DM names; its crossing follows the same rules (a creature the party does not know of crossing is told to no player). (4) **Kept per creature, sent to every party player** (the party shares what it knows, as a party glyph is known to the whole party); a monster's list is the DM's alone. (5) **An optional field, no version bump**, if the world-pack checker accepts an unknown optional field on a place entry as it does others; if it rejects it, the engine job adds `sigil` to the checker's fields, still with no bump, and says so in its build notes.

**Build notes (as built, #961)** (Engine 1, the atlas side):

1. **Where the sigil lives.** On the map document's entry (`entries[].sigil`, a `circle` only, 1 to 40 letters), which is where a pack's circle already is; `indexOf` copies it into `node.entries`. `lintMap` refuses a sigil on another kind or a bad one. No world-pack version bump and no change to the pack checker's key lists: a map document's entries are not key-checked, so the field was already accepted (answer 5).
2. **Uniqueness** is checked in `lintWorld` per place (a map used by two places gives its sigil twice, and is refused), compared trimmed, with runs of spaces joined, and in lower case. `indexProblem` accepts `sigil` on a `circle` entry only.
3. **Circle starts** are a warning, not a refusal: `mapWarnings(doc)` in `map.js` says when a circle's starts are not all within 5 feet of its object (or it has none), and `loadWorld` returns them as `warnings` when there are any. Nothing shows them yet (the server and the client do not read `warnings`).
4. **`sigil { who, node, entry, take? }`** (`engine/travel.js`, the DM's): `who` is any creature in play or parked; the entry must be a `circle` with a sigil of a battle place of the world; refused when the creature already knows it (or, with `take`, does not), or knows 50. Giving a **party** creature one makes the place and the circle known to the table (`known.js` `showPlace`); a monster's tells the table nothing. `learn` also makes known every circle a party creature knows the sigil of, so a new pack (which starts `s.known` again, as its hash changed) keeps them. Events `sigilGiven` and `sigilTaken` are in no player's feed; the history label is the DM's only. Not command-locked: not in `UNLOCKED`, as the DM's action needs no actor.
5. **`worldIndex` carries `sigils`**, dropping a circle the new pack lacks (or has with no sigil) and saying so in the `worldLoaded` text, which only the DM is sent.
6. **View.** `atlasView` sends `atlas.sigils: { [party creature id]: [{ node, entry, sigil }] }`, in player ids, only for places and circles the table knows; a monster's list is never read. `STATE_FIELDS` lists `world.sigils` as withheld: the raw field is the DM's, the atlas's derived list is the party's. The sigil text is sent with it (the caster knows it).
7. **`effectFate`**: a `fx.portal` effect always **stays** with its place. The spec's "add `fx.portal` to the `laid` test" would still have ended it when the caster (the one part's target) goes, the very case decision 8 names.
8. **Objects.** `portal` (tier assist: its one `enter` step is a placeholder `manual`) and `teleportation-circle` (auto, no uses); both `magic`. The 5-foot study `use` of decision 7 is **not** built: `USE_TIMES` has no minute, and learning in play stays the DM's `sigil` until Engine 2.
9. **Counts.** The object count quoted in DESIGN.md and ROADMAP.md is 28.
10. **Known gaps (review of #962).** (a) The sigil lists of creatures that no longer exist stay in `s.world.sigils` (nothing prunes them). (b) A monster that later joins the party would make its places and circles known at once through `learn`, so the DM should take its sigils first.
11. **For Engine 2.** (a) A portal effect whose caster has left for a parked place must still close: at a fight's start or when the clock reaches its time, as `effectFate` keeps it with the place it was laid on. (b) Engine 2 must lay the effect with the `fx.portal` shape the `effectFate` test assumes (`{ node, entry, src }` on the effect, and a part `{ target, portal: { map, ids } }`); `effectFate` keys on `fx.portal` alone.

**Build notes (as built, #963)** (Engine 2, the cast and the crossing):

1. **Where it is.** `engine/crossing.js`: `planPortal` (the refusals, before anything is spent), `minutePasses`, `layPortal`, `enterPortal` (called by `trip`), `crossOver` (called once by `engine.js` after every action's handler, before the settle steps), and the closing and sweeping it does. `cast { spell, node, entry, at, cells? }`, `node` and `entry` in player ids for a player. The effect is `fx.portal = { node, entry, src, clock, fresh? }` with a part `{ target: caster, portal: { map, ids } }`; the objects are of the `portal` definition and carry `portal: { fx }`. View: `view.js` strips `portal` from a part; an effect of a caster the party does not know of is not sent (as before).
2. **Refusals** say only what the caster knows: no world, the caster's place not a place of the world, the circle named and its sigil (one sentence for a circle not named, a sigil not known, or a node that is not the sigil's), the circle in this place, the cells (as a glyph's, within 10 feet). Whether the far place has been visited, is parked, or has room, never changes a cast.
3. **The minute** moves the clock by 1 (the dying roll their saves, dawns pass, what ran out ends: `minutePasses`), for this spell only (W78 (2)); the effect's time is counted from after it.
4. **Closing**, outside a fight: at the caster's next action that is not a move into it (`fx.portal.fresh` keeps the casting action itself from closing it), when the clock is not what it was when the portal was laid, at its own time (`until`), when a fight begins (`startEncounter`, in the place in play and in every parked place), and, wherever the caster is, at its next action that is not a move into it (a caster that crossed closes the portal it left in the parked place, `closeParked`), by `endEffect` and by time. The in-fight rule (the end of the caster's next turn) is moot: a minute-long cast is refused in a fight, and a fight's start closes the portal. The objects of an ended portal come off the map in `crossOver` (`sweep`); a parked place's are taken off by `startEncounter`, or by the sweep when the place comes back and ticks.
5. **Crossing.** `trip` queues `s.crossing = [{ id, fx }]` (transient, asserted empty after every action in `apply-terrain.test.js`) and ends the walk; `crossOver` takes each group through: party creatures by `arrive` (the table follows; those who stay are parked; companions and riders go with their master, `goingWith`), anyone else by `placeIn` (the table stays). Arrival at a circle is within 5 feet of its object (`places.js` `arrivalSpots`: the entry's starts that are, else the cells round the object, else the nearest free ones). A failure (an unvisited place with no map, sixteen places parked, no room) is a `manual` event with `partial: true`: the DM alone is told, nobody moves. A map for an unvisited place comes from `ctx.nodeMap(node)` of the transport (#968, below).
6. **Hidden.** A portal a monster casts is in state `hidden` (the `portal` definition gained that state and a find DC); a hidden portal still takes a creature that walks into it. Dispel Magic aimed at it is "No such object." as for an id that names nothing.
7. **Other files touched**, beyond the issue's list, because the step needed them: `effects.js` (the step's description and its no-op), `content/dryrun.js` (a dry run of a portal spell gets a world with a circle the caster knows), `content/srd52/objects.js` (the hidden state), `AGENTS.md` (the layout line `guides.test.js` wants), `scripts/smoke/homebrew.mjs` (the sample pack's counts).
8. **Twins** 1 to 7 are in `twin-worlds.test.js`; each was run without its guard (2: a refusal that reads `parked`; 3: the crossing's failure thrown instead of told to the DM; 4 and 7: the portal not hidden, or its definition not hidden; 1 and 6: a count of creatures leaked after `arrive`) and failed. Twin 5's guard is `known.js` `translate`, which this job did not change.

**Build notes (as built, #995)**: only the caster's own doing closes the portal; the DM tools and sheet edits that name the caster in `actor` (`NOT_ACTING` in `engine/crossing.js`, checked against `dm.js` and `characters.js` by `portal-close.test.js`) do not, in the place in play and in a parked one.

**Build notes (as built, #968)** (the first visit):

1. **`ctx.nodeMap`.** `worldpack.js` `nodeMapOf(state, node, stored)` is the pack's map of a place, prepared as `fillMap` prepares one for a first `goTo` (it asks `needsMap`, so a place in play, parked, gone or made at the table gets none), as a copy. The table server (`tables.js`) and the solo transport (`transport.js`) pass `(id) => nodeMapOf(state, id, world data)` in the apply ctx of every action, because any action may end in a crossing.
2. **Replay (choice (b): the record is self-contained).** The engine is not changed. The server notes each map it lends during one `apply` and `journal.accepted` writes them on that line as `maps: { placeId: map }`; `scripts/replay.mjs` lends the same to `apply`. Why not (a), replay passing the same `nodeMap`: the journal's snapshot holds no world pack (the pack is in the table record and may change by a `world` message, which closes the file), so a replay would read whatever pack the table holds when it is run, and the same journal could give two games. Why not the map in the action or the event: any action can end in a crossing, so the action cannot carry it, a client could send one, and an event is sent to players. A table saved and read again does not replay anything: its state is in the save, and a crossing already made has put the map in the parked record. Undo, redo and rewind put whole trees back, so they need no map either.
3. **Twins 2 and 3 now cross for real.** Twin 2: the far place is parked as the pack has it, against one nobody has visited (the party's own memory of a place it has been in is a different thing: its regions are not announced twice). Twin 3: sixteen places parked (the cap, with the pack's map at hand) against the same stop for want of a map; the DM alone is told in both.

**Build notes (as built, #973)** (casting time and studying a circle; C3 decision 12, C4 decisions 5 and 7):

1. **Casting time moves the clock, once, in `casting.js`.** A cast outside a fight of a spell whose `time` is `minute`, `10 minutes`, `hour`, `8 hours`, `12 hours` or `24 hours` (`CAST_MINUTES`) runs `timePasses` (`engine/travel.js`: the dying roll their saves, the clock moves, a `time` event, the dawns, `tick`), after the caster's Verbal component has given it away and before the spell's own time is counted, so a lasting effect starts from the new clock. It replaces the portal-only `minutePasses` of #963 (left in `crossing.js`, no longer called). The time is the spell's own: a scroll or an item cast takes it too; a spell a feature casts as a Magic action (`freeCast.time`) takes none. A Counterspelled cast still took its time. A refused cast moves nothing. In a fight the longer-than-a-turn refusal stands.
2. **The clock is public, so a creature the party does not know of does not move it.** `unknown(s, caster)` at that point: no clock move, and a DM-only (`partial`) `manual` event says so; the DM moves the clock with `advanceTime`. Without this a hidden foe wizard's Find Familiar (an hour) shows itself by the clock (`companions-pocket.test.js`, whose twin-style test failed without the guard). A cast that names its caster among its targets reveals it, but after the time has been counted or left off.
3. **Rituals** are not modelled (there is no ritual cast), so the extra 10 minutes adds nothing. **Spells that now move the clock** (55 in the pack): the 6 times above; the test `cast-time.test.js` pins the count and Glyph of Warding (hour), Symbol (minute), Teleportation Circle (minute).
4. **`study { actor, object }`** (`engine/travel.js`): a creature within 5 feet (`nearObject`) of an object of the `teleportation-circle` definition that an entry of the map in play names (`entries[].object`) and that the world's node of the place gives a sigil, outside a fight, learns the sigil as the DM's `sigil` gives it (a party creature makes the place and circle known to the table), and a minute passes. Refused: down, incapable, in a fight, too far, already known, 50 sigils known, an object a player is not shown ("No such object."). It is a small action, not a `use` of the object, because `USE_TIMES` (`schema.js`: `free`, `action`) would need a `minute` and `schema.js` is a closed vocabulary outside this job; and a `use` has no place to put what is learned. History label in `history.js`: the DM sees creature, circle and place; players are told a party creature studied a circle for a minute, and nothing of any other. The event `studied` is sent to nobody but the DM. `UNLOCKED` is as `sigil` and `search` (not in it). A creature the party does not know of that studies it leaves the clock alone, as in 2 (twin 1 in `twin-worlds.test.js`, run without its guard and failed).

#### Ritual casting (as built, #980)

SRD 5.2.1, "Rituals": a spell with the Ritual tag "can be cast as a Ritual. The Ritual version of a spell takes 10 minutes longer to cast than normal, but it doesn't expend a spell slot. To cast a spell as a Ritual, a spellcaster must have it prepared." This closes DEBT W82 (2), and replaces decision 3's "rituals are not modelled" above.

1. **`cast { actor, spell, ritual: true }`** (`engine/casting.js`). It is the ordinary cast with two changes: no spell slot is spent (nor asked for, nor refused for lack of one), and the casting takes its normal time plus `RITUAL_MINUTES` (10). Everything else is as for any cast: components, Concentration, targets, effects, Counterspell.
2. **Refused, before anything is spent or changed** (each leaves the state byte for byte as it was): the spell's entry is not `ritual: true`; the caster does not have it in `spells` (see 6); a `slot` other than the spell's own level (a Ritual is cast at its level; naming that level is allowed); `metamagic`, `empower`, `overchannel` or `repel`; a fight is running (said in plain words: it takes 10 minutes longer); a cast through a feature's free cast (`via`); `ritual` that is not true or false. A cast from an item already refuses every key of that list, `ritual` among them. `ritual: false` is an ordinary cast.
3. **Time.** The cast's minutes are the spell's own (`CAST_MINUTES`, none for an action, a bonus action) plus 10, passed through `timePasses` (`engine/travel.js`, unchanged) as a long cast's are: the dying roll their saves, dawns pass, what ran out ends. So Detect Magic as a Ritual is 10 minutes, Identify is 11, a spell of an hour is 70. A creature the party does not know of keeps W82 (1): the clock stays and the DM is told in a DM-only `manual` event (its text says "as a Ritual" and the minutes).
4. **Events and history.** The `cast` event carries `ritual: true` (absent otherwise); `history.js` labels the step "X cast Detect Magic as a Ritual". Players are sent what a normal cast sends; nothing more depends on the flag, and a hidden caster's ritual is as unseen as its ordinary cast.
5. **Undo** restores the slot count (it never changed), the clock and everything the cast did, as for any step.
6. **Ritual Adept is not built.** The engine holds no spellbook (`spells-on-the-sheet.md`, "No spellbook": a Wizard's sheet has only its prepared spells), so "any Ritual spell in your spellbook, prepared or not" cannot be checked. A Wizard casts a Ritual as any caster does, from a prepared spell. The Ritual Adept feature stays `manual`; an unprepared one in the book is the DM's. (Left in DEBT W82.)
7. **`content/reader.js`** says of a ritual spell that it can be cast as a Ritual, 10 minutes longer and with no slot, from a prepared spell.

### A spell's later action (`again`) (amendment, #1009)

Call Lightning ("Until the spell ends, you can take a Magic action to call down lightning in that way again, targeting the same point or a different one"), Sunbeam ("you can take a Magic action to create a new Line of radiance") and Heat Metal ("As a Bonus Action on later turns, you can cause this damage again") give the caster a later action for as long as the spell lasts. DEBT's tables listed it as what holds those spells at `assist`. Lead's design (V036):

1. **The spell key `again: { time: 'action' | 'bonus', aim?: 'new' | 'same' }`** (`content/schema.js` `lintAgain`). The caster may run the spell's own `effects` steps again while the spell's lasting effect runs and the caster is its source. `aim: 'new'` (the default) is a new aim of the spell's own `target` shape (Call Lightning's point, Sunbeam's line); `aim: 'same'` is the creatures the cast first caught (`fx.aimed`; Heat Metal's holder). The linter allows it only on a spell with a duration and at least one working step, with a `time` and an `aim` from those lists; at a new aim only on a spell aimed at an area (not a wall or a space), at creatures or at its caster, and `same` only on one aimed at creatures or its caster. A spell with a `zone` may not have it (not decided; DEBT W87).
2. **The action `{ type: 'again', actor, effect, ...the cast's own aim fields }`** (`engine/casting.js`, `againSpell`). Refused, with nothing spent or changed: the actor is not the source of that running effect; the spell has no `again`; the actor is down or Incapacitated; in a fight it is not the actor's turn or the time is spent; or the aim is refused as the cast's would be (range from the caster, sight, the area's layout, a creature outside the fight). With `aim: 'same'` the cast's own aim fields must be left out. In a fight it spends the Magic action or the Bonus Action (and honours Action Surge's rule that its extra action is not a Magic action); outside a fight it is free, and a harmful one at others starts the fight and is not taken, as a cast does (the `strikeFirst` rule is not applied).
3. **It is not casting a spell.** No slot, no components (a Verbal one gives nothing away), no Counterspell window, no "casts a spell" trigger and no `cast` event, and Concentration is not made again (the effect is the one already running). The steps run at `fx.level` with the spell's `higher` scaling (`scaleSteps`) and the caster's level now, against its spell save DC and attack bonus; an attack roll unhides, a save is a save, and Magic Resistance and Legendary Resistance see a spell's save as before (the run carries `spell` and `fx`). Lasting parts its steps make join the same effect (`src.fx`), so ending the spell ends them.
4. **What players are sent.** Nothing beyond the action's events: the event is an `act` (`action: 'again:<spell id>'`, the spell's name, the cells and the creatures caught), which `view.js` already sends as it does a creature's action and strips of what is hidden. A player who names an effect that is not their actor's (one that does not exist, or a hidden caster's) is answered `No such effect.`, the words for an id that names nothing; only the DM is told whose it is. `history.js` labels the step "X used Call Lightning again". Twin: `twin-worlds.test.js`, "again (twin 1)" (a hidden DM caster's Call Lightning in one world and not the other).
5. **Content.** Call Lightning and Sunbeam have `again: { time: 'action' }`; Heat Metal has `again: { time: 'bonus', aim: 'same' }`. They stay `assist` for what else they lack (the storm's extra die; Sunbeam's mote of sunlight and its light; Heat Metal's object, other creatures touching it and what a creature may drop). Their `manual` texts no longer tell the DM to run the repeat. Sunbeam's Blinded part gained `ends.keeps` (as Heat Metal's modifiers have): its effect holds only that part, so without it the effect was spent when the Blindness ended at the caster's next turn, and the later action had nothing to run on.
6. **The reader** says: "On a later turn, as an action, the caster can do this again at a new point, ..." (goldens `reader-golden.txt`). The sample pack's Gloom Snare uses `again` (a Bonus Action, `aim: 'same'`); `docs/specs/homebrew.md` documents the key.

**Build notes (as built, #1009).** Not in this job: the client button, Vampiric Touch's healing, Eyebite's creature-only conditions and the owner's pack. Test: `packages/rules/test/again.test.js`; `apply-terrain.test.js` plays the action; the pinned player hash and DM hash of the sample pack in `homebrew-subclass.test.js` moved with Gloom Snare. One existing test changed: `wave1-spells.test.js`, "Heat Metal: a failed save hands the drop to the DM", which pinned the old `manual` text that gave the Bonus Action repeat to the DM.

**Build note (the lead's ruling, #1009 review).** Heat Metal's repeat needs no sight ("you can cause this damage again"), so a creature `aim: 'same'` works on that the party does not know of (the DM hid it since the cast) still takes the steps, as Symbol's does (DEBT W76 (3)). It is not refused (a refusal would differ from the known case), not checked for range or sight (where it stands is not told), and not revealed or unhidden; the players' events name nothing of it, and the DM alone is told by a `manual` event with `partial: true`. Outside a fight, a repeat whose only creatures are such is run outside a fight (the fight's place would otherwise depend on where the hidden creature stands). Twin: `twin-worlds.test.js`, "again (twin 2)" (the holder hidden in place against hidden and moved far off).

**Build note (second ruling, #1009 re-review).** A player's `aim: 'same'` repeat is refused ("has no creature left to work on") only when every creature aimed at is one the party knows of and is down; a hidden creature that has since died, or any creature taken off the map (the record cannot tell a known one from a hidden one), is accepted, spends the time, runs on each live creature and none for the rest, and the DM alone is told (`manual`, `partial`). The DM keeps the exact refusal. `manual` events the steps hand over while a creature the party does not know of is among the targets carry `hush` (the DM's), since a failed save's hand-over would tell the players how it went. Consequence: a creature the party knew and that is then removed gets no refusal either. Twin: "again (twin 3)" (alive, dead and removed holders).

**Build note (third ruling, #1009 re-review).** `again.aim: 'same'` is allowed only on a spell aimed at its caster or at exactly one creature (`target.creature.count` 1, no `higher.targets`), by the linter and again by `againSpell` (for saved or unlinted data): a repeat then has at most one creature, so a creature the party does not know of can never share a repeat with a known one, and the `hush` cannot hide a known creature's `manual` events.

**Amendment: moving a mark (`moves`) (#1173).**

Hex ("If the target drops to 0 Hit Points before this spell ends, you can take a Bonus Action on a later turn to curse a new creature") and Hunter's Mark ("... you can take a Bonus Action to move the mark to a new creature you can see within range") were `assist` with the move left to the DM. One more key in the `again` object:

1. **`again: { time: 'bonus', aim: 'new', moves: true }`** (`content/schema.js`, the `moves` lines of `lintAgain`). The linter allows it only for a Bonus Action at a new aim, on a spell aimed at exactly one creature (no `higher.targets`) whose steps are all `modifier` steps (what the engine puts on the new creature and ends on the old one). Not with `aim: 'same'`, `open`, `move`, `unsaved`, `ends`, `other` or steps of its own.
2. **The action** is the ordinary `{ type: 'again', actor, effect, target }` (`engine/casting.js`, `againMoves`, called from `againSpell` before the steps run). Allowed only when the effect's old target (`fx.aimed`) is at 0 Hit Points, dead, or gone from the map. It costs the Bonus Action (in a fight: the caster's turn and the time left, `need`) and nothing else: no slot, no components, no Counterspell, no new Concentration (the effect is the one running; its duration and slot level are as cast), no roll beyond what the steps do (these have none). The new creature is checked as the cast's aim is (range from the caster, sight, outside a fight a hostile new target starts the fight and the move is not taken, a creature outside the battle, a globe of Minor Globe of Invulnerability) and must not be the old one.
3. **What changes.** The spell's own steps are run on the new creature, in the same lasting effect: the caster's extra-damage part with `against: 'target'` now holds against the new creature, and Hex's Disadvantage on checks is on it, with the ability chosen at the cast (read back from the part on the old target; a `choice` sent with the action is not read, and the client does not ask for one: `againChoice`). Then the parts on the old target and the caster's parts held against it end (`ended`), and `fx.aimed` is the new creature. `modifiers.js`, `durations.js` and `effects.js` needed no change.
4. **Refusals change nothing** and come before the Bonus Action is spent: the old target is up ("... can't be moved to a new creature yet"), the new target is out of range or not seen, not named, the old one, outside the battle, it is not the caster's turn or no Bonus Action is left, or the actor is not the effect's caster (`No such effect.` for a player).
5. **Hidden information.** A player's answer never depends on a creature the party does not know of. When the old target is one the party does not know of (the DM hid it since the cast), or is no longer in the game (the record cannot say whether the party had seen it), a player gets the same refusal whether it is up, down or gone, and only the DM, who is told exactly ("... is still up"), can move the mark off it. Allowed for a player only when the old target is a creature the party knows of and it is at 0 Hit Points. The new target is a creature the party knows of, as `apply()` already requires. The events say only the `act` and the new creature. Twin: `packages/server/test/twin-mark-move.test.js` (alive, dead and gone, for each of the two spells; it fails when the `unknown` guard is taken out).
6. **Content and tiers.** Hex and Hunter's Mark carry the key; texts say the move is the engine's. Both stay `assist`: Hunter's Mark's Advantage on Wisdom (Perception or Survival) checks to find the target is not in the modifier vocabulary (no modifier says "to find a creature"), so it stays the DM's, and the longer Concentration of a higher slot is the engine's as before. `checked: true` is kept: the numbers (1d6, the types, the range, the times) were not touched. The reader (`reader.js`, `laterAction`) says the move in words.
7. **Tests.** `packages/rules/test/mark-move.test.js`; the client's `againaim.js` `againChoice` no longer asks for Hex's ability again (the client's one change, pinned in `packages/client/test/againaim-choice.test.js`).

**Amendment: a cast that only opens the later action (`open`), and a zone's later action (`move`) (#1017, DEBT W87 (4)).**

Two shapes the first design left out. Both are keys in the `again` object, so a spell's record still says in one place what its later action is.

1. **`again: { time, open: true }`: the cast does nothing at a target; the spell's steps are the later action's alone.** ("Until the spell ends, you can take a Bonus Action on each of your turns to restore 2d6 Hit Points to one creature in the aura": the first healing is a later action, not part of the cast.) The spell's `target` and `effects` describe the later action, as they do for every `again`; `open` only says the cast runs none of it.
   - **The cast** is paid for and made as any cast is (time, slot, components, Counterspell, Concentration, the `cast` event, the lasting effect with its caster as `source`), but it names nothing and catches nobody: `targets` is empty, no creature is revealed, no step is run, and a harmful one starts no fight (it harms nobody). The effect is on its caster (`fx.aimed` is the caster, which is how Dispel Magic finds a spell that has put no part on anyone).
   - **The cast's aim fields are not read** by the cast (`hex`, `toward`, `target`, `targets`): they are neither needed nor refused. (`apply()`'s own rule still holds, as for every action: a creature id a player sends must be one the party knows of, answered before any handler.) Why not refused: the client and the dry run aim a cast from the spell's `target`, which for an open spell is the later action's, so a refusal would make the spell uncastable from both until they change; and a field that is never read can tell a player nothing (a refusal that looked at it could). The cost is a client that asks for an aim the cast does not use, until the follow-up (DEBT W87).
   - **The later action** is `again` exactly as built: same refusals, same spending, the steps at `fx.level`. It may be taken on the turn of the cast if its time is still there (an action to cast, the Bonus Action to use: "on each of your turns").
   - **The name `open`**: the cast opens the action and does nothing else. (`defer` and `later: true` say when, not what the cast does; `cast: false` reads as "is not cast".)
   - **The lint** allows `open: true` only; not with `aim: 'same'` (the cast catches nobody to repeat on), not on a spell with a `zone`, a `terrain`, a `choice` or a `reaction`, and not with a step the cast itself makes before the steps run (`summon`, `wall`, `glyph`, `portal`, `imbue`, `teleport`): those would be made by a cast that is meant to do nothing.
2. **`again: { time, move: feet }` on a spell with a `zone`: the later action moves the area, and the zone's own steps go off on what it moves onto.** W87 (4) asked which steps a zone spell's later action runs, the zone's or the cast's. The SRD's zone spells with a later action all move the area (Moonbeam: "you can take a Magic action on later turns to move the Cylinder up to 60 feet ... A creature also makes this save when the spell's area moves into its space"; Flaming Sphere rolls, which `moveZone` and `zone.move` already do); none strikes again with the cast's steps while its zone stays. So there is one reading, the zone's own, and no key to choose between two: `again` on a zone spell must have `move`, and the lint refuses any other `again` beside a `zone` with a sentence that says so.
   - **The action** is `{ type: 'again', actor, effect, hex }`: `hex` is the point the area moves to, more than 0 and at most `move` feet from where its point is now, on ground the area can be laid out on. No range from the caster and no line of sight is asked (the SRD asks for neither, and `moveZone` asks for neither), but **a player may put it only where the party has seen**: the point and every cell of the area there must be explored ("Pick a place the party has seen"), or a beam swept through unexplored rooms would roll dice for whoever stands in them (review of #1018). `toward`, `target` and `targets` are refused. It spends the time as every later action does.
   - **What goes off**: the area is laid out anew at the point (`zones.js` `shiftZone`), and every creature now in it that was not before has entered it (`entered`): the zone's steps run on it if the zone goes off on `enter`, once a turn if the zone says so. A creature that stays inside as the area moves is not made to save again by the move. A creature the DM hid that the zone goes off on is revealed, as one caught in the area when it is cast is (a beam that lands on a creature finds it), and its `revealed` event is put before the zone's own; one the zone leaves alone (it has had its go this turn, `seen`, `foes`, a type the area spares) is not.
   - **Not `moveZone`**: that action rolls a sphere along the ground for a Bonus Action, cell by cell, and stops at the first creature (`zone.move`). A zone may have `zone.move` or `again.move`, not both; `again.move` is for an area that is put somewhere else whole (a sphere, a cylinder or a cube laid out at a point; not an Emanation, a wall, or an area laid out from a space).
   - **Outside a fight** a harmful area moved onto a creature of another side that its caster's side knows of starts the fight with that creature and is not moved, as `again` at a new aim and a cast do (review of #1018: otherwise the move was a free strike, as often as wanted). It is decided on known creatures only, so the answer never depends on a hidden one; onto an empty point it is free.
3. **What players are sent.** Nothing new is kept in the state: an open cast's effect is an effect like any other, and a moved zone has new cells and a new point (the `zoneMoved` event `moveZone` already sends, after the later action's `act`). So `view-fields.js` is unchanged. Twin: `twin-worlds.test.js`, "again.move (twin)" (a creature in an unexplored region where the area is moved to, or where its edge would reach, against none there: refused alike, no die rolled). A creature the DM hid in the open is the decided exception: the area lands on it and it is revealed, as at a cast, so those two worlds differ by design. An open cast never reads its aim, so it cannot differ by who is hidden.
4. **Content.** Moonbeam has `again: { time: 'action', move: 60 }` and its text no longer hands the move to the DM; it stays `assist` (a shape-shifter's reverting and its Dim Light are the DM's). No SRD spell takes `open`: the SRD's one spell of that shape, Dragon's Breath, gives the action to the creature touched, not the caster, with a Cone of its own and a damage type chosen at the cast, which is more than this key says (DEBT W87). The key is for a table's own spells.
5. **The reader** says of an open spell "Casting it does none of this: the cast only starts the spell, names no target and catches nobody. While the spell lasts and the caster is its source, as a Bonus Action (on the turn of the cast too, if that time is left), the caster can do it ..." and of a zone's later action "On a later turn, as an action, the caster can move the area up to 60 feet ...; a creature the area moves onto has entered it" (and the zone's own paragraph says it stays where it was laid out "until its caster moves it").

**Build notes (as built, #1017).** `engine/casting.js`: the cast skips its aim and its steps for an open spell (`open`), and `againSpell` hands a spell with `again.move` to `againMove` (the point's height is found from where the area is, the area is laid out by `aimArea` with no range, then `shiftZone` and `entered`, as Conjure Animals' pack moves). `content/schema.js` `lintAgain` (keys `open`, `move`; `HOMEBREW_RANGES` `again.move: [5, 120]`, the SRD's largest being 60), `content/reader.js` `laterAction`. `effects.js`, `zones.js` and `view-fields.js` needed no change. Test: `packages/rules/test/again-open.test.js` (the lint; an open cast and its Bonus Action through `apply()` with a pack of its own; a harmful open spell outside a fight; Moonbeam and a homebrew beam moved, a creature that stays inside, a hidden creature found, the refusals); `reader.test.js` has a fixture for each shape (Mending Aura, Pale Beam) and `reader-golden.txt` grew by their 35 lines. The sample pack is unchanged (no step kind is new, so `dryrun.test.js` asks for nothing, and an open spell in it would show the dry run doing nothing: W87 (10)), so its pinned hashes and the smoke's counts did not move. No SRD spell changed tier. Open points: DEBT W87 (10) to (13).

**Amendment: a later action with steps and an aim of its own (#1021).**

Many spells do one thing when cast (a lasting benefit on the caster: a resistance, a speed, a light) and give a *different* action for as long as they last, with its own target and its own save or damage ("Until the spell ends, you can take a Magic action to ... a 15-foot Cone ..."). `again` ran only the spell's own steps at the spell's own aim, so such a spell stayed `assist`. Worker's design, within the issue's bounds:

1. **The form: `again: { time, target, range, effects, higher? }`.** `target`, `range` and `effects` are written as a spell's own are and come together, all three or none: with them the later action runs `again.effects` at `again.target` within `again.range`, measured from the caster; without them `again` is exactly as it was. `higher` (optional, the shape of a spell's `higher`) grows the later action's steps, targets and range; the spell's own `higher` grows the cast's steps only, since the two roll different dice. Nothing is inherited piecemeal (own steps at the spell's aim, or the spell's steps at another aim, are not built and the lint says so).
2. **What it may be.** The aim is the caster (`self`), creatures (`creature`: `count`, `repeat`, `within`) or an area the engine can lay out (not `placed`, not `space`, not several shapes). Not a map object, not a wall, and not `creature.types` or `creature.dead`: a cast leaves an invalid target out and judges a body, and the later action has neither rule built. The steps are the step vocabulary as it is, less what a cast itself makes or needs named in the cast: `summon`, `wall`, `glyph`, `portal`, `imbue`, `teleport`, `polymorph`, `counter`, `water`, `overgrow`, `upfall`, `cut`, `meld`, `revive`, a `move` to a `chosen` space, a `withHit` step and anything that reads the cast's `choice` (`ifChoice`, a `chosen` value). It goes with `time` only: `aim`, `open` and `move` are refused beside it (`aim: "same"` is the cast's creatures, which a later action with its own aim does not have; an `open` cast runs the spell's own steps later, and here they are the cast's; `move` is the zone's). It is not for a spell with `hit` or `reaction`. **It may stand beside a `zone`**: the question the first design left open (the cast's steps or the zone's?) does not arise when the later action has steps of its own, and a mantle that burns those who come near while its caster throws fire is the commonest spell of this shape. The zone stays where it is and goes off as it did.
3. **The lint** (`content/schema.js` `lintAgain`) gives `again.target`, `again.range`, `again.higher` and `again.effects` the checks a spell's own get (`lintTarget`, the range rule, `lintHigher`, `lintSteps`, the self-save rule, the choice rule), each message prefixed "in `again`:", then the refusals above. A spell marked `auto` may not have a `manual` step in its later action. The spell itself still needs a duration and a working step of its own (that is the cast). Strict mode (homebrew) knows the keys and their types; `HOMEBREW_RANGES` has `again.range` (5 to 1,200 feet; no SRD spell uses it), and the numbers inside are held to the ranges a spell's own are (`area.size`, `step.*`). The work and dice budgets count the later action as a cast of its own at the highest slot, and the dearer of the two is the spell's.
4. **The engine** (`engine/casting.js` `againSpell`). The action is `{ type: 'again', actor, effect, ...the aim fields a cast of that target takes }` (`hex` for an area, `target`/`targets` for creatures, none for `self`). Every refusal, the spending and "it is not casting a spell" are as before. What is the cast's: the spell's id and name, the save DC and the spell attack bonus (the caster's for that spell, now), the level (`fx.level`: the later action's steps are scaled by `again.higher` for the slot the spell was cast with, and by the caster's level for a cantrip), and the effect (`src.fx`: a lasting part the later steps make joins it, so ending the spell or losing Concentration ends that part and takes the action away). What is the later action's own: its steps, its aim and range, whether it does harm (judged from its steps, so a warding spell with a fiery later action starts a fight and one with a healing later action does not), and `repeat`/`within`. The cast's own steps are not run again: the benefit the cast gave is applied once.
   - **Outside a fight** a harmful one aimed at others starts the fight and is not taken, exactly as `again` does today (an area: the fight is placed on the caster, whoever is caught, so it never depends on a hidden creature).
   - **A point a player names** (a sphere, a cylinder or a cube laid out at a point within range): the point and every cell of the area there must be cells the party has explored ("Pick a place the party has seen"), as for `again.move`, and for the same reason: the action costs no slot, so a blast thrown into rooms nobody has seen would roll dice for whoever stands in them, as often as wanted. An area that starts from the caster (a cone, a line, an Emanation) is not held to it, as a cast's is not. The DM is not held to it.
5. **What players are sent.** Nothing new is kept in the state: no field on the effect, the creature or the fight (`view-fields.js` unchanged). The event is the `act` the later action already sends. Twin: `twin-worlds.test.js`, "again with its own aim (twin)": a creature in an unexplored region where the point is named, or where the area's edge would reach, against none there; refused alike, no die rolled.
6. **The reader** says "While the spell lasts and the caster is its source, as an action, the caster can do something else than the cast did:" and reads the later action's steps, aim and growth under it as it reads a spell's, then "The spell's save DC, attack bonus and level are the cast's ...".
7. **Content.** No SRD spell changes tier. The survey (every "Magic action"/"Bonus Action ... later turns" in the SRD's spells): the SRD's spells of this shape are Produce Flame (a light, and a Magic action to hurl fire: already built as the attack the spell gives, `arm`) and Dispel Evil and Good (a ward, and two functions of which either ends the spell: this key gives one later action and cannot end the spell, and "sent back to its home plane" is the DM's; it stays `assist`). The others are not of this shape: Eyebite, Telekinesis, Call Lightning, Sunbeam and Heat Metal repeat the cast's own steps; Hex and Hunter's Mark move a mark when its bearer drops; Spiritual Weapon, Arcane Sword, Faithful Hound, Moonbeam and Flaming Sphere move a thing; Detect Thoughts probes the creature the cast read; Dragon's Breath gives the action to the creature touched. The key is for a table's own spells (the elemental mantles of the owner's pack). The sample pack's Stone Hide has one (a Cone of grit as an action), which `hb lint`, `hb read` and the pinned hashes cover.
8. **Not built** (DEBT W91): the client's "X again" row aims a later action with the spell's own aim, not `again.target`; several later actions on one spell, or one that ends the spell (Dispel Evil and Good); `creature.types`, a body, an object or a wall as its aim; the dry run still shows the cast alone.

### Healing from damage dealt (`drain`) (amendment, #1013)

Vampiric Touch ("you regain Hit Points equal to half the amount of Necrotic damage dealt") was held at `assist` by the want of a way to say it; DEBT's missing-vocabulary table listed "healing from damage dealt". Lead's design (V036), built on the `again` train (#1009, #1011):

1. **`heal: { drain: 0.5 | 1 }`** is a `heal` step whose amount is no dice but a fraction of the damage the step list's `damage` step just dealt to this target: half or all of it, rounded down. The creature that regains it is the **actor** (the caster, or the creature acting), not the target. It runs through the ordinary heal (`engine/rolls.js` `heal`: the maximum, waking a creature at 0 Hit Points, the Life Bond hook for a spell of level 1 or higher). 0 dealt heals 0 and sends no `heal` event; a dead actor regains nothing.
2. **The lint** (`content/schema.js`): `drain` is 0.5 or 1 and the only key of the `heal` object; the step has no `addMod` or `atLeast`; and some `damage` step comes before it in the same list (an `onHit`, an `onFail`, the top list). `HOMEBREW_RANGES` has `heal.drain: [0.5, 1]` (a half step). The reader says "The attacker regains Hit Points equal to half the damage dealt (drain 0.5), rounded down." (the number is said, as every number in a reading is; goldens: Life Leech in `reader-golden.txt`).
3. **"Damage dealt", the reading chosen (the lead's ruling).** The SRD defines no such term and never caps it. The engine reads it as the amount its `damage` event reports: **what the target took** after Resistance, Immunity and Vulnerability (the order the SRD sets) and a save's half, **Temporary Hit Points it soaked included** (they were lost, so the damage reached them), and **no cap at the Hit Points the target had**: a hit that takes 10 from a creature with 3 Hit Points left heals 5, so the log's "takes 10" and the heal agree. Damage that the steps of one list land together (a hit's slashing and its fire) is one amount; a drain takes it whole. A damage step that did not run (a `when` that fails, a spell a reaction blocked) leaves 0, even if an earlier damage step of the list dealt something.
4. **Vampiric Touch** has the drain after its damage and `again: { time: 'action' }` (a new aim at a creature, touch range as entered), no `manual` step, and is `auto`. The range is still entered as touch where the SRD says Self (so the engine can reach a creature within reach).
5. **The Vampire's and the Vampire Spawn's Bite are not changed**; see the open question below.

**Build notes (as built, #1013).** The amount is kept on the step list's frame (`f.dealt`, set by the damage step as `f.rolled` is). Test: `packages/rules/test/drain.test.js` (the lint, the reading, Vampiric Touch on a hit, with Resistance, Immunity, a nearly dead target (uncapped), Temporary Hit Points, the caster's maximum, a miss, two targets each healing by their own damage, a skipped damage step, and the `again` action on a second creature). The sample pack's Dust Lance drains half; the pinned hashes of the sample pack in `homebrew-subclass.test.js` moved (player 165f2708e9 to 9655a4e49b, DM 8776fcef0d to 77b3775c90), and the smoke's counts did not (no entry was added). One existing test's message changed: `spell-kinds.test.js`, Vampiric Touch's note that its healing was the DM's.

**Left open (not decided here).** The Vampire's Bite ("The target's Hit Point maximum decreases by an amount equal to the Necrotic damage taken, and the vampire regains Hit Points equal to that amount") regains the **Necrotic** damage only, not the Piercing part that lands with it. The bite's two damage steps land together as one instance, and `drain` takes the whole amount, so `drain: 1` there would heal the Piercing as well (wrong by 1d4 + 3). Naming the type (`drain: 1, of: 'necrotic'`), or splitting the steps, changes either the vocabulary or the Concentration and death-save counting, so the Bite stays `manual` (with its Hit Point maximum, which the vocabulary lacks anyway). DEBT W89.

**Part 2: `of` and the `maxHp` step (#1015, lead's design V037).** The open question above is closed.

1. **`of` on a drain**: `heal: { drain: 0.5 | 1, of: '<damage type>' }`. With `of`, the amount is only the damage of that type the damage step dealt to this target (the `dtype` of the `damage` events), not the whole. Without `of`, as before. The frame keeps the count by type, `f.dealtBy = { necrotic: 13, piercing: 6 }`, beside `f.dealt`, set where `f.dealt` is set and cleared where it is cleared (a skipped or blocked damage step leaves `{}`: 0 of every type).
2. **`maxHp: { drain: 1, of? }`**, a new step kind: the **target's** Hit Point maximum decreases by the damage (of that type, with `of`) the damage step before it dealt to this target. Only `drain: 1` (no SRD case has another). `t.maxHp` goes down by n; `t.hp` is capped at the new maximum; the loss is kept as `t.maxLost` (a number, absent when 0) so it can be given back; the event is the existing `{ type: 'maxHp', id, maxHp, hp }`. A maximum of 0 or less is 0 and the creature dies (SRD, "Hit Point Maximum of 0"): `durations.js` `lowerMaxHp` (the time of death, a `died` event and the loss of Concentration), whatever kind the creature is (not through `kill`, which Death Ward may stop: this is no instant kill but the rule). The same function lowers the maximum when a lasting effect that raised it ends (Aid), so a maximum a drain has since brought below Aid's own points ends at 0 and kills, never below 0. The step runs on a half-damage success as well as on a failure, by the halved damage (the one step after a `half` save's damage that does: the Succubus's "Failure or Success"). n of 0 does nothing and sends no event; a dead target does nothing. "Damage taken" is read as the drain reads "damage dealt" (part 1, point 3): after Resistance and a save's half, Temporary Hit Points soaked included.
3. **A Long Rest** (`engine/rests.js`) gives the maximum back (`maxHp += maxLost`, `maxLost` removed, a `maxHp` event) before Hit Points are set to the maximum. **Remaking a creature from its sheet** (`engine/sheets.js`, `carryPlay`: levelling, gear) keeps the reduction: the new maximum less `maxLost`, at least 1. **Greater Restoration's** Hit Point maximum part stays `manual`, and the DM has no tool that writes the maximum yet (DEBT W90).
4. **The lint** (`content/schema.js`): `maxHp` is an object with `drain: 1` and an optional `of`; it follows a `damage` step in the same list, as `drain` does. `of` (on either) is a damage type of the closed list, and one of the `damage` steps nearest above it in the same list (the run that lands together, which is what the step counts) has that type, or the entry is refused. `HOMEBREW_RANGES` has `maxHp.drain: [1, 1]`; `HOMEBREW_TYPES` has `step.maxHp`. The reader says "The target's Hit Point maximum decreases by the Necrotic damage taken." (or "...by the damage taken.") and, for a drain with `of`, "The attacker regains Hit Points equal to the Necrotic damage dealt (drain 1), rounded down."
5. **What players are sent**: `maxLost` is classified `sent` in `view-fields.js` for a party creature, as `maxHp` is. A creature that is not the party's is sent only its health word, so nothing of it is new there. Twin: `twin-worlds.test.js`, "maxHp drain" (a hidden creature that carries a drain, alive and dead, against one never drained).
6. **State**: `maxLost` is optional (absent = 0); no migration and no version bump (no test or `migrate.js` needed one).
7. **Content**: the Vampire's and the Vampire Spawn's Bite put `{ maxHp: { drain: 1, of: 'necrotic' } }` and `{ heal: { drain: 1, of: 'necrotic' } }` after the two damage steps; their `manual` keeps the willing-or-held condition (and the Vampire's Spawn rule). Specter, Wraith, Wight (Life Drain) and the Clay Golem's Slam (`of: 'acid'`) use `maxHp`; the Succubus's Draining Kiss uses it on a failure and on a success alike. All stay `assist` (their traits are the DM's). The sample pack's Dust Lance uses `maxHp` and `of`.

**Build notes (as built, #1015).** Test: `packages/rules/test/drain-max.test.js` (the Bite on a failed save: only the Necrotic heals and lowers the maximum, Resistance, Temporary Hit Points, a passed save, a maximum of 0, a Long Rest, two bites, the Clay Golem's Acid, Immunity, the lint, a remake). The sample pack's pinned hashes in `homebrew-subclass.test.js` moved (player 9655a4e49b to 9ea8ea2517, DM 77b3775c90 to 3695e02000); the smoke's counts did not (no entry was added). Open points: DEBT W90.


**Build notes (as built, #1040): `zone.caster`, a zone spell's steps on its caster.** A spell's `zone` may carry `caster: [steps]`: steps put on the caster as part of the same lasting effect as the zone, so `durations.js` ends both together (Concentration broken, the effect dismissed, the duration over, a dispel). The name follows the zone's other keys (`spare`, `foes`, `effects`): the zone says whom its steps are for, `effects` for those who come into it and `caster` for the one who cast it. Nothing in `durations.js`, `zones.js` or `effects.js` changed.
1. **Which steps**: only `modifier` and `light`, the two a spell aimed at its caster keeps on its lasting effect without a creature to aim at. `lintZone` (`content/schema.js`) refuses any other step with "`zone.caster` has only `modifier` and `light` steps", and refuses the key on anything but an Emanation (the caster's own aura), on an action's zone, or on a ward. The list is 1 to 4 steps (`zone.caster` in `HOMEBREW_LENGTHS`) and its steps are linted like any steps (a modifier's ops and ranges, a light's radii). A `condition`, `tempHp` or `eachTurn` on the caster is not built; say so in a DEBT line if a spell needs it.
2. **How it runs**: `engine/casting.js`, after the cast's own steps are queued, begins a second frame on the same effect (`src.fx`) with `zone.caster` (grown by the slot like the zone's steps, and with the cast's `choice` applied) aimed at the caster alone. The steps put their parts on the zone's `fx`, exactly as `target: { self: true }` steps do. An open spell (`again.open`) has none. The zone's own steps are unchanged: `zone.effects` if it has them, else the cast's `effects`.
3. **The caster is not hit by its own aura**: `zones.js` `holds` already says a creature is never in the zone it follows (`c.id === t.id`); kept, with a test.
4. **What the engine does when the caster moves** (reported, not changed): the Emanation moves with the caster, and `entered` compares who was in a zone before a move with who is after it, so a creature the caster walks up to **has entered** the aura and the zone goes off on it, as it does for Spirit Guardians today. A rule such as the Investiture's "not when you are the one who moves" is not kept by the engine; `zone-caster.test.js` pins what it does. The owner's pack should keep that sentence in a `manual` step or accept the difference; a rule for it is a change to emanation movement and is not in this job.
5. **State**: no new field on the state (`fx.parts` and `fx.zone` as before), so no migration and no version bump; a saved game with the aura round-trips (`zone-caster.test.js`). Players are sent nothing new (the parts on the caster are as any self spell's), so no `twin()`.
6. **Content**: the reader (`content/reader.js` `zone`) says "the caster gets the steps listed next, and they last with the zone". The sample pack gained Cinder Mantle (resists cold, sheds light, 1d6 fire on a creature that enters or ends its turn within 5 feet): the pinned hashes in `homebrew-subclass.test.js` moved (player 13ca709b3c to db4c043b5d, DM 91cf9ee561 to 87abf18baf), the smoke's counts moved (29 entries, 19 auto), and `dryrun.test.js` and `hb-cli.test.js` count 29 spells. `reader.test.js` has a fixture (Ember Mantle) and `reader-golden.txt` grew by its 20 lines. No SRD spell needed it (read in `srd52-flow.txt`: Spirit Guardians' aura changes nothing about its caster, and Aura of Life and Holy Aura give their modifiers to creatures in the Emanation, not a zone's steps to foes). Test: `packages/rules/test/zone-caster.test.js`.
## Build notes: #1042, more of the weapon's die on a Critical Hit

- The op `critDie` (schema.js `OPS`), on `damage.dealt`: `{ on: 'damage.dealt', op: 'critDie', value: 1 to 3, when: ['melee', 'attack.weapon'] }`.
  A Critical Hit with a weapon rolls `value` more of the weapon's own damage die (the first die of its damage, say the d8 of a longsword), each once,
  not doubled, and adds them to the damage (the 2014 Half-Orc's Savage Attacks). `when` must hold `attack.weapon` (an Unarmed Strike and a spell's attack
  roll are not a weapon's); `melee` is the author's to add. `modifiers.js` totals it as `out.critDie`; `engine/resolve.js` `resolveAttack` rolls it where the
  Brutal Strike die is rolled. No state field and no record field: a feature's modifier is what already carries it, so the view needs nothing new.
- `crit` and `critOn` are not it: the op `crit` (on `attack.received`) makes a hit against the creature a Critical Hit; `critOn` (a record field) lowers the
  d20 roll that is one. Neither adds a die. The SRD has no feature that is exactly this (5.2 has no Brutal Critical; Savage Attacker rerolls the weapon's
  dice; Brutal Strike adds a die on a hit), so no SRD entry uses it. A monster's trait may not carry it: a creature's own attack is its action's steps, and rolls no weapon die.
- The reader said "never applies" for a `melee` or `ranged` tag on `damage.dealt` even in a character's trait, which can judge it from the sheet's attack; it now says
  only what the spell case says (judged for a character's own attack, not for a spell or a creature's action).

## Build notes: #1042, an innate spell cast at a fixed level

- `freeCast.level` (1 to 9), on a freeCast of named spells (`{ spells, level }`): every spell it names is cast as if from a slot of that level, with no slot spent, so its
  dice, targets and duration scale as the spell's `higher` says (the 2014 Tiefling's Hellish Rebuke "as a 2nd-level spell"). Linted: no lower than the level of each spell it
  names (species and subclass features by `ctx.spell`, a homebrew feat's against the SRD's spells, a pack spell in its own pack's linter), not a cantrip, and not beside `cost`
  (a cost that pays a slot casts at that slot's level). `engine/casting.js` sets the cast's `slot` from it and refuses a spell outside that range at the cast.
- **Not done: a Reaction spell through a free cast.** `casting.js` still refuses a Reaction spell cast by hand (`sp.time === 'reaction'`), and `reactions.js` offers only a slot's
  cast as a standing instruction, so the Tiefling's Hellish Rebuke cannot be taken through its free cast at any level (DEBT T127). `freeCast.level` is built and played on a spell
  with a casting time of its own.

## Build notes: #1042, a zone that goes off only when a creature moves

- `zone.still: true`, on the zone of a spell whose area is an Emanation and that goes off on `enter`. SRD 5.2.1's Spirit Guardians says "whenever the Emanation enters a
  creature's space and whenever a creature enters the Emanation", so a zone without `still` keeps counting a creature the Emanation comes to hold as having entered. With
  `still`, `zones.js` `entered` passes over a creature that stands where it stood before the move: the caster walking up to it does nothing; the creature's own move
  (or a push, a teleport, a fall) is entering. Ending a turn in the area is unchanged. The zone record keeps `still` (the spell cast builds it, as `with` and `foes`),
  withheld from players in `view-fields.js` `ZONE_FIELDS`: that one line is the only file outside the issue's list, and a test (`view-fields.test.js`) fails without it.
- Not for a feature's action zone (its keys are `on`, `once`, `atCast`, `spare`), nor a sphere that is rolled: only the Emanation follows its caster onto a creature.

## Build notes: #1048, four vocabulary additions for a party (part 1: what dealt the damage)

- `when: ['attack.weapon']` and the new tag `attack.nonmagical` are judged at `damage.taken`. `damage()` (`engine/resolve.js`) takes `source: { weapon, magical }` and gives it to the
  `damage.taken` gather; `resolveAttack` says `weapon` (not a spell, not an Unarmed Strike) and `magical` (a spell, or a record with `magic: true`: a magic item, or an imbue with
  `plus` that `armed` read); a damage step of `effects.js` says `weapon` (its attack's `kind`), and `magical` true for a spell's own damage, false for a creature's own weapon attack,
  and nothing for a spell's weapon attack (Booming Blade: the weapon is the caster's, and the engine does not know it there). Damage with no source (the DM's `harm`, a fall, a trap,
  an area) is judged by neither tag: a modifier that asks for one never applies to it, never a guess. A modifier with neither tag resists every source, as before.
- The source is one for the whole instance of damage: a rider of another type that lands with a weapon's hit is resisted by its own type, not by the weapon's.
- For: the older Blade Ward (`types` B/P/S, `when: ['attack.weapon']`), Investiture of Stone (`when: ['attack.nonmagical']`). An Unarmed Strike is not "a weapon" here (`attack.weapon`).
  SRD 5.2.1 has no spell or monster that needs the tags (no "nonmagical attacks" Resistance in its text, nor Elemental Weapon or Flame Arrows); a monster that resists only nonmagical damage would need them.

## Build notes: #1048, part 2: an imbue with extra dice and a count of uses

- `imbue.extra` (dice such as `1d6`, or `{ bySlot: { 3: '1d4', 5: '2d4' } }`) and `imbue.extraType` (a damage type, or `chosen`, filled from the cast's `choice: { of: 'damageType' }` as a damage step's type is):
  each hit with the imbued weapon adds a part of that dice and type (doubled on a Critical Hit, resisted by its own type). `imbue.uses` (1 to 100, with `extra`) and `imbue.per`
  (`hit`, the default, or `attack`) count how many hits, or attacks hit or miss, the extra dice last for; the last one ends the imbue (`useUp`), after its own damage is dealt.
  The count is kept on the part (`imbue.uses`), which a player is sent only for a creature they see (a hidden creature's effect is not sent at all: `twin-worlds.test.js`, "imbue extra dice").
- `imbue.js` `extrasOf` reads them; `engine/resolve.js` `spendExtras` rolls and spends them in `resolveAttack`. An attack at a wall (`hitWall`) does not add them or spend a use.
- Nothing in SRD 5.2.1 uses it (no Elemental Weapon or Flame Arrows in the SRD text): the tests and the reader goldens carry invented spells, and the party's own are entered in the private pack.

## Build notes: #1048, part 3: a Reaction to taking damage of some types (Absorb Elements)

- `reaction: { on: 'damaged', of: [damage types] }` on a spell with `target: { self: true }` and `choice: { of: 'damageType' }`. It is set off by the caster taking damage of one of those types from any
  source (`engine/resolve.js` `absorbAgainst`, at the top of `damage()`, before Resistance is worked out), and is cast by the caster's standing instruction like Shield: `never` by default, `always`, or `ask` (the
  damage waits, the question names the type, the answer's slot pays). The type taken is the cast's choice: `effects.js` `chooseDamageType` puts it where the steps say `chosen` (a modifier's `types`, a damage
  type, an imbue's `extraType`). So the Resistance step (`{ on: 'damage.taken', op: 'resist', types: ['chosen'], ... ends: { on: 'turnStart' } }`) holds for the very damage that set it off, and until the start of the
  caster's next turn. `reactAgainst` (Hellish Rebuke's way, aimed at the creature that did it) skips a spell with `of`.
- Damage of more than one listed type at once is the player's pick, as Superior Hunter's Defense: the DM is told and nothing is cast. Damage from the DM's `raw` Hit Point setting, or that pierces (Overchannel), sets nothing off.
- The extra die on the next melee hit is a `damage.dealt` modifier with `uses: 1`: `dealt()` (engine/rolls.js) now spends a `uses: 1` modifier it applied (before, only rolls that asked for `used` did). `scaleSteps` grows the dice of the first
  `damage.dealt` dice modifier among the steps by `higher.slot.damage`, wherever it stands (it read only the first modifier step).
- No twin: the reaction is aimed at its caster and tells no source (no `by`, no `against`), so a hidden attacker adds nothing to what the players are sent beyond the damage they take.
- Known: the reader says the engine "never applies" a `melee` tag in a spell's `damage.dealt` modifier (it is judged only for a character's attack from its sheet, which is where Absorb Elements' hit is made).

## Build notes: #1048, part 4: ground that is difficult for everyone but its caster

- `terrain: { difficult: 'others', size: 15 }`: the Emanation of `difficult: 'foes'` (Conjure Minor Elementals), made Difficult Terrain for every creature except its caster, allies included
  (Investiture of Ice). The same rules for the lint (a size, nothing else, a lasting spell aimed at its caster), the layout (`casting.js`) and the hidden caster (`terrain.js` `difficultAt`: a party
  creature's walk cost does not tell of a caster the party does not know of, and the DM is told). Nothing else in `terrain` changes.

## Build notes: #1050, Eyebite (a later action that remembers who saved, and a choice made each time)

Eyebite ("One creature of your choice within 60 feet that you can see must succeed on a Wisdom saving throw or be affected by one of the following effects of your choice ... On each of your turns until the spell ends, you can take a Magic action to target another creature but can't target a creature again if it has succeeded on a save against this casting") was `manual`. It is now `assist`. The survey in #1021 said it repeats the cast's own steps, so `again: { time: 'action', aim: 'new' }` was the right form; what it lacked is three small things, each a key of the closed vocabulary.

1. **`again.unsaved: true`.** The spell's lasting effect keeps the ids of the creatures that succeeded on a save against this casting, `fx.saved` (effects.js `keepSaved`, on the save step's success after Legendary Resistance has had its word, and on a `sure` or `careful` success). The later action refuses a creature in that list, and one that still has a live part of the effect on it ("another creature"). A save a later action calls for is remembered too; a new casting is a new effect with a memory of its own. The lint allows the key only on a spell aimed at creatures that has a `save` step, with `aim: 'new'` (not `same`, `open` or `move`, and not with steps of its own). `fx.saved` is a field of the state's effect that `viewEffects` never names, so no player is sent it (it can hold the id of a creature the party no longer knows of). A player names only creatures the party knows of, and `apply()` has refused any other already, so the refusal text names only a creature they know.
2. **A choice made again each time.** The `again` action takes `choice`, checked as a cast's is (`chooseWords` in engine/casting.js), before anything is spent, for a spell whose own steps run again (`aim` new or same); a later action with steps of its own has no choice. The steps are filtered by it (`chooseIn`) as the cast's are.
3. **`choice: { of: 'condition', from }` with `ifChoice`.** `ifChoice` now lists values of a condition choice (the spell's `from`, three here: Unconscious, Frightened, Poisoned), so the three effects are three steps, each for the one chosen. `ends.keeps` is now allowed on `ends: { on: 'damaged' }` (it was for turn boundaries only): Asleep's Unconscious ends when the creature takes damage and the spell, with its later action, goes on, as Heat Metal's does when its part ends.

**What the engine does.** The save (Wisdom, the caster's DC), the chosen condition on a failure (Unconscious that ends on any damage, Frightened, Poisoned), all for the spell's time and ending with it or the loss of Concentration; the later Magic action at another creature with its own choice, spending the action and no slot; the refusal of a creature that saved and of one still held. **What stays with the DM** (the entry's `manual` steps and text): waking a sleeper that another creature takes an action to shake awake (the engine has no action that ends a condition on another creature; Sleep's and Symbol's entries leave it to the DM too); Panicked's Dash "away from you by the safest and shortest route" (no forced movement of that shape is built; Fear's entry leaves it to the DM too): the part carries an `eachTurn` `manual` step, so the DM is handed a reminder at the start of each of that creature's turns; and ending the fear once the creature is 60 feet away where it cannot see the caster.

**Not built.** The client's "again" row does not ask for the choice (DEBT W87 (2)); the cast's range is entered as 60 feet where the SRD says Self (the engine measures the target from the caster); the effect does not know that a Panicked creature has fled, so its Frightened part stays until the spell ends or the DM removes it.

Tests: `packages/rules/test/eyebite.test.js` (the entry, the lint, Asleep, Panicked, Sickened, the memory, the choice's refusals; each fails without its key), `reader.test.js` golden (Dread Gaze), and `packages/server/test/twin-worlds.test.js`, "eyebite memory (twin)": a hidden creature's id in the memory (alive, dead, gone) against none; it fails when `viewEffects` is made to send `saved`. No existing test changed beyond the reader golden's new fixture.

## Amendment: a higher slot grows more (#1060)

Three more things grow with the slot a spell is cast with, each a key of `higher` and each read from the SRD's "Using a Higher-Level Spell Slot" lines. All three are in `schema.js` (`lintHigher`, closed keys and ranges), `effects.js`, `engine/casting.js` and the reader.

1. **`higher.duration: { "<slot level>": "<duration>" }`.** The duration from that slot level up: the engine takes the entry at the highest level that is no higher than the slot cast, and the spell's own `duration` below the first. Hunter's Mark (3: 8 hours, 5: 24 hours), Dominate Beast (5: 10 minutes, 6: 1 hour, 7: 8 hours), Dominate Monster (9: 8 hours). Chosen over a per-level number (`slot.hours` is that, for Magic Circle's "1 hour more for each level") because the SRD gives these as a table of steps. The lint: each key a slot level above the spell's own, to 9; each value a plain duration (a number of rounds, minutes, hours or days) longer than the one before it, the spell's own first; the spell must last; not together with `slot.hours`. `effects.js` `durationAt(def, slot)` answers (and still does `slot.hours`); `casting.js` uses it for the lasting effect, for the "lasts" note and for Extended Spell, which doubles the duration of the slot cast (at most 24 hours). Durations are held to `HOMEBREW_DURATIONS` like any other.
2. **`higher.slot.size: feet`.** Feet added to `target.area.size` for each slot level above the spell's own (Fog Cloud +20, Confusion +5). `effects.js` `areaAt(def, area, slot)` copies the area with its new size; `castSpell` swaps the profile's `area` for it once the slot is known, so the cells laid out, the zone (`fx.zone.area`) and the terrain (`fx.terrain.area`) all grow together and the shared spell profile is never changed. The lint: a multiple of 5, on a spell with one sized area (no `space`, `count` or placed wall), and the area at a 9th-level slot at most 1,000 feet. Range `slot.size` 5 to 40 in `HOMEBREW_RANGES` (the SRD's largest is 20).
3. **`higher.slot.allDamage: true`.** `higher.slot.damage` grows the first damage step only, as it always has. With `allDamage` it is added to every damage step outside an `eachTurn` (the ones inside already grow with the first, below). Flame Strike's "The Fire damage and the Radiant damage increase by 1d6" is the case. Chosen over a growth for each step because it is the smaller change: one flag, no new key on steps, and nothing already entered moves. The SRD spells with `higher.slot.damage` and two or more damage steps are Divine Smite (the Fiend or Undead extra is a second step), Searing Smite and Conjure Elemental (the second is an `eachTurn` step, grown already), Ice Storm (the cold does not grow: the SRD grows the Bludgeoning only), Acid Arrow (the second is the half dealt on a miss) and Flame Strike. Only Flame Strike carries the flag, so the other five are as before (a test pins that). The lint wants `damage`, two or more damage steps, and in each plain dice of the same size as the dice added.

Tier: Flame Strike is `auto` (nothing is left for the DM). Hunter's Mark, Dominate Beast, Dominate Monster, Fog Cloud and Confusion stay `assist`: the DM still has the commands, the Advantage on the hunt, the wind, the 1 and the creatures the party does not know of. Tests: `packages/rules/test/higher-slot-more.test.js`; the reader golden has one fixture of each (`reader.test.js`).

## Build notes: #1062, Haste (Speed doubled, the wave of lethargy, and what is left)

Haste ("the target's Speed is doubled, it gains a +2 bonus to Armor Class, it has Advantage on Dexterity saving throws, and it gains an additional action on each of its turns ... When the spell ends, the target is Incapacitated and has a Speed of 0 until the end of its next turn"). Two of the three things the DM did are now the engine's; the third is not (DEBT T130), so Haste stays `assist`.

1. **`mul` on `speed`.** The op `mul`, only `{ on: 'speed', op: 'mul', value: 2 }` and only as a modifier step. `modifiers.js` keeps the product (`out.mul`) and `speedOf` works a Speed out as its own number plus what is added (or what is set), then multiplied, then bounded: every way of moving is doubled, a Speed of 0 stays 0, and a Speed set to 0 (a condition) stays 0.
2. **`afterEnd: [steps]`.** A step for a spell that lasts: it marks the creature it works on with the steps to run on it when the lasting effect ends. Only `condition` and `modifier` steps inside (one to three), each with `ends: { on: 'turnEnd' }`. The mark is kept on the effect (`fx.after: [{ target, steps }]`), not on a part, because players are sent an effect's parts and nothing of what it will do at its end (nothing new is sent). `durations.js` `endEffect` is the one place every ending goes through (its time running out, Concentration lost, Dispel Magic, the DM ending it, a second Concentration spell), so after the effect is gone it calls `ON.after`, which `engine/casting.js` sets: if the creature is alive, the steps run on it, by the effect's source, as an effect of their own with the spell's name (a `bound` one in a fight: its parts end at the end of the creature's next turn; out of a fight there are no turns, so the endings are dropped and it lasts a round of the clock, 6 seconds). If the effect ran out as the creature's own turn began (a Haste cast on its caster ends at the start of the caster's turn), that turn is its next turn: its parts carry no `born`, so that turn's end ends them, and the turn's budget (made after the endings run) is empty. A creature that is dead gets none; a fight ending takes it off as it does any ending that waits for a turn.
3. **The extra action** was left for #1066 (DEBT T130, below).

Pins moved: the sample pack's Stone Hide gained a `mul` modifier and an `afterEnd` step (`homebrew-subclass.test.js`: both hashes), the reader's golden (`many-blessings`: `reader.test.js`, `reader-golden.txt`) and `reader-kinds.test.js` (no golden monster uses either). Tests: `packages/rules/test/haste.test.js`.

## Build notes: #1066, Haste's extra action (DEBT T130)

Haste's "additional action on each of its turns ... only the Attack (one attack only), Dash, Disengage, Hide, or Utilize action" is the engine's now; Haste is `auto` (nothing is left to the DM).

1. **`extraAction: [kinds]`.** A step for a spell that lasts; kinds from `attack`, `dash`, `disengage`, `hide`, `utilize`, each once (`schema.js` `EXTRA_ACTION_KINDS`). It puts a part `{ target, extra: [kinds] }` on the lasting effect (`effects.js` `extraAction`), so it goes with the effect however the effect ends. The part is sent to players like a modifier part (nothing in it is hidden); `view-fields.js` needs no new row, as `budget.extraUsed` rides in the budget a player is sent for the creature whose turn it is.
2. **Worked out, not added.** `engine/shared.js` `extraLeft(s, e, kind)`: true on the creature's own turn while it has a part naming the kind and `budget.extraUsed` is not set. The budget is made afresh each turn, so an unused extra action is lost; a cast in the creature's own turn that grants one makes it usable at once. `blocked(s, e, time, kind)` and `need` take the kind and let it through when `budget.action` is 0 (only for `time === 'action'`). The kinds that never ask (Magic, Dodge, Search, Help, Ready, a spell, a feature that costs an action) are refused as before.
3. **Paying: `payAction(s, e, kind)`.** Dash, Disengage, Hide and Utilize spend the extra action first (it can be used for nothing else); the Attack action spends the main action first. The extra Attack action gets no Extra Attack pool (`attacks.js`: `b.attacks` is not set when the extra action paid), so it makes one attack only. Utilize is the object interaction after the free one (`characters.js` `interaction`/`pay`/`interactionOf`, `features.js` `use` and its offers) and doffing or donning a Shield. A monster's plain attack action (`takeAction`: no Multiattack, no recharge, no uses) is the Attack action too.
4. **Halt and Confusion.** `resolve.js` sets `budget.extraUsed` wherever it zeroes `budget.action` (Halt, Grovel, Drop, Confusion's 1 and 2-6 rolls and 7-8 with nobody to hit), and on the 7-8 roll with a foe, whose one attack is the Attack action's.
5. **The AI.** `ai.js`: `withActions` (monsters) makes one more plain attack with the extra action once the main action is spent, closing in first, or Dashes when nothing reaches; `withAttacks` (flat attack records) treats the extra Attack and the extra Dash as available. A Dash is paid from the extra action first, so the main action is still there to attack with. The companion brain does not (DEBT T131).
6. **Client.** `actionpanel.js`: the Dash, Disengage, Hide, Utilize (Shield) and attack rows pass their kind to `blocked`, so they are offered when only the extra action is left; the status line shows an "Extra action" pill while one is unused.

Pins moved: the sample pack's Stone Hide gained an `extraAction` step (`homebrew-subclass.test.js`: both hashes), the reader's golden (`reader.test.js`, `reader-golden.txt`) and `reader-kinds.test.js` (no golden monster uses it). `todo.test.js`: Haste was the example of an assist spell that leaves the DM a card; it makes none now, and Charm Person stays the example. Tests: `packages/rules/test/haste-action.test.js`; client: `packages/client/test/actionpanel.test.js`.

## Build notes: a save by creature type (#1072, DEBT T132)

"A Construct has Disadvantage on the save" (Shatter), "A Plant creature automatically fails the save" (Blight), "Constructs automatically succeed on the save" (Flesh to Stone) are the engine's now; those three spells keep `assist` for what is left (loose objects, a plant that is not a creature, Flesh to Stone's later saves).

1. **`types` on a `save` step.** `types: { <creature type>: "advantage" | "disadvantage" | "fail" | "succeed" }` (`schema.js` `SAVE_BY_TYPE`, the linter, `STEP_KEYS` and `HOMEBREW_TYPES` `step.save`). No number in it, so no `HOMEBREW_RANGES` entry.
2. **Read.** `effects.js`, the save step: the target's type is `kit.creatureType(t)` (a pack monster's `type`, else a character is a Humanoid; a form, Wild Shape or Polymorph, does not change it: DEBT T132). Advantage and Disadvantage go in as the step's own (Disadvantage shares the slot Heightened Spell uses; Heightened wins, and both are Disadvantage); `fail` and `succeed` roll nothing: the save event has `roll: 0`, `auto: <type>` and the DC as the total on a success, then Legendary Resistance has its word on a failure (an automatic `fail` or `succeed` skips `savingThrow`, so one-use save modifiers such as Bless are not spent and Evasion does not apply), and a success takes the `half` or `onSuccess` branch as a rolled one does. A target whose type is null (no `tpl` type, not a character) is handed to the DM with a `manual` event and rolls as normal.
3. **Reader.** One line for each type: "A Construct has Disadvantage on the save."
4. **Content.** Shatter (Construct disadvantage), Blight (Plant fail), Flesh to Stone (Construct succeed). The other SRD clauses of the same kind are in magic items and monsters (Mirror of Life Trapping, Sword of Life Stealing, the sprite's Heart Sight, the Talisman of Ultimate Evil's Celestial clause); none was changed, DEBT T132.
5. **Pins moved.** The sample pack's Frost Burst save gained `types` (`homebrew-subclass.test.js`: both hashes). The new test is `save-by-type.test.js`.


## Build notes: #1074, "can't benefit from the Invisible condition" (DEBT T134)

Faerie Fire ("objects and affected creatures ... can't benefit from the Invisible condition"), Starry Wisp (a hit: until the end of the caster's next turn) and Shining Smite (for the duration) take the benefit of Invisible away from one creature while it keeps the condition. The same clause is in Mind Spike, but there it is "against you" (the caster only) and it also stops the target hiding from the caster; that is not built (DEBT T134). The SRD has no other spell or monster with it (`grep -n "benefit from the Invisible" reference/srd52/srd52-flow.txt`: Faerie Fire, Starry Wisp, Shining Smite).

1. **`{ on: 'invisible', op: 'deny' }`.** A modifier step (`schema.js`: `OPS` gained `deny`; `lintModifier` allows it on the hook `invisible` only, as a step of a spell's effect, with no other key; a monster's trait or a character feature cannot have it). The hook `invisible` already had `immune` on the viewer (See Invisibility); `deny` is on the creature that is denied.
2. **Read in one place, `modifiers.js` `denied(s, e)`:** a part of a lasting effect, not ended, on the creature. Not through `modifiers()`, which is where it is asked from. It is read by:
   - `sources` (modifiers.js): the Invisible condition's modifiers are left out, so its attacks have no Advantage, attacks against it have no Disadvantage, and its Initiative has no Advantage. The condition itself stays (`has` is true; a spell that ends when it is lost is unchanged; when the denial ends the condition counts again).
   - `sees` (sight.js): a creature that cannot benefit from Invisible is not unseen for it, and the Hide action's "Invisible against its enemies" (`hiddenFrom`) hides nothing from it. Every rule that asks whether a creature can see another (the attack roll's unseen attacker or target, Opportunity Attacks, targeting, the party's view under the los and light rules) goes through `sees`, so Faerie Fire's "Advantage if the attacker can see it" (tag `target.seen`) now holds for one that was Invisible.
   - `rollInit` (engine/world.js): a creature that took the Hide action rolls no Advantage on Initiative for it.
   - `vision.js` `signature`: the denial is in the key of the party's view, so that it is worked out again when only the denial changed (Starry Wisp sheds no light in the engine).
3. **What a player is sent** is unchanged in kind: `view.js` needed no change. The creature is in the party's view if `canSee` says so, as any seen creature is, and nothing else that gives it away is sent: the part is on a creature a player is sent as 'seen' (visible conditions only) or 'hidden' (nothing), and `deny` is never in a player's view of it. A creature the party does not know of (an unexplored region, or hidden by the DM) stays unknown whether or not it is outlined or denied (`twin-worlds.test.js`, "faerie fire", alive and dead).
4. **Content.** Faerie Fire: the `condition` immunity it had (which also stopped Invisible being put on during the spell) is now `deny`. Shining Smite: `deny` and the 5-foot Bright Light (a `light` step), so only the trigger (a hit first) is the DM's. Starry Wisp: `deny` with `ends: { on: 'turnEnd', of: 'source' }` ("the end of the caster's next turn"); the Dim Light stays the DM's, because a cantrip that does not last has no lasting effect to hang a light on. All three stay `assist` (objects in Faerie Fire's cube; the trigger; the light).
5. **Reader.** `OP_WORDS.deny` and a sentence for the hook `invisible` with `deny`; the golden gained one fixture (`bright-outline`). `reader-kinds.test.js` leaves `deny` out of the monster ops, as `mul`: a monster cannot have it.
6. **Tests.** `deny-invisible.test.js` (the engine, the three spells, Initiative, hiding, the view). Moved: `spell-retier-party.test.js` (Shining Smite no longer hands the DM the light and the Invisible rule).
7. **Left.** DEBT T134.

## Build notes: #1078, Banishment (a creature sent off the map, and back; DEBT T135)

Banishment ("transported to a harmless demiplane for the duration ... When the spell ends, the target reappears in the space it left or in the nearest unoccupied space ... an Aberration, a Celestial, an Elemental, a Fey, or a Fiend doesn't return if the spell lasts for 1 minute") had only its save and Incapacitated; the DM took the creature off the map and put it back.

1. **The step: `{ banish: true, home?: [creature types] }`.** In `STEPS` (`schema.js`), for a spell that lasts (the linter says so otherwise, as for `resize`), a `save`'s `onFail` or any list. `home` lists the types that do not return when the effect ran its whole time (each of `CREATURE_TYPES`, once); without it the creature always returns. `LATER_NOT` has it (a later action does not run it). A creature's action cannot (no lasting effect to hang it on). Run by `effects.js` through `KIT.banishFrom` (`engine/resolve.js`); with no lasting effect to hang on it hands the DM the removal.
2. **Where the creature is kept: where Meld into Stone keeps its caster.** It stays in `state.entities`, with the `melded` mark `{ fx, banish: true, at }` (the effect that holds it, and the space it left), and the effect gets a part `{ target, banish: { home, full? } }` (`durations.js`). `melded` is the engine's mark for "set aside by a lasting effect", and every place that asks who is here already honours it: `living` (shared.js; it fills no space, is not aimed at, caught in an area, found or blocked by), sight and vision (it sees nothing and is seen by no one; a party creature gives the party no sight), zones, `classify` (a foe is `hidden`), legendary windows, reactions, the AI (a banished monster ends its turn). A separate mark would have needed each of those files, and most are not the task's. Two things differ from stone: `control` (shared.js) refuses everything but `endTurn`, `reactions` and `react` to a creature whose mark says `banish` (so `unmeld` and a cast are refused), and a cut of the wall does not expel it (the mark has no `level`).
3. **Initiative: it stays in the order.** The SRD says only that it has Incapacitated while there, so it takes no turn (its turn is ended for it: the AI does it for a monster, the DM or its player does it for a party creature) but keeps its place, as a creature that is Incapacitated does; when it returns it is where it was, rolls no new Initiative and does not "join" the fight. A fight whose foes are all away does not end: they are not beaten (`fighters` counts them), and the rounds still pass.
4. **The end: `ON.banishEnd`** (`durations.js` calls it from `endPart`, `engine/resolve.js` sets it, as `ON.meldEnd`), by whatever ends the effect: Concentration lost or dropped, Dispel Magic, the DM's `endEffect`, the time. It returns the creature through `teleport` (the engine's arrival: the space it left, else the nearest unoccupied one on each ring, `STEP_MAX`; a creature its side does not know of is not moved, the DM is told). A creature that returns where the party does not know of it stays out of the fight's order and the DM is told, as for the stone.
5. **The five types.** `expire` (durations.js) marks each `banish` part `full` when the effect's time ran out (Concentration broken or a dispel does not). A creature whose type (`creatureType`) is in `home` and whose part is `full` is marked `melded.gone` and removed by `settleBonds` after the action, by `vanish` (the engine's removal of a bonded creature: `vanished` event, its effects ended, out of the order, counted as a foe that left the fight; a creature the party could not see leaves a hidden, dead husk as any unseen vanish does). The DM is told, as a `manual` event, that the SRD sends it to a random location on a plane of its type (the DM's choice): that choice is why the spell stays `assist`.
6. **What players are told.** A `note` event with `banish: true` and `who` (not `id`: the record marks every event that names a creature the party cannot know of, and this one is melded by then), `seen` when the party knew of the creature just before, `party` when it was theirs. `view.js` tells a `seen` one as `{ type: 'note', text }` (the name the party knows it by) and nothing otherwise. The save and the condition events of the same creature are not told, as any event of a creature the party cannot see. The creature, its place in the order sent to players, and the effect's part are in no view while it is away. On its return it is told as any creature that appears. The client shows the text as it shows any note; it has no beat of its own for it (not checked in a browser).
7. **Content.** Banishment: `{ condition: incapacitated }` and `{ banish: true, home: [aberration, celestial, elemental, fey, fiend] }` in `onFail`, tier `assist` (the plane is the DM's). The reader says the step (`reader.js`), the sample pack has `hb-sample-far-shelf`, and the golden gained one fixture (`far-sending`).
8. **Not covered here.** A hold on or by a banished creature (a grapple's condition) is left as it was; a ride ends. The removal goes as an unseen one if the party did not know of the creature when it was banished (`melded.known`), whatever it could be seen as at the end. Dispel Evil and Good's Dismissal ("sent back to its home plane": no duration, no return, a save with its own rule for the plane) and Divine Word ("sent to their home plane": instant) are permanent sends, not a stay that ends: the step needs a lasting effect and returns the creature, so they stay as they are. Maze (`spells-8.js`) also takes a creature to a demiplane, with a Study action to leave: not asked for. `docs/DEBT.md` T135.
9. **Tests.** `banishment.test.js` (the engine, the five types, the lint, what players are told) and `packages/server/test/twin-banish.test.js` (away, back, gone for good and a Humanoid back after the minute, for a creature the DM hid and one in an unexplored region). The twin cannot hold for the cast itself: a hostile cast outside a fight starts the fight and needs a party creature in range, and one inside a fight is made by a creature in the order, which the fight reveals; so the hidden world is made by the engine's own step and what follows is played through `apply()`.

## Build notes: #1081, a repeated save counted to a number (Flesh to Stone, Contagion)

Flesh to Stone ("makes another Constitution saving throw at the end of each of its turns. If it successfully saves against this spell three times, the spell ends. If it fails its saves three times, it is turned to stone ... The successes and failures needn't be consecutive; keep track of both") and Contagion (three successes end the spell on the target, three failures and it lasts 7 days) were `assist`: the first save only. Built on the repeat save a condition already has (`ends: { on: 'save', save, at }`, `durations.js` `boundaryRun`), not beside it.

1. **The key: `ends.tally`** on a condition step's ending that is a repeat save at a turn boundary (`at`: `turnStart` or `turnEnd`), a whole number 2 to 5 (`HOMEBREW_RANGES['ends.tally']`), in a spell that lasts. With it `ends.onFails` (one or two `condition` steps with nothing but the condition) and `ends.stays: true` (only with `onFails`) may be given. The linter says all of it (`schema.js`); `onFails` is a step list, so it is in `STEP_LISTS` (depth, the homebrew converter) and has a length ceiling of 2.
2. **Where the counts live: on the part.** The part the condition made (`{ target, cond, ends, dc, born }`) gets `tally: { ok, bad, done? }` at its first save (`durations.js` `tallied`). The save is made as any repeated save is (the part's `dc`, Legendary Resistance, Advantage and Disadvantage, magic), and then counted, not nudged: a success is `ok + 1`, a failure `bad + 1`, in any order.
3. **Three successes** end the part and every other part of the effect on that creature ("the spell ends"); the effect ends when nothing is left of it (`spent`), as it does for the one target, so Flesh to Stone's Concentration goes with it. **Three failures** set `done` (the saves stop, `boundaryRun` skips the part) and run `onFails` on the creature (`ON.tallyFail`, `engine/resolve.js`): the steps run as an action of the spell's caster, against the same lasting effect, so the Petrified condition ends with it. With no `onFails` (Contagion) nothing more happens: the part holds until the spell does.
4. **`stays`** (Flesh to Stone: "If you maintain your Concentration on this spell for the entire possible duration, the target is Petrified until ... Greater Restoration"): the parts `onFails` made are marked `stays`; when the effect's time runs out under Concentration (`expire`) the condition is let go of the effect and stays on the creature, with a note to the table; broken or dropped Concentration, or a dispel, takes it away with the rest (`Cure` with `petrified` is the way out, as it is for any Petrified).
5. **The first save's success** is data, not a key: `onSuccess: [{ modifier: { on: 'speed', op: 'set', value: 0 }, ends: { on: 'turnStart', of: 'source' } }]` ("its Speed is 0 until the start of your next turn"). A Construct's automatic success (#1072) takes the same branch.
6. **What players are sent.** The tally is a field of the part, and a part is sent whole only for a creature of the party (`view.js` `viewEffects`): a player is sent their own creature's `tally` and `ends` (with `onFails`), a seen foe's condition and nothing else, and a creature the party does not know of nothing at all. No event carries the count: the `save` events are the ones every save sends. `view-fields.js` names creature fields, not the parts of an effect, so it is unchanged. The state shape is unchanged (a new optional field on a part), so there is no migration.
7. **Content.** Flesh to Stone now `auto` (the first save, the Construct, the speed, the count, the stone and its staying are all the engine's); Contagion stays `assist` (the chosen-ability Disadvantage and "ending Poisoned needs a Constitution save" stay the DM's: DEBT T136). The reader says the key (`reader.js` `ending`). The sample pack has `hb-sample-grey-creep` (the homebrew smoke's 31 entries and its 20 auto, 10 assist, 1 manual).
8. **Tests.** `tally.test.js` (three successes and three failures, not consecutive, the saves stopping, Concentration lost, the stone staying at the full minute, the Speed on a first success, the lint and the reader, what players are sent) and `packages/server/test/twin-tally.test.js` (a creature the party does not know of, held by a hidden caster's Flesh to Stone: the tally climbs, it turns to stone and the saves stop, and it is let go; asserted to have happened in the hidden world). The twin holds by building the hidden world with the engine's own steps (`KIT.condition`, `turnEnded`), as `twin-banish.test.js` does: a hostile cast would reveal whom it catches.

## Build notes: #1083, a teleport that carries willing creatures (Dimension Door, Teleport)

Dimension Door ("You can also teleport one willing creature. The creature must be within 5 feet of you when you teleport, and it teleports to a space within 5 feet of your destination space. If you, the other creature, or both would arrive in a space occupied by a creature or completely filled by one or more objects, you and any creature traveling with you each take 4d6 Force damage, and the teleportation fails") and Teleport ("you and up to eight willing creatures that you can see within range, or a single object", range 10 feet; the Teleportation Outcome applies to all). The SRD 5.2.1 text of Dimension Door says nothing of a size or of carried gear, so neither spell carries a `size`.

1. **The key: `bring` on a `teleport` step**, `{ count, within, size? }` (`count` 1 to 16, `within` 5 to 25 feet in fives, in `HOMEBREW_RANGES`; `size` a creature size or `"caster"`, the largest that may come). Dimension Door is `{ count: 1, within: 5 }`, Teleport `{ count: 8, within: 10 }`. `within` is both how far from the caster a traveller may stand and how far from the destination it may land. (`with` was not used: a step already has a `with` that names a resource.)
2. **Who comes: the cast's `targets`**, the field a cast names creatures in (it is in `CREATURE_FIELDS`, so a player naming a creature the party does not know of is answered as for an id that is nothing, before anything else). Checked at the cast, before anything is spent (`world.js` `carryPlan`): a list of distinct ids, no more than `count`, none the caster, each alive, within `within` feet with nothing solid between (`creatures`), no larger than `size`, and **willing**. The destination must be named (`hex`). With no one named the spell is what it was.
3. **Willing** (`shared.js` `willing`, and `carryPlan`). The engine cannot ask a creature, so consent is read from who controls it. When a player casts, only a creature that same player controls (`ownerOf`: its own character, a companion of it) may come; another player's character, a creature the DM plays and a foe are refused with "not willing" (the refusal changes nothing). When the DM casts, a creature on the caster's side may come, a foe may not. A creature that cannot act (0 Hit Points, or any Incapacitated condition such as Unconscious or Paralyzed) cannot be willing and is refused. A charmed ally that would refuse is still the DM's to keep back.
4. **Where each lands.** The nearest space around the caster's arrival that fits it (`roomAt`), on the first ring that has one (up to `within`), not one a creature the caster's side knows of stands in, not one another traveller is given. A creature the side does not know of is never counted, so that neither a refusal nor a landing tells a player it is there. A cast with no room for a traveller is refused ("no room beside the destination"), as a known creature on the caster's own destination is.
5. **Arrival.** The caster arrives as it did; each traveller then arrives by the same `teleport` (`resolve.js` `bringAlong`), as one carried by another's effect, so a Magic Circle that bars a creature teleporting itself does not stop it, and the caster's stopping does keep them with it (they go if and only if the caster went). A space a creature the party does not know of turns out to hold: a traveller's space is the engine's pick, so the traveller shares it and the DM alone is told, for Dimension Door too (#1085, #1089: `bringClash` counts only creatures the caster's side knows of, and the engine never picks a space holding one). The SRD collision ("each take 4d6 Force damage, and the teleportation fails") stays for the caster's own chosen space (`teleport`, `blocked`).
6. **Teleport's outcome is shared.** A Mishap's 3d10 Force damage is dealt to the caster and to each traveller, rolled for each, at every Mishap; on On Target the travellers arrive with the caster; on Similar Area or Off Target the DM places the whole group (the note names them). The object, and a Large or smaller one carried, stay the DM's; the manual step says so.
7. **The reader and the linter.** The linter holds the key to its shape; the reader says who comes, how far, and the Teleportation Outcome sharing. `spellProfile(...).teleport.bring` says `{ count, within, size? }` so a client can offer the choice (a client job, DEBT T137). Item and free casts refuse `targets`, so they bring no one; Teleport's "no room" refusal applies even when Similar Area or Off Target would place nobody; "that you can see" is not checked. The sample pack's Shifting Step uses it (`size: "caster"`), which moves the pinned hashes in `homebrew-subclass.test.js`; it adds no entry, so the smoke's counts and tier line do not move.
8. **Tests.** `teleport-bring.test.js` (the lint, the ally landing beside the caster, willing and hostile, reach, the caster and duplicates and too many and the dead, size, no room, the collision of a companion and of the caster, Teleport's eight, a Mishap on each, Similar Area), a `hidden-ids.test.js` cast of Dimension Door, and a twin in `twin-worlds.test.js` (every space beside the destination holds a creature the party does not know of). `dd-companion-landing.test.js` and the twin for a hidden creature on a companion's landing (#1085, see below).

**Amended by #1085 (a companion's landing).** The space a companion lands in is the engine's pick, not the caster's, so the SRD collision would tell the players of a creature the party does not know of. `bringClash` now counts only creatures the caster's side knows of (which `carryPlan` already avoids, so in practice none): a companion whose space holds an unseen creature lands sharing it, as for a step without `blocked`, and only the DM is told (`manual`); the spell does not fail and nobody takes the 4d6. The caster's own destination keeps the collision, as the caster chose it (DEBT T137 (4)).

## Build notes: #1086, a modifier that holds only inside the aura (Pass without Trace, Aura of Life; DEBT T138)

Pass without Trace ("While in the aura, you and each creature you choose have a +10 bonus to Dexterity (Stealth) checks and leave no tracks") and Aura of Life ("While in the aura, you and your allies have Resistance to Necrotic damage, and your Hit Point maximums can't be reduced. If an ally with 0 Hit Points starts its turn in the aura, that ally regains 1 Hit Point"), read in `srd52-flow.txt`. Their auras are Emanations of 30 feet that go with the caster.

1. **`inZone: true` on a modifier step.** Only a modifier step of a spell that lasts, whose area is a single Emanation (no `zone`, no `higher` that grows the area); not on the caster's own copy (`to: "caster"`), which is always in its own aura. `rolls.js` `modifier` keeps the size of the Emanation on the part (`part.inZone: 30`, read from the spell's area; a cast with no such area hands the step to the DM) and drops the key from the modifier. The creature is not told where anyone stands: nothing is stored about who is in.
2. **Judged when the modifier is gathered.** `modifiers.js` `sources` leaves out a part with `inZone` unless its creature is within that many feet of the caster now (`inAuraOf`: the caster itself is in; otherwise `apart` as an attack measures, and not past total cover, as `aurasOn` judges the Paladin's auras). No caster (gone or dead) means nobody is in. So walking out, the caster walking away, and coming back need no bookkeeping, and nothing runs at a move. There is no zone record: the spell has no `on` to put on one, and a zone cannot have `choose`. A hidden caster's aura works as it is, with no `casterSeen` guard: what it gives or takes from a creature is the spell's real, observable effect, as a hidden caster's Fireball damage is, so a twin would differ by design. A merged or banished caster (`melded`) holds nobody.
3. **`atZero: true` on an `eachTurn` step.** The steps run only on a creature with 0 Hit Points as its turn starts (`effects.js` `turnSteps`; a down creature's steps already run first, resolve.js). Aura of Life's heal is `{ eachTurn: [{ heal: "+1", when: ["target.ally", "target.within:30"] }], atZero: true }`: the creature's own side, in the Emanation, as an attack measures, with 0 Hit Points. The part is on the creatures chosen at the cast, and is never sent to players (`turn` is already left out).
4. **Content.** Pass without Trace keeps its tier (assist): the +10 is `inZone`, the tracks are the DM's. Aura of Life keeps assist: the Resistance (`inZone`) and the 1 Hit Point are the engine's; the Hit Point maximums, and an ally that was not chosen at the cast, are the DM's. `target.atZero` was tried as a tag and dropped: a tag is judged at every hook, and a creature at 0 Hit Points cannot make a check, an attack or a save for the reader's tables to play. Aura of Protection and Aura of Courage already have `aura` on a feature. Holy Aura (`spells-8.js`) is left as it was (DEBT T138 (3)).
5. **The reader** says an `inZone` modifier holds only while the creature is in the Emanation, and an `atZero` `eachTurn` runs only on a creature with 0 Hit Points. The sample pack gained Hush Veil (a 15-foot Emanation, +5 to Stealth `inZone`), which moves the pinned hashes in `homebrew-subclass.test.js` (player `f4fe7b0562` to `c81dedd9bc`, DM `154aece097` to `773a47ab74`), the dry-run, `hb-cli.test.js` and the smoke's counts (32 spells, 21 auto, 10 assist, 1 manual).
6. **Players.** A part sent to a player has `inZone: 30` and no more; walking in or out changes no byte of what they are sent about the effect (`aura-in-zone.test.js`). No twin: nothing hidden is added to a view (the size is the spell's, the same on every cast, and where anyone stands is judged in the engine and shows only as a roll's total).
7. **Tests.** `aura-in-zone.test.js`: in, the edge, out, back in, the caster away and back, a creature not chosen, the caster dead, Resistance in and out, the 1 Hit Point (in the aura, out of it, and a creature that is up), an enemy, the view, the lint and the reader.

#### Build notes: area spells reach map objects (#1093)

Part A of the survey's group 2: what an area spell does to the things on the map. Built: **set alight**. Not built: **pushed** (Thunderwave), and part B (damage to objects, Shatter, Disintegrate, Faerie Fire's outlined objects).

1. **The step.** `objects: { ignite: true }` (schema.js `STEPS`), once for the cast, in the same once-only frame as `water` and `overgrow` (effects.js `begin`). It runs `igniteObjects` (resolve.js): the objects the cast's area reaches (world.js `areaObjects`) that have a state named `lit` are put in it with `setObject`, so their light, their links and the sight rules follow as for any object. The linter lets it stand in an instant spell with no zone whose target is one cone, sphere, cube or cylinder, and nowhere else (not in a zone's steps, an action's or a later action's).
2. **The area.** The cast's own cells (the `hexes` of its `cast` event), on any level; the height is the shape's own (a cone and a sphere by distance from where they start, a cube by its 10 or 15 or 20 feet above the base, a cylinder by its height); an object fills the 5 feet above its floor; a wall between the area's start and the object shelters it, as it does a creature.
3. **The guard.** Objects carry no flammable mark: only a `lit` state counts. Each such object's whole plan (itself and what its `links` would change, `objectPlan`) is checked first (`planBlocker`): if an object in it is not found yet (`hidden`), or a state in it blocks movement, the object is left as it is with its whole plan, and nothing is half done (`setObject` never fails mid-cast). The DM alone gets `partial` notes: what was left, and the other objects in the area that are not hidden and have no burning state. A cast that reaches no object adds no event, so no replay moves. An object in a room the party has not explored is lit like any other: the twin shows that nothing the players are sent differs (the event and the map patch are filtered by what they have seen).
4. **Spells.** Burning Hands (auto to assist: its text has the same sentence) and Fireball (assist) carry it; they stay assist because the engine cannot tell which other objects are flammable. Fire Storm (ten cubes the engine does not lay out), Flaming Sphere (touched by the sphere), Delayed Blast Fireball and Meteor Swarm are as they were; Wall of Fire's text has no such sentence. Fire Bolt, which sets alight what it hits, is a cantrip aimed at a creature.
5. **Pushed.** No action moves a map object (a DM's map edit does), so Thunderwave keeps the DM's objects. The step has no `push` key: the linter refuses one rather than accept what the engine would not do.
6. **Tests.** `area-objects.test.js` (the area, heights, walls, the guard, the linter, the entries), the twin in `packages/server/test/twin-worlds.test.js` (an unfound torch in a Fireball's sphere; it fails without the guard), the sample pack's Flame Column (the step in a sample spell), and the reader golden's Kindled Burst.

## Build notes: #1099, a Bonus Action a spell lends (Conjure Woodland Beings)

Conjure Woodland Beings ("you can take the Disengage action as a Bonus Action for the spell's duration") was `assist` only because the DM granted that Bonus Action by hand. Haste's `extraAction` (#1066) is the pattern.

1. **The step.** `bonusAct: [kinds]` (schema.js `STEPS`), kinds from `BONUS_ACTS` (dash, disengage, hide), each once, in a spell that lasts; no `when`. `effects.js` `bonusAct` puts a part `{ target, bonusActs: [kinds] }` on the lasting effect, beside the `extra` part, so it ends with the effect however it ends. With no lasting effect to hang it on the step is handed to the DM, as `extraAction` is. A zone's `caster` list may carry it (`zone.caster` allows `modifier`, `light` and `bonusAct`; its steps are linted as steps of a spell that lasts).
2. **Worked out, not stored.** `engine/shared.js` `bonusActsOf(s, e)`: the creature's own `bonusActs` (Cunning Action) plus every kind a live part (`!ended`) names for it. `actTime` takes the state and uses it, so `dash`, `disengage` and `hide` with `bonus: true` pass and spend the Bonus Action; Nimble Escape is unchanged. `engine.js` re-exports it for the client.
3. **The client.** `actionpanel.js` `bonusRows` offers "Disengage (Bonus)" from `bonusActsOf(S, e)`, so the caster has the row while the spell lasts and not after.
4. **Players.** The part is sent as any part is (`view.js` clones it; nothing in it is hidden), so `view-fields.js` has no row to add.
5. **The AI** reads no `bonusActs` today, so it is left alone (DEBT T142).
6. **Content.** Conjure Woodland Beings gains `zone.caster: [{ bonusAct: ["disengage"] }]` and goes `assist` to `auto`; its text no longer says the DM lets the caster. The sample pack's Haste-like spell gained `{ bonusAct: ["dash", "hide"] }`, which moves the hashes in `homebrew-subclass.test.js`; the reader gained a sentence (`reader-golden.txt` has one new line). Length ceilings: `step.bonusAct` and `caster.bonusAct` are 3.
7. **Tests.** `bonus-act.test.js` (cast, the part, a refusal after the effect ends, Dash and Hide refused, a creature without it, Cunning Action), `actionpanel.test.js` (the row), `spell-retier-4-5.test.js` (the tier).

## Build notes: #1101, a zone that drifts (Cloudkill, Incendiary Cloud)

Both spells were `assist` with no zone: only the first save was the engine's. SRD 5.2.1: a 20-foot-radius Sphere, Heavily Obscured; a creature saves "when the Sphere moves into its space and when it enters the Sphere or ends its turn there ... only once per turn"; Cloudkill "moves 10 feet away from you at the start of each of your turns", Incendiary Cloud "in a direction you choose". Both end in a strong wind.

1. **The key.** `zone.drift: { feet, choose? }` (schema.js: `feet` a multiple of 5, 5 to 25; `drift.feet` 5 to 25 in `HOMEBREW_RANGES`, the SRD's largest being 10). For the zone of a lasting spell whose area is a sphere at a point, that goes off on `enter`; not with `move`, `with`, `ward`, `hold` or `again.move`. Both spells are `zone: { on: ['enter', 'turnEnd'], once: 'turn', atCast: true, drift }` with `terrain: { obscured: 'heavy' }`, the same save as the cast. The zone record keeps `drift` and, while a chosen move is waiting, `due: true`; both are `withheld` in `view-fields.js`.
2. **The mover is the one that was there.** `casting.js` `driftMove` shifts the zone with `zones.js` `shiftZone` and runs `entered` for the creatures newly inside, as `againMove` does: a creature a step moves onto saves as one that enters, once a turn (the zone's own `once`), and a hidden one it moves onto is revealed as in any area. `shiftZone` now carries the spell's terrain with the zone (`fx.terrain` keeps its hexes and origin in step), so the Heavy Obscurement moves with it and a creature that is left behind is no longer obscured. One `zoneMoved` event is sent for the whole move (from, to); each 5-foot step is its own shift, so a creature caught by the first step and left by the second is made to save, and one that stays inside is not made to save again.
3. **When.** `resolve.js` `HOOKS.drift` (set by `casting.js`, as `HOOKS.window` is by `legendary.js`) is called as a creature's turn starts, before the zones it starts its turn in, and as it ends, before the zones it ends its turn in. Only a zone whose `source` is that creature drifts. **Out of a fight there are no turns, so nothing drifts** (DEBT T143, 4). A cloud whose caster lost Concentration is gone with its effect, and its obscurement with it.
4. **Which way.** Each 5-foot step goes to the neighbouring space farthest from the caster (the grid's own distance), and of those the one most in line with the way from the caster to the cloud's centre, so a cloud goes straight and not slantwise (on a grid many neighbours are equally far); the first found on a full tie. A space off the map is never chosen. The issue said "first found on a tie"; the alignment is only a tie-break of that, and without it a cloud east of its caster drifted south-east.
5. **`choose: true` (Incendiary Cloud).** At the start of the caster's turn the drift is marked due, not made. During the turn the caster makes it with `moveZone { actor, effect?, to, drift: true }`: no action or Bonus Action, once per due drift, `to` exactly `feet` from the cloud's centre and no nearer the caster than the centre is now; a refusal (not due, wrong distance, toward the caster, nothing there, a player naming a place the party has not seen) changes nothing. A drift still due when the caster's turn ends is made straight away from the caster, and the DM alone is sent a `partial` `manual` note. The history label for the action says a cloud was moved.
6. **What players are sent.** A zone is sent as its shape wherever the party sees the cells, whoever cast it, so a cloud drifting is told to them as `zoneMoved` (from and to as far as they are sent cells, never who moved it). Which way it goes is what anyone looking sees. A caster the party does not know of gives them nothing else: the AI is not involved, and the due flag and the drift are withheld. `twin-drift.test.js` (the caster is an Invisible creature in the fight's order under the light rule, so the fight puts it in the order and the party still does not know of it): the same Cloudkill in two worlds whose casters differ in kind, id and place (the same side of the cloud), sent the same bytes; it fails when `zoneMoved` names its caster, and a control with the caster on the other side of the cloud shows the worlds do differ when the cloud goes the other way.
7. **Not built** (DEBT T143): the party's view is not rebuilt when a fog moves (`vision.js` is outside the job: one line), strong wind, the caster choosing before it acts, a drift out of a fight, walls in the way, the brains choosing, the client control.

Lead's fixes after review: `moveZone { drift: true }` is refused outside the caster's own turn in a fight, and a drift still due when a fight ends is cleared with it (`endEncounter`). A player is sent `drift` and `due` only for a zone of a party creature the party knows (`view.js` `zoneRecord`; `view-fields.js` marks both `scrubbed`), so the caster's player can choose the way (#1103); of any other caster's zone they are withheld, as they would say whose turn moves it. `shiftZone` carries a spell's terrain with its zone only where the terrain has hexes and does not follow a creature; no SRD spell has both `zone.move` and terrain, so only a homebrew one can meet it.

## Build notes: #1105, walls the caster shapes (Wind Wall, Wall of Thorns, Wall of Fire)

Group 6 of the party assist survey ("free-form area shape"), first part. SRD 5.2.1, read in `srd52-flow.txt`: Wind Wall is "up to 50 feet long, 15 feet high, and 1 foot thick ... any way you choose so long as it makes one continuous path along the ground"; Wall of Thorns is a straight wall of 60 by 10 by 5 feet "or a circle that has a 20-foot diameter and is up to 20 feet high and 5 feet thick"; Wall of Fire is 60 by 20 by 1 feet "or a ringed wall up to 20 feet in diameter, 20 feet high, and 1 foot thick". Fire Storm's ten cubes are not built.

1. **`area.path: true`** on a placed Line (schema.js, reader.js; `placed` is needed, so Wind Wall gained `placed: true`, `width: 5`, `height: 15`, and its aim is now `area`, as every placed Line is: `areas.test.js` says so). The cast may carry `path: [{ q, r }, ...]`. `casting.js` reads it (a list of whole-number pairs, one to `size / 5` of them, not with `hex`, `toward` or `ring`); `world.js` `shapedWall` checks the cells, before anything changes: each next cell at grid distance 1 from the one before (on squares, diagonals too), none twice, each with ground under it on the map (`landing`), the first within the spell's range (`aimArea`'s own range check, applied to the first cell). The wall's cells are the path, one cell thick; its origin is the first cell; its height is the area's from the surface at each cell (`high` looks up the cell a creature stands in, so a wall over a step is judged at each cell's own ground). With no `path` the wall is the straight placed Line it was.
2. **`area.ring: { size, height? }`** on a placed Line (schema.js: `size` a multiple of 10, `height` a multiple of 5; `HOMEBREW_RANGES` `ring.size` [10, 50] and `ring.height` [5, 50], 2.5 times the SRD's 20). The cast may carry `ring: true`; the wall is the cells at distance `size / 10` from the space aimed at (`G.range(aim, n)` less the nearer ones, which is the ring of 12 hexes for 20 feet on hexes and the 16 squares of the border on a square grid), origin the aimed space, height `ring.height ?? area.height`. `casting.js` puts that height on the `sp.area` the zone and the terrain are made from, so the Heavy Obscurement and the zone's height follow the ring, not the straight wall. Refused with `path`, with `toward`, and for a spell whose entry has no `ring`. Thorns and Fire carry `{ size: 20, height: 20 }`; Fire's "one side" damage is as it was (the DM's: the zone is the wall itself).
3. **Everything after the layout is as it was**: the saves, `atCast`, the zone and the terrain read the cells the layout returned. `aimArea` takes the shape as a last argument (`form`), so the monster AI, which calls it with no form, still lays out the straight wall (`ai.js` is untouched; `wall-shapes.test.js`: "aimArea with no form").
4. **Players.** A player may name only cells the party has seen: a path or a ring with any cell in an unrevealed region is refused with the same words as the other aimed spells ("Pick a place the party has seen"), before the ground is judged, so the refusal says nothing about the place. The straight wall is as it was (no check). No new hidden state: nothing is stored beyond the cells of the wall, which a zone sends as it did, so there is no twin. `view-fields.js` is not touched: `ZONE_AREA_FIELDS` is a whitelist and neither key is in it.
5. **Content.** Wind Wall: `path: true`, tier `assist` (the wind's other effects are the DM's), text no longer says the engine cannot lay it out. Wall of Thorns and Wall of Fire: their `ring`; both stay `assist` (Thorns: the 4 feet of movement per foot; Fire: the chosen side's 10 feet), and their text says the caster may make a ring.
6. **The reader** says what a placed Line with a `path` or a `ring` lets the caster do. `history.js` needed no change: the label of a `cast` names the spell and not the aim. `apply-terrain.test.js` is unchanged (it plays `cast` already; the new fields are read only where the spell allows them).
7. **Tests.** `wall-shapes.test.js` (the entries, the linter, the path laid and refused in each way with nothing changed, range, heights, a ring of both spells, who a ring catches, the old straight wall, the unseen rule, squares, `aimArea` with no form). Existing tests changed: `areas.test.js` (Wind Wall is `area`, not `none`) and `reader-kinds.test.js` (no monster action has `path` or `ring`, as with `placed`).

Lead's fixes after review: for a player, a shaped wall's cells (path or ring) are refused alike where the party has not seen ground and where there is no ground at all (a player's map does not tell the two apart), and an unseen first space or ring centre is refused before the range is measured from its ground. Only the first space of a path is held to the spell's range ("rises from the ground at a point you choose within range"), so a Wind Wall may run on past it. Who a path catches is still judged by line of effect from its first space (DEBT T144).

## Build notes: #1109, cubes the caster joins (Fire Storm)

Group 6 of the party assist survey, second part. SRD 5.2.1, read in `srd52-flow.txt`: Fire Storm's area is "up to ten 10-foot Cubes, which you arrange as you like. Each Cube must be contiguous with at least one other Cube"; each creature in the area saves once; "Flammable objects in the area that aren't being worn or carried start burning."

1. **`area.count`** (a cube with a range; `count` on any other shape is a lint error) makes the spell's `aim` `area` (`effects.js` `aimable`). A monster action's `area.count` stays `none` (`actionProfile`, and the reader for a monster), as before. The cast takes `cubes: [{ q, r }, ...]`: 1 to `count` whole-number spaces, none twice, with no `hex`, `toward`, `path` or `ring`. A cast of a counted spell with no `cubes` is refused ("Name the cubes"), and so is `aimArea` with no `cubes`, so nothing, the AI included, lays a guessed single cube.
2. **`aimArea`** lays each aim out as a ranged cube is (an aim at a time: the range check from its ground, and for a player the seen-ground rule with the same words as the shaped walls), then checks every cube touches at least one other (some cell of it at grid distance 0 or 1 of a cell of another; a single cube is fine), all before anything changes. The area is the union of the cells; each creature is caught once, judged by the cube it stands in (its height, and line of effect from that cube's origin). The origin returned is the first cube's.
3. **Objects.** Fire Storm carries `{ objects: { ignite: true } }`, as Burning Hands and Fireball do, and the lint lets an `objects` step sit on a counted cube with a range. Tier stays `assist`: objects carry no flammable mark, so one with no burning state is named to the DM. **Limit:** the step (`resolve.js`, outside this job's files) judges the objects of the whole area from the first cube's origin and height, so on a map with the cubes on different levels an object's height is measured from the first cube (DEBT T145).
3b. **Review of #1110 (notes and tests).** The rule is the SRD's literal one, per cube: each cube touches at least one other, so a chain and two separate joined pairs are accepted, and a lone cube apart from a pair is refused. Overlapping cubes are allowed (harmless: the cells are counted once). For a player, the seen-ground rule is checked at each cube's aim only, not at its body cells (a cube may reach a little past seen ground, as a ranged cube always has). On unseen ground and no ground a player gets the same words, in range or out, for the first or any later cube. **On squares**, two cubes that meet only at a corner are accepted, since touching is grid distance 1 (the SRD's "contiguous" is a shared face); this is pinned in the tests and left in DEBT T145 rather than changed.
4. **The cast event** is as before (`hexes` is the union); no new event field, no new hidden state, so no twin. `history.js` needed no change (the label of a `cast` names the spell); `apply-terrain.test.js` is unchanged.
5. **The reader** says what a ranged cube with a `count` lets the caster do. **The AI** (`ai.js` `castShape`) does not cast a spell whose area has a `count`.
6. **Tests.** `fire-storm.test.js`. Existing tests changed: `areas.test.js` (Fire Storm is `area`, not `none`), `area-objects.test.js` (Fire Storm now has the step; the lint accepts ten cubes with a range, and refuses `count` on other shapes or with a Self range), `reader.test.js` and its golden `reader-golden.txt` (the ten-cubes fixture is laid out now).

Lead's fix after #1110's full test: `count` stays allowed on any area shape (a homebrew pack's pillars; the owner's pack uses it). Only a cube with a range is laid out from `cubes`; on any other shape the spell's aim stays `none` and the DM arranges the shapes, as before #1109.

## Build notes: #1113, Tsunami's wave

Stacked on #1112 (#1101's drift). Group 3 of the party assist survey, second part. SRD 5.2.1, `srd52-flow.txt`, "Tsunami": a wall up to 300 feet long, 300 high and 50 thick; each creature in it saves (Strength) as it appears, 6d10 Bludgeoning, half on a success; at the start of each of the caster's turns after that "the wall, along with any creatures in it, moves 50 feet away from you"; a Huge or smaller creature "inside the wall or whose space the wall enters when it moves" makes a Strength save or takes 5d10 Bludgeoning, "only once per round"; "at the end of the turn, the wall's height is reduced by 50 feet, and the damage the wall deals on later rounds is reduced by 1d10. When the wall reaches 0 feet in height, the spell ends"; a creature in it swims, needs a Strength (Athletics) check against the save DC to move at all, and "a creature that moves out of the wall falls to the ground".

1. **Tsunami is a zone on its placed Line**: `zone: { on: [], once: 'round', atCast: true, effects: [Strength save, onFail 5d10], drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 } }`. The cast's own steps are the 6d10 save (`atCast`, as Wall of Fire's); the zone's own `effects` are the later wave's, with no `half`.
2. **Keys.** `drift.carry` (a placed Line; `drift.feet` is now 5 to 50, and 25 at most for a cloud; `carry` and `choose` are not together; the zone has `on: []`, so walking into a wall that is not moving does nothing, as the SRD has it), `zone.wane { height, dice }` (a multiple of 5, 5 to 100; `dice` 1 to 3; only with `drift.carry`, and the zone's own steps hold a damage step of plain `NdS` dice) and `zone.once: 'round'` (only with `drift.carry`). `HOMEBREW_RANGES`: `drift.feet` [5, 50] (the SRD's largest is now 50), `wane.height` [5, 100], `wane.dice` [1, 3]. `view-fields.js`: `wane` is `withheld` (the zone record has no other new key: the turn it moved on is `movedOn`, already withheld). The reader says all three.
3. **The height is the SRD's 300.** `area.height` in `HOMEBREW_RANGES` is now [5, 300] (it was [5, 100], which is why the entry was 100: A2's note). `space.js` judges a creature against `origin.z + height` and nothing caps it, so nothing else had to move; B1's 2.5-times rule holds (Tsunami is now the SRD's largest, 300). With `wane` 50 the wall lasts six moves, as the SRD's. A homebrew area may now stand 300 feet high too.
4. **The move** (`casting.js` `waveMove`, from `HOOKS.drift` at the start of the caster's turn in a fight; out of a fight there are no turns, so nothing moves: the manual step says the DM moves it). The path is the cloud's: each 5-foot step to the neighbour farthest from the caster (`awayFrom`), from the wall's origin, which is its centre cell. Every cell of the wall shifts by the same step, so its shape is kept (`hexes` translated, not re-laid; a cell with no column on the map is dropped). Per step: the creatures the wall holds are noted; the zone shifts (`shiftZone`); each goes along by the same step, to the space it lands on there (a flier keeps its height; on the ground, the surface nearest its height), or, if another creature that is not going stands there, the nearest free space on the rings round it (out to 6, as a teleport does); a creature that cannot go (the locked arena of its fight, nothing to stand on, no free space) stays where it is and the DM alone is sent a `partial` `manual`. No fall damage: nothing is dropped inside the water. A creature the wall newly holds after a step (its space was entered) takes its go then; a creature it carried takes it at the end of the move. One `zoneMoved` event for the move (`by` as the cloud's; `view.js` drops it for a caster the party does not know of), one `moved` event (`forced`) for each carried creature with its whole path.
5. **The wave** (`zones.js` `waveHit` = `trigger`, why `rolled`): the zone's own steps, at most once a round for each creature: `z.last['<id>/round']` holds the stamp `<fight>:<round>` (`once: 'round'`), so a creature entered at the third step and still inside at the end is hit once, and a creature on its own turn is not hit again. A creature that was inside as the wall moved is hit even if it could not be carried (it was in the wall). The wave goes off on nothing else.
6. **`wane`** (`waveWane`): at the end of the caster's turn on which the wall moved (`z.movedOn` is that turn: no new field, `movedOn` is withheld already), `area.height` drops by `wane.height` and every plain `NdS` damage in the zone's own steps loses `wane.dice` dice (they reach none: 5, 4, 3, 2, 1 on moves one to five, none on the sixth, whose go the engine skips, the zone's steps being emptied). **The later dice are stored in the zone's own steps** (`z.steps`, a copy made at the cast), so the number a player is shown of a hit is the dice rolled; the first cast's 6d10 is the cast's and is not touched. At height 0 or less the effect ends (`endEffect`: Concentration and the zone go together). A turn the wall did not move on (the cast's own) does not wane.
7. **What stays the DM's** (`assist`, `text` and the manual step say so): swimming (the Strength (Athletics) check to move at all), the fall of a creature that moves out of the wall, and a **Gargantuan creature**: the engine has no size condition on a zone, so it leaves a Gargantuan creature alone (no save, no damage; it is carried) and says so to the DM (`manual`, `partial`), the SRD's wave being for Huge or smaller. It is DEBT T146.
8. **Players** (`twin-drift.test.js`, the Tsunami tests): a hidden caster's wall is sent as the cloud is (its cells, `zoneMoved` with no `by`, the carried party creature's `moved`, its save and damage, the shrinking and the end of the effect), the same bytes whichever creature the caster is; a control with the caster on the other side shows the worlds differ when the wall goes the other way; and an Invisible creature inside a party caster's wall, carried and hit, is told to the party in no way (the worlds differ in its kind, id and space). The twin fails when the hidden classification in `view.js` is removed, and when `zoneMoved` names its caster.
9. **Tests.** `tsunami.test.js` (the entry and its reading, the lint, the cast's own save, the move and the carry, a creature in the way, once a round, the wane and the end at six moves, an occupied space, the arena, a Gargantuan creature, a flier, the height). Existing tests changed: `wave-manual-a2.test.js` (Tsunami's text and manual no longer say "only the first wave" or 100 feet; the entry's height is 300) and the zone-drift lint test is unchanged (a cloud may still not drift 35 feet; its message now also says why).
10. **Not built** (DEBT T146): walls and cliffs in the way of the carry, the client (nothing was drawn for a wall that moves: the zone is redrawn as it is for any zone), square grids (the translation is by whole `q`, `r` steps and the grid's own `range`/`dist`; not played on squares here), a wall moved out of a fight.

Review of #1114: the later dice reach 0 (above); a move whose effect ends midway (a creature it entered made the caster lose Concentration) still tells of the creatures already carried and stops; creatures are carried front first and each placed or left creature counts as standing where it is, so two never share a space (`tsunami.test.js`, crowded front). `once: 'round'` is stamped in `zones.js` `trigger` only after every refusal (`foes`, `seen`, `hold`), where the zone is certain to go off.

## Build notes: #1115, caster-turn zones (Earthquake, Storm of Vengeance)

Stacked on the drift (#1101) and Tsunami (#1113), which built the hook this extends: `HOOKS.drift` in `engine/resolve.js`, called at the start and the end of every creature's turn, now also runs the zones of the creature whose turn it is. Group 3 of the party assist survey, the last two (DEBT W70 (1) and (2)). SRD 5.2.1, `srd52-flow.txt`: Earthquake, "when you cast this spell and at the end of each of your turns for the duration, each creature on the ground in the area makes a Dexterity saving throw", Prone and its Concentration broken on a failure; Storm of Vengeance, "at the start of each of your later turns" turn 2 acid 4d6 (each creature and object), turn 3 six bolts (10d6 Lightning, Dexterity, half), turn 4 hail 2d6, turns 5 to 10 cold 1d6, and from turn 5 until the spell ends Difficult Terrain and Heavily Obscured.

1. **Vocabulary.** `zone.on` takes two new words, `casterTurnStart` and `casterTurnEnd`: the zone goes off on every creature in its area at once, at the start or the end of each of its caster's turns in a fight, whoever else's turn it is. They are the whole of `on` (not with `enter`, `step`, `turnStart` or `turnEnd`), on a spell's zone that stays where it was laid out (not an Emanation), and not with `once`, `move`, `hold`, `ward` or `drift`. `zone.phases: [{ from, to?, effects?, terrain?, manual? }]` (only with `on: ['casterTurnStart']` alone and no `zone.effects`): which steps a start of turn runs depends on which turn it is. `from` and `to` are caster turns 2 to 10 (`to` left out is `from` alone), in order and not overlapping; a phase has `effects` (steps for each creature in the area; no `manual` step, which would be said once per creature), `terrain` (`difficult: true` and/or `obscured: 'heavy' | 'light'`) and/or `manual` (text for the DM, said once). At least one. A turn no phase holds does nothing. `HOMEBREW_RANGES`: `phases.from` and `phases.to` [2, 10]; `HOMEBREW_LENGTHS`: `zone.phases` 9; the work estimate (`workOf`) counts the dearest phase's dice for the table's creatures, rolled once. `view-fields.js`: `phases` and the turn count `turn` are `withheld`.
2. **Turn counting.** The cast is turn 1; `zone.turn` starts at 1 and each `casterTurnStart` in a fight adds one before the phase is found, so the first start of the caster's turn after the cast is turn 2. Only a start of the caster's turn in a fight is counted (`HOOKS.drift` returns at once with no encounter): a Storm cast before a fight whose first turn is the caster's gets turn 2 in the very call that starts the fight (the hail and acid come with the first round), and its ten rounds are then turns 2 to 11, turn 11 holding no phase. **Outside a fight there are no caster turns, so nothing goes off and nothing is counted** (as Tsunami's wave and Cloudkill's drift); the manual step and `text` say so, and the DM runs a Storm or an Earthquake's end-of-turn save by hand then.
3. **The run** (`casting.js` `casterTurn`). Every living creature the zone holds (`holds`: the cylinder, the caster too, spared creatures and a creature merged with stone never) gets one `zone` event, and the steps run as one `begin` over all of them with `sharedRolls`: the dice are rolled once for all, as the SRD's "Damage against Multiple Targets" has it for an area. Saves are each creature's own. A creature a failed Earthquake save leaves without Concentration loses its spell as in any `endConcentration` step; the caster's own failure ends the spell (and the terrain and the held Prone with it) and the creatures after it in the list are still run, as at the cast.
4. **Terrain.** A phase's `terrain` becomes `fx.terrain` at the start of that turn (area, cells and origin of the zone), so the movement cost (`difficultAt`) and sight (`obscuredAt`) read it as they read any spell's, it is gone when the effect ends (the ten rounds, a broken Concentration, a Dispel), and a later phase with terrain adds to it. The DM is told once (`manual`, `partial`). It reaches players as other terrain does: through what they see and what a step costs, not as a record (`view.js` sends no terrain field; the zone record's `phases`, `turn` and `on` are withheld).
5. **Earthquake** is `zone: { on: ['casterTurnEnd'], atCast: true, effects: [Dexterity save, onFail Prone and endConcentration] }`; the cast's own steps are unchanged (the opening save, Prone held by the spell, the manual step). The end of the turn it was cast on counts: it is the caster's turn too. The 5-foot cylinder stays the stand-in for "on the ground" (a flier above it is not held).
6. **Storm of Vengeance** is `zone: { on: ['casterTurnStart'], atCast: true, phases }`: turn 2 `4d6` acid, turn 3 nothing but the `manual` hand-off, turn 4 `2d6` Bludgeoning, turns 5 to 10 `1d6` Cold with `terrain: { difficult: true, obscured: 'heavy' }`. Both stay `assist`.
7. **Turn 3's bolts are a `manual` hand-off, named honestly**, not built: the engine has no way for a caster to choose targets at the start of its turn. `zone.drift.choose` is a movement marked `due`, answered with `moveZone { drift: true }`, which checks a distance and moves a zone; a choice of six different creatures or objects is a different action with a different answer (targets, a save each, 10d6), and bending `moveZone` to it would not fit cleanly. The DM is told at the start of that turn (a non-partial `manual` event, which a table is sent when the caster is its own, like the cast's own manual step): each of the six makes the Dexterity save against the caster's DC, 10d6 Lightning, half on a success.
8. **What stays the DM's** (`text` and the manual steps say so): objects under the cloud (turn 2's acid), the bolts, "ranged attacks with weapons are impossible" and the strong wind (the vocabulary has no such terrain), Earthquake's fissures and collapsing structures, a flier (the stand-in), and every turn outside a fight. It is DEBT T147.
9. **Tests.** `caster-turn-zones.test.js`: the entries and their reading, the lint (order, range, `on` alone, no `manual` steps, terrain), each phase at its turn and only then on the creatures in the cloud (the cleric far outside is untouched; once for each creature, one roll for all), the bolts' hand-off said once, the terrain from turn 5 and gone after the ten rounds and after a broken Concentration, no fight / a dead caster / another creature's turn, Earthquake's turn-end save every turn, Concentration broken for a creature that failed and the caster's own end of the spell, a creature at another height, and a rules-level paired world (a DM-hidden creature in the cloud against one in no zone: the party is sent the same events and effects, and its id is in none). The server's `twin()` is the stronger form of the last and was not written here (`packages/server/test` is outside this change's files). Existing test changed: `wave-manual-a2.test.js` (Earthquake's and Storm's text and manual step no longer say "only the opening" and "only the first turn is the engine's").

## Build notes: #1123, the brains use a lent Bonus Action and Haste's extra action (DEBT T142 (1), T131 (1))

1. **Which Bonus Actions.** `ai.js` `bonusFor(s, e, kind)`: Nimble Escape's (Disengage, Hide), and every kind `bonusActsOf` lists (Cunning Action's own, and what a live `bonusAct` part lends), while `budget.bonus` is left and the engine would allow it. A creature with a harmful action of its own that takes a Bonus Action keeps it (`keepsBonus`); a caster's bonus spells are tried first by `casterStep`, so what it does not cast is free.
2. **Disengage** is sent (`{ type: 'disengage', bonus: true }`) before a step that leaves a foe's reach, when the foe it knows of could make an Opportunity Attack on it (`disengaging`; judged from where it stands, for foes it is aware of, never a hidden one). The brain walks away from a foe in two places: a caster's step to Touch a downed friend or to a spell's reach, and `guard` (a free companion that can't attack). In `guard`, with nowhere safe to step, a Disengage it holds opens the way: a Bonus Action first, else Haste's extra action. Nothing else changed in `approach`, which never starts beside a foe.
3. **Dash** as a Bonus Action replaces the Dash action where the brain Dashed (movement spent, a melee creature with nothing in reach), so the action is left for the attack. **Hide** in round one (a Stealth bonus on the stat block) is a Bonus Action when it has one for it, else the action as before; Nimble Escape's is sent exactly as it was.
4. **Haste (T131).** The Find Steed brain (`protect`) makes one more attack with the extra action when its action is spent (a plain attack: no Multiattack, recharge or uses). A free companion already used it through `withActions`/`withAttacks`. A creature with no command (`orders: 'command'`) is refused anything but the Dodge action and a move (`UNLOCKED`), so `guard` for it sends neither a Bonus Action nor an extra action (`companionStep` passes `locked`).
5. **Pins.** `e23-replay`, `companions-brain-replay`, `companions-brain-history`, `starters-built-golden`, `items-between`, `summons-385` and `apply-terrain` did not move: no creature in them holds a lent Bonus Action or Haste. Tests: `ai-lent-actions.test.js`. No existing test was changed. Left: DEBT T150.

## Build notes: #1117, forced walks

Group 13 of the party assist survey: Command's Approach and Flee, and Confusion's roll of 1. Each used to hold the creature's movement and tell the DM to walk it (`manual`). The engine now walks it, at the start of its turn, in a fight.

1. **One walk, the ordinary one.** `resolve.js` sits below `movement.js`, so it is lent the walk: `HOOKS.walk` (set by `movement.js`, as `HOOKS.drift` is by `casting.js`) is `forcedWalk(s, e, how, ev)`. It lays out `moveOptions` from the turn's budget and walks with `walk` (difficult terrain, occupied spaces, Opportunity Attacks, drag, falls, traps, zones, noticing), exactly as `move` does. A party creature's route is laid out on what the party knows (`knownWays`, `walkKnown`), so a walk never bends round a creature the party cannot see and stops short of it as a `move` does (the creature is then found). What players are sent is the `moved` events of the ordinary walk (a hidden creature's are not sent); the DM's `partial` `manual` says what the engine did. An Opportunity Attack a player is asked about pauses the turn change like any other question and the walk goes on when it is answered. It returns null, and the DM walks as before, for a creature that rides or is ridden, is held aloft or has no Speed.
2. **Approach.** The creature walks to the place it can stop at that is nearest the caster (distance in hexes or squares, footprints counted), the cheapest way among equals, then the lowest key; it does not move if it can get no closer. It is not a step-by-step chase: it is the cheapest legal route to the nearest reachable place. **The SRD reading:** "ending its turn if it moves within 5 feet of you". Its turn ends (movement, action and Bonus Action taken) only if the walk takes it to within 5 feet; short of that, or already within 5 feet and so not moving, it keeps its action. It does not Dash.
3. **Flee.** "Spends its turn moving away from you by the fastest available means": the creature Dashes (the Dash action's own effect on the budget, with a `std` event, the action it is spending), then goes to the place it can stop at that is farthest from the caster, the cheapest way among equals, then the lowest key (a global choice among everything its movement reaches, not a greedy step; deterministic). Its best Speed is what `moveOptions` offers from the budget (walking, and a Fly, Swim or Climb Speed where they apply); anything quicker (a teleport) is the DM's, and the `manual` says so. The turn ends: its remaining movement, action and Bonus Action are taken. It does not avoid hazards.
4. **Confusion, 1.** The d10, the draw and then the d4 are rolled in the same order as before. The engine takes the action, walks the creature in the direction as far as its movement allows, and takes what is left of the movement. `grid.compass(way, i)` gives the step: **squares** are the four side neighbours; **hexes** are pointy-top, so east and west are neighbours, and north and south alternate the two hexes that lean that way, so that the walk keeps to its column: north is north-east, north-west, north-east... (`[1,-1]`, `[0,-1]`), south is south-east, south-west... (`[0,1]`, `[-1,1]`). A walk of six steps north is `(+3, -6)` and south `(-3, +6)` on hexes. It goes one step at a time, each as the ordinary walk's step (so the next step is judged from where it now stands), and stops where a step is not one it can take: a creature, a wall, no ground, the arena's edge, a trap, a zone that holds it, an Opportunity Attack that downs it. Told to the DM alone, as before ("walked N steps", or "no distance"); the player of a party creature is told the roll and the heading by the plain note, as before.
5. **Whose walk it is.** The engine's: not the AI's and not a player's, for a monster, a player's character and a companion alike. It is walked as part of starting the turn (`beginTurn`), so the walk's events follow the `turn` event, and a fight that ends in the walk ends the turn change there. Outside a fight there are no turns and nothing changes.
6. **A turn that "ends".** The engine takes the budget (movement, action, Bonus Action, as Halt and Grovel do) and does not end the turn itself: the AI, the DM or the player ends it, with nothing left to do.
7. **Tests.** `forced-walk.test.js` (Approach: already within 5 feet does not move and keeps its action, and the DM is told that; Flee that cannot be walked (Speed 0) spends its turn and the DM is told; Approach: stops within 5 feet and ends the turn on hexes and squares, keeps its action when Speed is short, walks round holes, provokes an Opportunity Attack, waits for a player's answer to one; Flee: Dashes, ends farther, ends the turn, replays alike, works on a player's character; Confusion: each of the four directions on hexes and squares, stopped by a creature and by no ground, replays alike; a party mover's walk on what the party knows, which fails without `lurkers`) and `packages/server/test/twin-forced-walk.test.js` (a creature the party does not know of, commanded to Approach or Flee or confused and rolling 1, in two worlds that differ in its kind, id and place; a party fighter commanded to Approach, and a Confused one that rolls 1 west, walking into an Invisible creature of another kind and id that the party does not know of; and a control where the creature is plainly seen in one world, which differs). Without the `lurkers` guard (`forcedWalk` laying the route out on the truth) the Approach twin fails (the party is sent the creature's presence in one world's route and not the other's); the Confused twin does not, since the creature's cell is simply not one it can stop on and it stops short in either case, so the rules test (`a party creature's forced walk is laid out on what the party knows`) is what pins the compass walk's bump. Existing tests changed: `wave3a-spells.test.js` ("Command, Drop..." now expects the engine to have walked the Approach and Flee creature, where it expected the DM to be told to) and `wave3b2-spells.test.js` ("Confusion: a 1..." now expects "The engine walked it" where it expected "DM moves it"). The entries' `manual` and `text` (Command in `spells-1.js`, Confusion in `spells-4.js`) say who walks; both stay `assist` (Drop, and whether a creature understands the word, are the DM's).

## Build notes: #1119, sent home for good (Dismissal, Divine Word, Break Enchantment; DEBT T135 (1), W91 (2), T149)

Dispel Evil and Good ("You can end the spell early by using either of the following special functions") and Divine Word ("forced back to its plane of origin ... can't return to the current plane for 24 hours") were `assist` with the sends and the early end handed to the DM.

1. **`banish` with `forever: true, home: [types]`** (`schema.js`, `reader.js`, `engine/resolve.js` `banishFrom`, `sendHome`). A send that never returns, in a spell of any duration (the lint's "a spell that lasts" rule is for a `banish` without `forever`). A creature of a `home` type is marked `melded: { banish, gone, known, at }` and `settleBonds` removes it after the action with `vanish`, the one path out of the game Banishment's `melded.gone` uses: ids, a `vanished` event, a creature the party never knew of leaving the husk an unseen vanish leaves, bonds, its own effects, the order, and a fight that loses its last foe ending. The note players are told is Banishment's (`banish: true`, `who`, `seen`, `party`), worded "is sent back to its home plane"; `setAside` is the part both sends share. A creature of another type is not affected; one whose type the engine cannot tell is the DM's (a `manual` event, `partial`). The DM is told (`partial`) that the engine removed it and where the SRD leaves the plane. `rolls.js` `kill` and `condition` skip a creature marked `gone`, so no later step runs on one that has already left. Divine Word's order (lead's ruling, hp-gates): the Hit Point effects apply first and the send is the last step of `onFail`; `sendHome` does nothing for a creature that is dead, so a Fiend with 15 Hit Points dies where it fell and one with 40 is deafened and then sent home. `LATER_NOT` lets a later action have a `banish` that is `forever`.
2. **`again.ends: true` and `again.other: { target, range, effects, higher? }`** (`schema.js` `lintAgain`, `engine/casting.js` `againSpell`, `reader.js`). `ends`: once the later action is done the spell's effect ends (`endEffect`: its Concentration, what it put on anyone). `other`: a second function of the same kind of later action as the first (own aim, own steps), chosen with `other: true` on the `again` action; without `other` in the data the field is refused, nothing spent. Both are for the later action with steps and an aim of its own (#1021). Time, Magic action spending and every refusal are `again`'s. A key the table's own packs may use (`HOMEBREW_TYPES`, `CHILD`, the work budget counts the second function as a cast of its own).
3. **`target.creature.types` on a later action of its own** is built now (it was refused): a creature of another type is an invalid target as a cast's is (SRD, "Invalid Targets"): the action is taken and spent as aimed, the creature appears to have succeeded on a save with no die rolled (`save` with `invalid`), or the spell does nothing to it, and it is left out of the steps. This is why a player is not refused for naming a creature of another type (a refusal would tell the player what kind of creature a figure is). The test of the issue ("a creature of another type cannot be chosen") reads as "it takes no effect"; the action is spent. A creature whose type the engine cannot tell is treated as one, and the DM told.
4. **The cure word `outsiderEnchantments`** (`CURE_WORDS`, `rolls.js` `cure`): ends Charmed and Frightened on the creature whose `source` is a Celestial, Elemental, Fey, Fiend or Undead (`OUTSIDERS`); a condition from another creature, from none (the DM's) or from one that has left the game stays. Possession is not kept by the engine.
5. **Content.** Dispel Evil and Good: `again: { time: action, ends, target: creature, 1, types: [the five], range: touch, effects: save Cha, onFail: banish forever; other: { creature, 1, touch, cure outsiderEnchantments } }`. Dismissal's "within 5 feet" is `touch` (5 feet): no new number in `again.range`'s ceiling. Divine Word: the `banish` step last in `onFail` (after the conditions and the kill), home `celestial, elemental, fey, fiend`. Both stay `assist` (where the creature went; the 24 hours; Divine Word's timed conditions, for which the condition endings count no time; possession; the DM's own conditions). The sample pack is unchanged (a key on an existing step, a cure word and two `again` keys are not new step kinds), so its hashes and the smoke's counts did not move.
6. **Tests.** `packages/rules/test/send-home.test.js`, `packages/server/test/twin-send-home.test.js` (a Fiend the party does not know of, or one the DM hid, sent home by Divine Word against a Humanoid with many Hit Points that is left alone; a control with the creature in sight). Existing tests changed: `again-steps.test.js` (the lint no longer refuses `target.creature.types` in a later action; "no SRD spell uses the form" now names Dispel Evil and Good as the one that does).
7. **Not done.** The client has no control for `other` (Break Enchantment), and `effects.js`'s plain description of the step (`banish`: "for as long as the spell lasts") does not know `forever` (T149).
8. **Review (#1120).** `effects.js` `exec` skips every step on a target marked `melded.gone` (a second send too), so no step works on a creature that has left the game; the lint holds a `forever` banish to the end of its list, or to be followed only by `condition`, `kill` and `manual` steps (the exception is no longer used by Divine Word, whose send is last). A hidden last foe sent home ends the fight as a hidden last foe killed does: the existing rule, not new. Dismissal's "you can see": `creatures()` (world.js) asks for no sight of a spell's creature target for a player, as no other creature-aimed cast does (only `walled`, a wall between), so `again` does not either: DEBT T149.

## Build notes: #1125, a player makes the drift of its own cloud

DEBT T143 (8) said a player at a table was not offered Incendiary Cloud's drift, because the zone reached them as an alias (`z1`) with no `source`. That was not so for the case it names. `view.js` gives an alias only to a zone whose caster the party does not know of (`zoneAliases`); a zone of a party caster is sent under the effect's own id with its `source`, and with `drift` and `due` (#1102), so `driftaim.js` `drifters` finds it and `moveZone { effect, drift: true }` names the effect by the id the engine knows. Checked three ways: a twin through the table server, the client's functions on the rules' own `view()` of a player, and the smoke pass with a wide DM and a phone player (who is offered the row, taps a lit space, and both windows see the cloud move). So no change to the view, to `view-fields.js` or to `moveZone`.

1. **What a player is sent**, unchanged: for a zone of a party creature the party knows, `source` (the caster's id, which the player of that creature has), the zone's real effect id, `drift` and `due`. For a zone of a hidden caster: an alias, no `source`, no `drift`, no `due`. For a monster's: `drift` and `due` are not sent (the `side === 'party'` and `classify !== 'hidden'` test in `zoneRecord`).
2. **The one gap found, in the client.** A party caster's cloud whose centre the party has not seen is sent with `origin: { z }` and no place (a zone's origin goes only where its cell is sent); `drifters` took that for a cloud to aim from, and `driftCells` read `q` and `r` as `undefined`. Both now want an integer `q` and `r`, so such a cloud is not offered (the DM's own view has the place).
3. **Tests.** `twin-drift.test.js`: Pat's wizard has a cloud; Pat sends `moveZone { drift: true }` twice through the table server; a creature the party does not know of is in it alive (a goblin, or an owl in another space), dead, or stands outside it, and every player is sent the same bytes. The guard test: a hidden caster's cloud being due in one world and not the other is sent the same bytes (it fails if `drift`/`due` are sent whoever the caster is), and its control, the party's own caster's cloud due or not, is told apart. `driftaim.test.js`: the offer from a real player view, and the cloud with no place. `scripts/smoke/drift.mjs`: the table case.

## Build notes: #1131, a burst around the target (Ice Knife)

Ice Knife's "Hit or miss, the shard then explodes. The target and each creature within 5 feet of it" had no way to be said as data: an area step is aimed at a point, and a `save` step runs for the creatures a cast names. One key on an existing step says it, so there is no new step kind.

1. **The key: `around: <feet>` on a `save` step.** `{ "save": "dex", "around": 5, "onFail": [{ "damage": "2d6", "type": "cold" }] }`. The step runs for the spell's one target as before, but instead of saving for that creature alone, the engine takes the target and every other creature whose space is within `around` feet of any part of the target's (`space.js` `apart`, so size, height and the table's vertical rule count, as for any "within 5 feet"), and each makes the save. Damage under it is rolled once and shared (as in any area), and its steps run on each creature that failed or succeeded as a `save` step's would. Creatures are taken from everyone in the game that is not dead, merged or a thing: the caster, allies and unseen creatures are caught like any other ("each creature"). A target killed by the attack before the burst is not a creature to save; the others still are.
2. **Hit or miss.** The step is an ordinary top-level step after the `attack` step, not under `onHit`, so it runs whatever the attack did (the effect list does not stop on a miss).
3. **Cover** is judged from the target's space (the burst starts there), not from the caster; the target's own save has no cover. The save is magical (a spell's) as any other.
4. **Higher slots.** `higher.slot.damage` grows the first damage step; in a spell with an `around` step it grows the damage of that step instead, because the SRD grows the burst ("The Cold damage increases by 1d6"). `scaleSteps`, the linter's preview and the reader all pick the same step.
5. **What it does not do.** It is not an area to aim: no cells are laid out, nothing is sent to players but the saves and damage (the cast event names the target only), walls do not stop the burst (only cover from the target's space changes the save), and it does not make a zone. It is for a spell aimed at one creature; chaining or leaping to other creatures (Chromatic Orb) is not this. A target with no place on the map (no `pos`) cannot be measured from: the engine hands the burst to the DM with a `manual` event ("the burst around X: the DM applies it") and does not guess. A creature that is dead, merged with stone or a thing is never caught, and a creature with no place is skipped.
   The dice: the burst's roll, and each save, come from the game's one seeded stream in the order the creatures are caught (the target first, then the others in the order they entered the game). A hidden creature's save draws from that same stream, as in every area spell (hidden-information.md, section 7), so the twin test (`twin-worlds.test.js`, "ice knife burst") ends with it as the last roll.
6. **The linter.** `around` is on a `save` step at the top level of a spell's `effects` (not under a branch, not in a zone, a monster, an item or a feature); a whole number of feet, a multiple of 5, 5 to 30 (`step.around` in `HOMEBREW_RANGES`); the spell is aimed at one creature (`target.creature` with `count` 1 or left out, no `higher.slot.targets`); there is one such step; and it has `onFail` (a save with only `onSuccess` is not a burst of harm).
7. **Tier.** Ice Knife is `auto`: the attack, the burst, its saves and its damage are all the engine's. Tests: `packages/rules/test/burst-around.test.js`.

## Build notes: #1132, a shield that answers a hit (Fire Shield)

Fire Shield's "whenever a creature within 5 feet of you hits you with a melee attack roll, the shield erupts: the attacker takes 2d8 Fire damage from a warm shield or 2d8 Cold damage from a chill shield" had no way to be said as data: no reaction is spent, no save or attack roll is made, and the damage type is the opposite of the type the caster chose to resist. Nothing new is needed on the lasting effect: the part is a modifier, as every other lasting change to a creature is, and it ends with the effect (10 minutes, `endEffect`).

1. **The op: `retort` on the hook `attack.received`.** `{ "on": "attack.received", "op": "retort", "value": "2d8", "types": ["chosen"], "opposite": true, "when": ["within5", "melee"] }`. `value` is dice (an optional modifier on the dice is allowed, no sign). `types` is exactly one damage type, or `chosen` (the cast's `choice: { of: "damageType" }`, filled in by the cast as for a Resistance). `opposite: true` turns the type round: Cold is answered with Fire and Fire with Cold, and nothing else has an opposite (the lint holds a cast's `choice.from` to those two when `types` is `chosen`, and a named `types` to one of them). `when` must hold `melee`, as the SRD says "a melee attack roll"; `within5` is how the SRD says "within 5 feet" (a reach weapon from 10 feet does not set it off). The other keys a modifier may have (`against`, `uses`, `once` and the rest) are refused: it is this and nothing else.
2. **Where it runs.** `resolve.js` `rollToHit`, the one place every attack roll (a weapon's, a spell's, an Opportunity Attack's, a Reaction's) is settled, once the hit is final (after Shield and the like have been weighed) and its `attack` event is told. `modifiers(s, target, 'attack.received', { attacker, target, ranged, hit: true })` gathers the `retort` entries (`out.retort`); for each, the dice are rolled from the game's stream and the attacker takes them through `damage()` (so its Resistance, Immunity and Temporary Hit Points apply, and a Concentration check is asked of it), from no attack and no save: no Reaction is spent, there is no critical hit, and nothing is asked of anyone. The damage is magical (a spell's). A hit the attacker made that the shield turned into a miss, and a miss, set nothing off.
3. **Who.** An attacker that is a creature and is up (not dead or melded; an object on the map has no Hit Points). The caster hit by a creature the party cannot see: the attacker takes the damage as it would from any source, and the note ("... erupts", `id` the caster) names the attacker as its `actor`, so a player's view keeps it only where it keeps that creature's own events (as for the `largest` note of #495). `twin-worlds.test.js` ("fire shield") holds a Hiding attacker that hits with Stealth Attack (`keepHidden`, so the hit does not unhide it) to the same bytes whether it survives the shield or is killed by it, and fails if the note carries no `actor`. A creature in a region the party has not revealed cannot be the attacker: it is outside the fight. What the twin shows and the issues do not cover: when the shield kills a Hiding attacker that concentrates on a spell, the party is sent that spell ending on a creature of theirs (`condEnd`, `effectEnd`), which tells them something unseen died; that is how a concentrator's death is told for any cause, not the shield's, and the case is marked `todo` with #1133.
4. **The attacker dying of it (a ruling, DEBT T152).** The SRD does not say whether a hit that triggers the shield still lands if the shield kills the attacker. The engine rules that the shield and the blow are one moment: the hit has landed, the attack's own damage to the caster is rolled and applied as before, since the shield and the blow are one moment. Nothing is run on the dead attacker after that: `damage()` refuses a dead target, and the attack's steps that act on its attacker are skipped when it is dead (`resolveAttack` and the effect stack already guard `t.dead`; the attacker's own riders, such as a smite, were spent before the roll).
5. **The light stays with the DM** (a `manual` step, as before). The `light` step is the caster's own light and could be added, but the spell's two radii are Bright 10 and Dim 10 more, which it cannot say; it is left as it was.
6. **The reader and the linter.** `schema.js` (`OPS`, `lintModifier`, `lintChoice` for the Cold and Fire choice) and `content/reader.js` say it in words. Tier: stays `assist`, the light being the DM's.
7. **Tests.** `packages/rules/test/retort.test.js` (a hit from 5 feet for each choice, a miss, a ranged attack, a hit from 10 feet, the end after 10 minutes and by `endEffect`, the attacker killed by it, Resistance and Immunity, the linter, the reader).

## Build notes: #1148, damage shared with the caster (Warding Bond)

Warding Bond's "each time it takes damage, you take the same amount of damage" had no way to be said as data, and nor had "The spell ends if you drop to 0 Hit Points or if you and the target become separated by more than 60 feet. It also ends if the spell is cast again on either of the connected creatures." The +1 to AC and saves and the Resistance were already modifiers. One op says the sharing; the endings are checked where the engine can check them cleanly.

1. **The op: `mirror` on the hook `damage.taken`.** `{ "on": "damage.taken", "op": "mirror", "within": 60 }`, a modifier step of a spell and nothing else: no `value`, `types`, `when` or other key. `within` is feet, 5 to 120 (`modifier.within` in `HOMEBREW_RANGES`). The modifier sits on the warded creature as any lasting modifier does, and goes with the effect. `modifiers.js` gathers it as `out.mirror: [{ by, within, name, fx }]`, `by` being the effect's source, the caster (`sources` now says it).
2. **Where it runs.** `resolve.js` `damage()`, which every damage to a creature goes through (a weapon, a spell, a fall, a zone, a retort). Once the creature's damage is fully settled (its Resistance, Immunity, Temporary Hit Points, its death or Concentration check), each damage part that landed (`n` after Resistance and Vulnerability, whatever the Temporary Hit Points soaked: the creature "takes" it) is dealt to the caster as a part of the same type, in one instance, through `damage()` again. The caster's own Resistance, Immunity, Vulnerability and Temporary Hit Points apply, and its Concentration is tested: the SRD gives the share no exemption. The share is magical, from no attack and no save, with no `by`, so it spends no Reaction, sets off no rider and ends no ward. A part of 0 (Immunity, an absorbed amount) shares nothing. The DM setting Hit Points (`raw`) shares nothing.
3. **A caster killed by the share.** The share is the last thing done: nothing runs on the caster after it but the usual death or down events, and the bond ends because the caster is at 0 Hit Points. A caster already at 0 or dead is not dealt a share, and the bond is ended before the damage is worked out.
4. **Loops.** A share does not set off the shares of the creature it is dealt to beyond a chain that has not been through that creature: `damage()` carries the creatures a chain has already hit (`chain`), and a bond whose caster is on it shares nothing. So a caster that is itself warded by another bond passes the share on once, and two creatures that ward each other (cast again on either ends the earlier, point 6, so only by a hand-built state) cannot ping-pong. A caster cannot ward itself: the SRD says "another creature"; a cast on the caster ends the effect and is handed to the DM.
5. **Distance and the 0 Hit Points ending.** The spell ends when the caster is at 0 Hit Points or dead, or the two are more than `within` feet apart (`space.js` `apart`, so size and height count). Checked (a) at the start of any damage to the warded creature, before its Resistance is worked out, and the share is dealt only to a caster in range; (b) after every action (`settleBonds`, `resolve.js`), which catches a move, a push, a teleport, a fall and a level change by whoever made them. What it does not catch: a creature that is out of range for the middle of an action and back by its end (a Misty Step out and in) is not parted; one that is out of range between actions keeps the Resistance until something checks (an action, or damage). A creature with no place on the map (a scene with no map) cannot be measured: the damage is handed to the DM with a `manual` event and the bond is not ended. `world.js` is not touched: nothing needs to run at each step.
6. **Recast.** `effects.js`, as the `mirror` step runs: any other effect of the same spell with a `mirror` part whose caster or warded creature is the target of this cast is ended ("the spell is cast again on either of the connected creatures"), whoever cast it. A caster that wards a second creature keeps the first bond (the text ends it only on a cast at either of its two creatures).
7. **Hidden creatures.** A share is a `damage` event on the caster and a note says whose; the note carries `actor` (the warded creature) and `id` (the caster) so a player's view keeps it only where it keeps those creatures' own events, as for the shield's note of #1132. A caster the party does not know of, hurt by the share of a warded party creature, tells the party nothing beyond the damage the party's creature took. `twin-worlds.test.js` ("warding bond") holds a hidden caster that takes the share and one that is immune to it to the same bytes, and fails if the note does not carry the caster as its `id`. A caster the share kills, or one too far away, ends the bond on the party's creature in one world only: the party is told its spell ended ("it ended", no name, no reason), as for any spell of its creature.
8. **Tier.** Stays `assist`: a willing target and the pair of rings (50 GP each, worn for the duration) are the DM's, said in a `manual` step. Warding Bond's +1, Resistance, the sharing and every ending are the engine's.  The Resistance and the bonuses hold "while the target is within 60 feet": the effect ends at a distance, so they are in force beyond it only between a separation and the next check of point 5.
9. **Rulings and gaps** are DEBT T153: Temporary Hit Points do not reduce the share (the warded creature took it), the checks of point 5, a creature with no place, and the DM's `setHp`.
10. **Tests.** `packages/rules/test/warding-bond.test.js` (the entry and the linter, Resistance then the share, no share to or from the caster itself or from `setHp`, the caster's Resistance, Immunity and Vulnerability, Temporary Hit Points on both sides, the end by `endEffect` and by time, the 0 Hit Points ending, the share that takes the caster to 0, the 60-foot ending by a move and at damage, recast, a self-cast, a chain and a ring, no place on the map), `reader.test.js` (a golden reading) and the twin "warding bond" in `twin-worlds.test.js` (a hidden caster takes the share or is immune to it).

## Build notes: #1149, a creature runs from the caster on its Reaction (Dissonant Whispers)

Dissonant Whispers' "On a failed save, it takes 3d6 Psychic damage and must immediately use its Reaction, if available, to move as far away from you as it can, using the safest route" was `assist`: the damage was the engine's and the run was the DM's. The engine already walks a creature away from another (`HOOKS.walk`, #1117); the run is that walk, taken now and out of turn.

1. **The vocabulary: two values on the `move` step, one new key.** `{ "move": "speed", "dir": "away", "reaction": true }`. `move: "speed"` is "up to its Speed" instead of a number of feet; `reaction: true` says the target spends its Reaction on it. Both come together and only with `dir: "away"` (no `largest`): the linter refuses one without the other. Nothing else in `STEPS` or the hooks changes. The step sits after the damage in `onFail`, so the creature that the damage drops or kills runs nowhere. The reader says what it does in words.
2. **What it does.** In a fight, to a target that is in the order, up (not dead, not at 0 Hit Points) and that `canReact` (Reaction not spent, not Incapacitated; a Confused creature has none): its Reaction is marked spent, a `reaction` event is sent (the Reaction taken, with the spell's name and no caster), and the engine walks it by `forcedWalk` (movement.js, `how.react`) from a budget of its own, as `legendaryMove` does, `{ move: its best Speed, out: true }`, which is kept by nothing and spent from nothing of any turn. The walk goes to the place it can stop at that is farthest from the caster, the cheapest way among equals, then the lowest key, by walking, flying or swimming, whichever Speed is best (the same global choice as Command's Flee, #1117 point 3), and says so to the DM in a `manual` and to the creature's player in a `note`. It is walked on what the party knows, as `move` is, so it never goes round a creature the party cannot see.
3. **No Dash.** The creature moves "up to its Speed". Dash is an action, and a Reaction gives none (Command's Flee Dashes because it spends the creature's turn). The walk does not Dash.
4. **Opportunity Attacks: the walk provokes them.** SRD, "Opportunity Attacks": a creature does not provoke when it "is moved without using your movement, action, Bonus Action, or Reaction". This creature moves *using its Reaction* (the spell says it "must use its Reaction ... to move"), so the exemption does not apply, and nothing else in the text takes the run out of the rule: it provokes, as Command's Flee does. A foe whose Reaction is spent makes none, and the creature's own Reaction is spent already, so it cannot make one. The ordinary walk does the rest (a player's answer to an Opportunity Attack pauses the cast and the walk goes on when it is answered).
5. **Reaction not available.** Spent, Incapacitated, or Confused: nothing moves, the Reaction is not touched, and a `manual` (the DM alone) and, for a party creature, a `note` say that it could not use a Reaction. A creature that is down is not told of: its damage was.
6. **Handed to the DM** (`manual`, the creature does not move, its Reaction is spent where it had one): a creature that rides or is ridden, one held aloft, one with no Speed (0 walking, no Fly and no Swim in water; Grappled and Restrained have 0), and one the walk finds no place farther from the caster for. A caster that is gone or has no place: the DM too.
7. **Out of a fight.** There are no Reactions to count (nothing resets one, and `cast` does not enforce one). A harmful cast at a creature starts a fight before its steps run, so this is rare (a DM-run cast with no fight). The step does nothing in that case but tell the DM, who moves the creature as far as it can go in 6 seconds. It does not spend the flag.
8. **Who is told what.** The `moved` events are the ordinary walk's: a creature the party cannot see is not told of, and the route is laid out on what the party knows. The `reaction` event carries the target and the spell and names no caster; the `note` to a party creature's player names neither the caster nor the way it went; the DM's `manual` (the caster is its `actor`, so a player is never sent it) says what the engine did. **The direction of the run shows where the caster is, by the rules**: the creature goes as far from the caster as it can, as Command's Flee does and a push does (Thunderwave), and the party sees its creature move. The engine does not hide that and cannot; what it keeps from the party is who the caster is, its Hit Points and whether it lived. `twin-worlds.test.js` ("dissonant whispers") has an Invisible caster the party does not know of cast it on a party creature, the caster in the same place but another name, kind, id and Hit Points in each world and dead afterwards in one, and holds the party to the same bytes (it fails if the note names the caster).
9. **"The safest route", and what the walk does not do.** The SRD says nothing of what makes a route safe. The walk keeps to ground the creature may stand on (it goes round holes and traps it knows of, creatures it may not pass, no ground; difficult terrain costs what it costs), takes the cheapest way among equals, and ends at the place farthest from the caster. It does **not** weigh Opportunity Attacks, zones (Spike Growth, Moonbeam), foes' reach or ranged foes against distance: it takes the farthest place, not the least harmful one, and nobody (the creature's player included) is asked which way. DEBT T154.
10. **Tier.** `auto`: the save, the damage and the run are the engine's; what it cannot walk it hands to the DM in a `manual` at the time (points 6, 7).
11. **Tests.** `packages/rules/test/dissonant-whispers.test.js` (the entry and the linter; a failed save on hexes and squares: damage, then the Reaction, then a walk of its Speed with no Dash; a passed save; a spent Reaction; Incapacitated; Speed 0; killed by the damage; an Opportunity Attack; a party creature's note; out of a fight; replay) and the twin "dissonant whispers" in `twin-worlds.test.js`.
12. **No existing test changed.**

## Build notes: #1152, a creature that cannot cast (Befuddlement)

Befuddlement (SRD 5.2.1, level 8, Instantaneous): on a failed Intelligence save the target takes 10d12 Psychic damage "and can't cast spells or take the Magic action. At the end of every 30 days, the target repeats the save, ending the effect on a success. The effect can also be ended by the Greater Restoration, Heal, or Wish spell." The save and the damage were the engine's; the rest was the DM's. What was missing: a lasting effect that an Instantaneous spell leaves, that bars casting, that repeats a save by the world's clock, and that other spells can end.

1. **What exists.** A cast is refused for Rage's `noSpells` (an effect of the creature's own, engine/casting.js), a Verbal component in Silence, a whole form, untrained armour. An instant spell may leave a *bound* effect (`boundEffect`, engine/rolls.js): it lives as long as its parts. The world clock (`s.clock`, minutes) moves in `rests.js`, `travel.js` and `features.js`, each of which calls `durations.js tick`. No Magic-action flag is needed for a spell: every spell cast as an action goes through `cast`, which is refused whole.
2. **The step `noCast`.** `{ noCast: { save: "int", every: 30 } }`, a step of a spell's `onFail` (or any list): the creature it works on can't cast spells (so it can't take the Magic action to cast one). `save` is the ability of the repeated save, `every` the days between saves (a whole number of days, 1 to 365). The save's DC is the cast's. The step makes an effect of its own for each creature it bars (a bound one, duration `special`, as Command's and a counted save's are), with a part `{ target, noCast: { save, dc, days, next } }`, where `next` is the clock minute of the next save (the cast's time plus `days`). An Instantaneous spell has no effect of its own, so the step makes it; nothing is made on a passed save, whose branch does not run. The effect's `source` is the barred creature itself and it carries `noSpells: true`, exactly as Rage's effect does: the four places that read the mark (`cast`, rolls.js `slotsFor`, resolve.js `hitWays`, ai.js `casterStep`) ask `fx.source === creature.id && fx.noSpells`, so a barred creature is neither offered a spell by its standing instructions or its smite choices nor sent to cast one by the brain, without any of those files changing. The caster is not kept (nothing reads it, and the party is never told who it was). Two casts of one spell on one creature make one bar.
3. **The bar.** `durations.js` `castBar(s, e)` is the lasting effect that bars `e`, if any. `cast` refuses with the effect's name before anything is spent or changed, beside Rage's refusal. A refused cast changes nothing.
4. **The repeated save.** `tick` (every move of the clock) finds each live `noCast` part whose `next` has come, rolls the save for the creature (as a turn's repeated save is rolled: a spell's, so magical, with the creature's own modifiers), puts a `save` event, and on a success ends the part (and the effect, nothing else left of it); on a failure `next` moves on by `days`. If the clock jumped over several periods the saves are rolled one after another until one succeeds or the clock is reached. A dead creature is not rolled for. The hook is `ON.noCast`, set in `engine/casting.js` (the roll is the engine's, durations.js does not roll).
5. **Ending it by a spell.** `cure` takes one more word, `noCast`: it ends every `noCast` part on the creature, whatever cast it. Greater Restoration has that step with no `ifChoice` (whatever it was cast to end, the SRD says it ends Befuddlement) and Heal has it in its list. Wish stays `manual` and its entry is not changed (the Befuddlement entry says a Wish that ends it is the DM's to apply) (the DM picks what a Wish does; the DM's `endEffect` ends the bar).
6. **What stays the DM's.** (a) A Magic action that is not a cast: using a magic item (`use`, engine/features.js), a master's `command` or `dismiss` (engine/companions.js) and a creature's own Magic-action features are not stopped: they do not read the mark. The DM judges them. DEBT T156. (b) A Wish that ends it is the DM's.
7. **Who is told what.** The refusal goes to the actor, as every refusal. The effect and its part are sent for a creature the party owns (view.js sends the part of an `open` creature; nothing for a hidden one); the repeated save's event names the creature, so a player is sent it only for one the party can see, as a turn's repeated save already is. No new field is read by a player of someone else's creature. No twin: nothing hidden is made visible by it.
8. **Tier.** `assist`, as it was. The engine bars casting, repeats the save and ends the bar; the Magic actions that are not casts (point 6a) and a Wish are the DM's, which a `manual` step in the entry says. The step is `{ manual }` after the `noCast` in `onFail`.
9. **Tests.** `packages/rules/test/befuddlement.test.js`.

## Build notes: T156(1), the Magic action that is not a cast (Befuddlement)

Befuddlement: the target "can't cast spells or take the Magic action". #1152 barred the cast (`castBar`); this bars the Magic actions that are not casts.

1. **One check.** `engine/shared.js` `magicBar(s, e, what?)`: refuses with "X can't take the Magic action: <effect name>" when `castBar(s, e)` finds a bar, before anything is spent. It reads `castBar` only: Rage's `noSpells` bars a cast but not the Magic action, so a raging creature may still take one. A refused action changes nothing.
2. **Where it is read.** (a) `engine/companions.js` `magicAction` (the one place that charges the master's Magic action there): a `command` with `bond.cost: 'magic'` (the Mage Hand), `dismiss` and `recall`; the DM's release of a familiar from a master who can't act (`release`) is not a Magic action and is not barred. (b) `engine/features.js` `feature`: a feature action whose `time` is `action` and that is not a part of the Attack action (`inAttack`: a breath weapon) is the Magic action (Channel Divinity, Divine Spark, Turn Undead, Wild Shape's Moonlight Step and the like; the vocabulary has no flag of its own), checked before its form, its cost or its steps; also the form path (`shapeShift`). (c) `engine/features.js` `planItem` (`use` with an item): a use whose time is `action`, and, since reading or casting a spell from an item is a cast, any use of a spell (a scroll, a wand's spell) whatever its time, with "can't cast spells" for a spell that takes another time.
3. **Not covered here; settled later.** A spell's later Magic action (`again` in `engine/casting.js`: Moonbeam's move, Call Lightning and the rest) did not read the bar; #1172 bars it. `moveZone` needs no bar: its moves are a Bonus Action (Flaming Sphere), movement (a pack) or a drift, none a Magic action. A cast itself (`cast`, casting.js) and the brain's cast read the bar already.
4. **Tier.** `befuddlement` stays `assist`: the `manual` step is kept for Wish, and its text no longer says the Magic actions are the DM's.
5. **Tests.** `packages/rules/test/befuddlement-magic.test.js`.
6. **A spell's later action (#1172).** `engine/casting.js` `againSpell` calls `magicBar` before anything is spent when the later action's time is `action` (`again.other`'s own time counts): Moonbeam's move, Call Lightning, Sunbeam, Vampiric Touch, Eyebite and Dispel Evil and Good, each a Magic action in the SRD; Heat Metal's Bonus Action is not barred. `packages/rules/test/befuddle-again.test.js`.

## Build notes: #1157, damage ends the whole spell (Animal Friendship)

Animal Friendship (SRD 5.2.1): "If you or one of your allies deals damage to the target, the spell ends." Cast with a higher slot on several Beasts, damage to any one of them ends the spell on all of them. The engine ended only the damaged Beast's charm (`ends: { on: 'damaged', by: 'source' }` ends one part) and the DM ended the rest (DEBT W39).

1. **The word.** `ends.whole: true`, on a condition or modifier step whose ending is `on: 'damaged'`. When that part ends by damage, `durations.js` `damaged` ends the whole lasting effect with `endEffect` (every part on every target, the usual `effectEnd` event and `afterEnd` steps), not only that part. It changes nothing else: who may end it is still `by` (with `by: 'source'`, only the caster or a creature on the caster's side; damage from no creature, or from another side, ends nothing, and the part stays). Without `whole`, every existing ending behaves as before (Charm Person, Charm Monster, Turn Undead and the rest).
2. **Lint and reader.** `schema.js` `lintSteps` says `ends.whole` is true and goes only with `on: "damaged"`. The reader says "When it ends, the whole spell ends, on every creature it holds."
3. **Entry.** `animal-friendship` says `ends: { on: 'damaged', by: 'source', whole: true }`. Nothing is left for the DM (the Beast limit is the target filter), so the tier is `auto` and the text no longer names the DM.
4. **No twin.** Nothing hidden is added: the effect already ends for every target through `endEffect`, whose event is sent as any ending is.
5. **Tests.** `packages/rules/test/animal-friendship-whole.test.js`.

## Build notes: #1158, an ability score that is drained (the Shadow's Draining Swipe, Greater Restoration)

SRD 5.2.1, Shadow: Draining Swipe, "Hit: 5 (1d6 + 2) Necrotic damage, and the target's Strength score decreases by 1d4. The target dies if this reduces that score to 0. If a Humanoid is slain by this attack, a Shadow rises from the corpse 1d4 hours later." Greater Restoration ends one of: a level of Exhaustion, Charmed or Petrified, a curse, "any reduction to one of the target's ability scores", "any reduction to the target's Hit Point maximum". Until now the engine kept the second to last only as a lasting modifier and the last as the pool `maxLost`, and handed both to the DM.

1. **The step.** `{ abilityDrop: { ability: "str", dice: "1d4" } }` (a plain dice expression of one kind, `NdM`), in any list; the Swipe has it after the damage step in `onHit`. It rolls the dice (the game's seed) and lowers the target's score by that much, and by no more than it has. A dead target is passed over. When the score reaches 0 the creature dies (`died` event, Concentration lost: as a `kill` step does, no Death Saving Throws: the SRD says "dies"); nothing else (Death Ward does not read it: the SRD's ward is for an effect that kills without damage, and this one comes with damage and a hit that already dealt it, so it is not asked). Event `abilDrop { id, ability, amount, score }`.
2. **Storage.** The live score, `abil[x]`, is lowered in place, so what reads the score live sees it: saving throws and ability checks (a character's, from its score), spell attack and save DC, Concentration, carrying and the like. What was worked out from the score when the creature was made does NOT follow it: a character's weapon attack bonus and damage and its AC (`derive.js` bakes them into the record; `resolve.js` uses `atk.bonus`), and a monster's `saveBonus`, skills and attack bonuses. DEBT T157. A rebuild lowers `abil` after `derive`, so rebuilt attacks use the unlowered score as well. The reduction is also kept: `abilLost: { str: 3 }`, the total taken from each ability, present only for the ones lowered. Why a second field: a sheet rebuild makes `abil` again from the sheet, and Greater Restoration needs the amount to give back. No state version bump: the field is optional and a game that has none is unchanged; nothing is derived from it. In a form (Wild Shape, Polymorph) the form's own score is the stat block's and is not lowered: the creature's own score, which it leaves the form with (`form.kept.abil`), is. A Long Rest does not give it back: the SRD gives it back only by a spell or an effect that says so.
3. **The rebuild.** `sheets.js` `carryPlay`: a creature remade from a sheet (`remake`, a level) takes the sheet's scores and has `abilLost` taken off them again, leaving at least 1 (a score of 0 is a death, which is kept as any `dead` is); `abilLost` is carried with what it actually took. A hand-typed record (`editCharacter`, no sheet) is the DM's word on the scores: the form sends back the shown, already lowered, numbers, so they stand and `abilLost` is carried as it was, not taken off again.
4. **Greater Restoration, ability score.** `cure` takes the word `abilityScore`: it gives back the reduction to one ability and clears its entry. The choice of the spell is one value (`ability-score`), so the cast does not say which. The engine ends it when the creature has a reduction to only one ability, and gives back at most that reduction (and no score past 30, if a hand-typed record raised it since) (the engine keeps the total of each ability as one reduction). With reductions to several abilities the engine ends none and hands the choice to the DM in a `manual` event that names them (a cast `choice` offers one value of one list, and `engine/casting.js` is not in this job's files). With none, it passes over.
5. **Greater Restoration, Hit Point maximum.** The engine pools drains in `maxLost`, and a pool cannot be split into the effects that made it. So the drains are counted too: `maxLostHits`, how many drains the pool is made of (each `maxHp` step that took something adds one; a Long Rest clears it with the pool; the rebuild keeps it with the pool). `cure` takes the word `maxLost`: when the pool is of exactly one drain the engine gives it back whole (`maxHp` event, as a Long Rest does; Hit Points are not raised); when it is of several, it ends none and the `manual` event names the creature and the pool for the DM to split; with no pool it passes over. A maximum lowered by something that is not a `maxHp` drain (a lasting modifier) is not in the pool and is the DM's, as before; the entry's `manual` step says so.
6. **Who is told what.** `abilLost` and `maxLostHits` are creature fields sent for a creature the party owns, as `maxLost` is (`view-fields.js`); a creature the party cannot see is sent nothing, so a hidden Shadow's drain reaches only the player of the creature it hit, as damage does. The `abilDrop` event names its creature, as `maxHp` does, and is not one of the types view.js sends a player (it is not in `AS_IS`): a player is told by the creature's fields, `abil` and `abilLost`. Twin: a Shadow the party does not know of drains a party member, hidden alive, dead and gone.
7. **Tier.** Shadow: stays at its tier, the Draining Swipe's ability drop is now the engine's; the rising of a slain Humanoid as a Shadow 1d4 hours later stays a `manual` step. Greater Restoration: `assist`, as it was; the pick among several reductions, a split of several drains and a curse the engine does not keep are the DM's.
8. **Tests.** `packages/rules/test/ability-drop.test.js`.

## Build notes: escape from a spell's hold (#1169)

SRD 5.2.1: Entangle, Web, Black Tentacles and Ensnaring Strike each restrain a creature and say it "can take an action to make a Strength (Athletics) check against your spell save DC" (Entangle: "ending the condition on itself on a success"; Web: "it is no longer Restrained"; Ensnaring Strike: "On a success, the spell ends"). Until now the engine ran the save and left that check to the DM. The `escape` action already did it for a grapple (`g.holds`, escape DC); this reuses it.

1. **The key.** A `condition` step on `restrained` may carry `escape: { skill: "athletics", ends: "condition" | "spell" }`. Closed vocabulary: the skill is only `athletics`, `ends` is one of the two, nothing else is allowed in the object, and the DC is not written in it: it is always the caster's spell save DC as cast. A number in `escape` is still a grapple's escape DC (a Grappled step in a creature's action); `lintHold` tells them apart by the type. The key is for a spell that lasts (the part needs a lasting effect), not for a creature's action.
2. **Storage.** `effects.js` makes the condition as before (`kit.condition`) and then sets `escape: { skill, ends }` on the part that call made on the lasting effect (the part is `{ target, cond, escape, ...ending }`) and the cast's spell save DC on the effect itself, `fx.escapeDc`. Why the effect: `view.js` sends a party creature's parts whole but builds an effect's other fields by name, so a monster caster's DC is not sent to a player (a grapple's escape DC is withheld the same way, `view.js` `holdsShown`); the client row then shows no DC for a player, and the DM and solo play, which read the full state, show it. The `check` event's `dc` is withheld by `view.js` already, for an `escape` that is not the party's. Nothing is kept when no part was made (immune, already Restrained, no lasting effect) or no DC is known (a cast with no DC): the condition is then the DM's, as before. `durations.js` `breakFree(s, ev, fx, p)` ends it: `ends: "condition"` ends only that creature's part (the condition goes, a `condEnd` event; the spell, its terrain and its other creatures stay), `ends: "spell"` ends the whole effect (`effectEnd`). No state version bump: the field is optional on a part and a game with none is unchanged. A party creature's own parts are sent whole (`view.js` clones them), so the client reads the key; a part on a creature the party only sees is sent as a condition and nothing more, as before.
3. **The action.** `{ type: 'escape', actor, effect? }`. With `effect` (a lasting effect's id) it is the spell's; with `from` it is the grapple's; with neither it is the one thing the creature can escape, a spell when it has a Restrained part with `escape` and no grapple, a grapple when it has no such part (the old path and its refusals, byte for byte). Held by a grapple and a spell, or by two spells, it must say which. Refused before anything changes: out of turn and with no action left in a fight (the same budget rule as the grapple's), down or unable, a skill other than `athletics`, an `effect` that does not hold it, `effect` and `from` together. It rolls `abilityCheck` for Strength (Athletics) against the effect's `escapeDc`, with Advantage and Disadvantage from the creature's modifiers as any check (the `escape` tag of Powerful Build is the grapple's and is not set), spends the action in a fight and nothing out of one, and pushes the usual `check` event with `escape` (the caster's id, `someone` when none), `effect` (the spell's name), `dc` and `success`.
4. **The brain.** `ai.js` `escaping` weighs the spell's holds with the grapple's, under the same conditions (nothing it can hit from where it stands, no one of its own held, an action left): the lowest DC wins, and a spell's is sent as `{ type: 'escape', actor, effect }`.
5. **The client.** `grapple.js` `holdRows` offers an Athletics row for each spell that holds the creature, labelled with the spell's name; `effect` is sent only when more than one thing holds it (a view may carry a zone's alias in place of an effect id).
6. **Content and tiers.** Entangle: `auto` (nothing is left to the DM: the save, the terrain and the check are the engine's). Web: stays `assist` (its collapse, a creature that leaves the webs, burning). Black Tentacles: stays `assist` (the entry has no Difficult Terrain). Ensnaring Strike: built as a spell cast right after a weapon hit (`hit: { with: "weapon" }`, concentration, the save, Restrained with `ends: "spell"`, 1d6 piercing at the start of each of its turns, `higher.slot.damage`); `assist`, because a Large or larger target's Advantage on the save has no tag (`target.largeOrLarger` is planned in `on-hit.md`, O2), the success ending the spell is the DM's (`endSpell` is for an `eachTurn` only) and a creature within reach helping with the check is the DM's: the engine's escape is the target's own. Freezing Sphere's frozen water is not built (an instant spell has no lasting effect to hang a part on; the DM keeps it). The Black Tentacles `escape` and the other three `checked` flags stand: every field compared with the SRD text.
7. **Tests.** `packages/rules/test/spell-escape.test.js`, `packages/client/test/grapple.test.js`.

## Build notes: movement cost in a spell's area (#1179)

SRD 5.2.1: Wall of Thorns, "For every 1 foot a creature moves through the wall, it must spend 4 feet of movement"; Gust of Wind, "Any creature in the Line must spend 2 feet of movement for every 1 foot it moves when moving closer to you". Difficult Terrain: "Every foot of movement in Difficult Terrain costs 1 extra foot, even if multiple things in a space count as Difficult Terrain."

1. **The key.** A lasting spell with a single Line area may carry `terrain: { cost: 2 | 4, toward?: true }` (beside `obscured`, say). `cost` is the feet of movement a foot moved in the area costs; `toward: true` limits it to a step that ends nearer the caster than it began. Closed in `schema.js` (`lintTerrain`, the `terrain` key list, `HOMEBREW_RANGES` `terrain.cost` 2 to 4, `HOMEBREW_TYPES`); the reader words it.
2. **What was settled: the dearest holds.** A cost is a per-foot price, not an extra, so it is not added to Difficult Terrain or overgrown ground and not multiplied by them: a step pays the dearest of the costs that apply (ground, Difficult Terrain 2, overgrown 4, a spell's area 4 or 2). Wall of Thorns over forest is 4, not 6; over overgrown grass 4, not 8; Gust of Wind over Difficult Terrain is 2. Freedom of Movement does not remove it (it frees a creature of Difficult Terrain only); dragging a creature still adds its toll on top.
3. **Where it is read.** The cast (`engine/casting.js`) copies `cost` and `toward` from the entry into `fx.terrain` beside the area it lays out (`hexes`, `origin`, the wall's height), and `costAt` reads them there: a homebrew spell is in `SPELLS` only inside `using`, so a preview or the brain outside it would otherwise see no cost. `terrain.js` `costAt(s, from, pos, mover, seen, costOf)` answers for one step; `engine/world.js` `moveOptions` takes the dearest of it and the tile's cost for walking and climbing steps, for each swimming step and for each flying step. `moveOptions` is the one path finder every `move`, the reach preview (the client reads the same reach) and the monster brain (`ai.js` calls it) use, so they agree: nothing else changed.
4. **Which steps.** The cost is by the cell a step enters, as every other terrain's is (the destination column is in the area, at the height the wall stands; a big creature by any cell of its space). Wall of Thorns costs anyone moving through it, a flyer too, below its 10 (or the ring's 20) feet. Gust of Wind: any creature in the Line, flying or swimming too, but not its caster. "Closer" is the grid's distance, from the caster's space where it stands now: `G.dist(to, caster) < G.dist(from, caster)`, height not counted; a step sideways (the same distance) or away costs what it would.
5. **Hidden casters.** A wall's zone is sent to the party (under an alias, drawn where its cells are seen) whoever cast it, so its 4-for-1 cost reveals nothing more and is charged to everyone. Gust's `toward` cost would tell which way its caster lies, so a party creature is charged nothing by a Gust whose caster is hidden or not known (`shellSeen`), and the cast gives the DM a partial `manual` note (DM-only: `view.js` drops partial notes for players) to charge it by hand. Monsters and the caster's side always pay. Forced movement (Gust's push, a push into the wall) goes by no step cost and spends no movement. Twins: `packages/server/test/twin-worlds.test.js`, "gust of wind" (fails without the guard) and "wall of thorns" (fails if the wall's cost is made to hang on the caster being known).
6. **Content and tiers.** Hex and Hunter's Mark carry the key; texts say the move is the engine's. Both stay `assist`: Hunter's Mark's Advantage on Wisdom (Perception or Survival) checks to find the target is not in the modifier vocabulary (no modifier says "to find a creature"), so it stays the DM's, and the longer Concentration of a higher slot is the engine's as before. `checked: true` is kept: the numbers (1d6, the types, the range, the times) were not touched. The reader (`reader.js`, `laterAction`) says the move in words.
7. **Tests.** `packages/rules/test/mark-move.test.js`; the client's `againaim.js` `againChoice` no longer asks for Hex's ability again (the client's one change, pinned in `packages/client/test/againaim-choice.test.js`).

**Amendment: a cast that only opens the later action (`open`), and a zone's later action (`move`) (#1017, DEBT W87 (4)).**

Two shapes the first design left out. Both are keys in the `again` object, so a spell's record still says in one place what its later action is.

1. **`again: { time, open: true }`: the cast does nothing at a target; the spell's steps are the later action's alone.** ("Until the spell ends, you can take a Bonus Action on each of your turns to restore 2d6 Hit Points to one creature in the aura": the first healing is a later action, not part of the cast.) The spell's `target` and `effects` describe the later action, as they do for every `again`; `open` only says the cast runs none of it.
   - **The cast** is paid for and made as any cast is (time, slot, components, Counterspell, Concentration, the `cast` event, the lasting effect with its caster as `source`), but it names nothing and catches nobody: `targets` is empty, no creature is revealed, no step is run, and a harmful one starts no fight (it harms nobody). The effect is on its caster (`fx.aimed` is the caster, which is how Dispel Magic finds a spell that has put no part on anyone).
   - **The cast's aim fields are not read** by the cast (`hex`, `toward`, `target`, `targets`): they are neither needed nor refused. (`apply()`'s own rule still holds, as for every action: a creature id a player sends must be one the party knows of, answered before any handler.) Why not refused: the client and the dry run aim a cast from the spell's `target`, which for an open spell is the later action's, so a refusal would make the spell uncastable from both until they change; and a field that is never read can tell a player nothing (a refusal that looked at it could). The cost is a client that asks for an aim the cast does not use, until the follow-up (DEBT W87).
   - **The later action** is `again` exactly as built: same refusals, same spending, the steps at `fx.level`. It may be taken on the turn of the cast if its time is still there (an action to cast, the Bonus Action to use: "on each of your turns").
   - **The name `open`**: the cast opens the action and does nothing else. (`defer` and `later: true` say when, not what the cast does; `cast: false` reads as "is not cast".)
   - **The lint** allows `open: true` only; not with `aim: 'same'` (the cast catches nobody to repeat on), not on a spell with a `zone`, a `terrain`, a `choice` or a `reaction`, and not with a step the cast itself makes before the steps run (`summon`, `wall`, `glyph`, `portal`, `imbue`, `teleport`): those would be made by a cast that is meant to do nothing.
2. **`again: { time, move: feet }` on a spell with a `zone`: the later action moves the area, and the zone's own steps go off on what it moves onto.** W87 (4) asked which steps a zone spell's later action runs, the zone's or the cast's. The SRD's zone spells with a later action all move the area (Moonbeam: "you can take a Magic action on later turns to move the Cylinder up to 60 feet ... A creature also makes this save when the spell's area moves into its space"; Flaming Sphere rolls, which `moveZone` and `zone.move` already do); none strikes again with the cast's steps while its zone stays. So there is one reading, the zone's own, and no key to choose between two: `again` on a zone spell must have `move`, and the lint refuses any other `again` beside a `zone` with a sentence that says so.
   - **The action** is `{ type: 'again', actor, effect, hex }`: `hex` is the point the area moves to, more than 0 and at most `move` feet from where its point is now, on ground the area can be laid out on. No range from the caster and no line of sight is asked (the SRD asks for neither, and `moveZone` asks for neither), but **a player may put it only where the party has seen**: the point and every cell of the area there must be explored ("Pick a place the party has seen"), or a beam swept through unexplored rooms would roll dice for whoever stands in them (review of #1018). `toward`, `target` and `targets` are refused. It spends the time as every later action does.
   - **What goes off**: the area is laid out anew at the point (`zones.js` `shiftZone`), and every creature now in it that was not before has entered it (`entered`): the zone's steps run on it if the zone goes off on `enter`, once a turn if the zone says so. A creature that stays inside as the area moves is not made to save again by the move. A creature the DM hid that the zone goes off on is revealed, as one caught in the area when it is cast is (a beam that lands on a creature finds it), and its `revealed` event is put before the zone's own; one the zone leaves alone (it has had its go this turn, `seen`, `foes`, a type the area spares) is not.
   - **Not `moveZone`**: that action rolls a sphere along the ground for a Bonus Action, cell by cell, and stops at the first creature (`zone.move`). A zone may have `zone.move` or `again.move`, not both; `again.move` is for an area that is put somewhere else whole (a sphere, a cylinder or a cube laid out at a point; not an Emanation, a wall, or an area laid out from a space).
   - **Outside a fight** a harmful area moved onto a creature of another side that its caster's side knows of starts the fight with that creature and is not moved, as `again` at a new aim and a cast do (review of #1018: otherwise the move was a free strike, as often as wanted). It is decided on known creatures only, so the answer never depends on a hidden one; onto an empty point it is free.
3. **What players are sent.** Nothing new is kept in the state: an open cast's effect is an effect like any other, and a moved zone has new cells and a new point (the `zoneMoved` event `moveZone` already sends, after the later action's `act`). So `view-fields.js` is unchanged. Twin: `twin-worlds.test.js`, "again.move (twin)" (a creature in an unexplored region where the area is moved to, or where its edge would reach, against none there: refused alike, no die rolled). A creature the DM hid in the open is the decided exception: the area lands on it and it is revealed, as at a cast, so those two worlds differ by design. An open cast never reads its aim, so it cannot differ by who is hidden.
4. **Content.** Moonbeam has `again: { time: 'action', move: 60 }` and its text no longer hands the move to the DM; it stays `assist` (a shape-shifter's reverting and its Dim Light are the DM's). No SRD spell takes `open`: the SRD's one spell of that shape, Dragon's Breath, gives the action to the creature touched, not the caster, with a Cone of its own and a damage type chosen at the cast, which is more than this key says (DEBT W87). The key is for a table's own spells.
5. **The reader** says of an open spell "Casting it does none of this: the cast only starts the spell, names no target and catches nobody. While the spell lasts and the caster is its source, as a Bonus Action (on the turn of the cast too, if that time is left), the caster can do it ..." and of a zone's later action "On a later turn, as an action, the caster can move the area up to 60 feet ...; a creature the area moves onto has entered it" (and the zone's own paragraph says it stays where it was laid out "until its caster moves it").

**Build notes (as built, #1017).** `engine/casting.js`: the cast skips its aim and its steps for an open spell (`open`), and `againSpell` hands a spell with `again.move` to `againMove` (the point's height is found from where the area is, the area is laid out by `aimArea` with no range, then `shiftZone` and `entered`, as Conjure Animals' pack moves). `content/schema.js` `lintAgain` (keys `open`, `move`; `HOMEBREW_RANGES` `again.move: [5, 120]`, the SRD's largest being 60), `content/reader.js` `laterAction`. `effects.js`, `zones.js` and `view-fields.js` needed no change. Test: `packages/rules/test/again-open.test.js` (the lint; an open cast and its Bonus Action through `apply()` with a pack of its own; a harmful open spell outside a fight; Moonbeam and a homebrew beam moved, a creature that stays inside, a hidden creature found, the refusals); `reader.test.js` has a fixture for each shape (Mending Aura, Pale Beam) and `reader-golden.txt` grew by their 35 lines. The sample pack is unchanged (no step kind is new, so `dryrun.test.js` asks for nothing, and an open spell in it would show the dry run doing nothing: W87 (10)), so its pinned hashes and the smoke's counts did not move. No SRD spell changed tier. Open points: DEBT W87 (10) to (13).

**Amendment: a later action with steps and an aim of its own (#1021).**

Many spells do one thing when cast (a lasting benefit on the caster: a resistance, a speed, a light) and give a *different* action for as long as they last, with its own target and its own save or damage ("Until the spell ends, you can take a Magic action to ... a 15-foot Cone ..."). `again` ran only the spell's own steps at the spell's own aim, so such a spell stayed `assist`. Worker's design, within the issue's bounds:

1. **The form: `again: { time, target, range, effects, higher? }`.** `target`, `range` and `effects` are written as a spell's own are and come together, all three or none: with them the later action runs `again.effects` at `again.target` within `again.range`, measured from the caster; without them `again` is exactly as it was. `higher` (optional, the shape of a spell's `higher`) grows the later action's steps, targets and range; the spell's own `higher` grows the cast's steps only, since the two roll different dice. Nothing is inherited piecemeal (own steps at the spell's aim, or the spell's steps at another aim, are not built and the lint says so).
2. **What it may be.** The aim is the caster (`self`), creatures (`creature`: `count`, `repeat`, `within`) or an area the engine can lay out (not `placed`, not `space`, not several shapes). Not a map object, not a wall, and not `creature.types` or `creature.dead`: a cast leaves an invalid target out and judges a body, and the later action has neither rule built. The steps are the step vocabulary as it is, less what a cast itself makes or needs named in the cast: `summon`, `wall`, `glyph`, `portal`, `imbue`, `teleport`, `polymorph`, `counter`, `water`, `overgrow`, `upfall`, `cut`, `meld`, `revive`, a `move` to a `chosen` space, a `withHit` step and anything that reads the cast's `choice` (`ifChoice`, a `chosen` value). It goes with `time` only: `aim`, `open` and `move` are refused beside it (`aim: "same"` is the cast's creatures, which a later action with its own aim does not have; an `open` cast runs the spell's own steps later, and here they are the cast's; `move` is the zone's). It is not for a spell with `hit` or `reaction`. **It may stand beside a `zone`**: the question the first design left open (the cast's steps or the zone's?) does not arise when the later action has steps of its own, and a mantle that burns those who come near while its caster throws fire is the commonest spell of this shape. The zone stays where it is and goes off as it did.
3. **The lint** (`content/schema.js` `lintAgain`) gives `again.target`, `again.range`, `again.higher` and `again.effects` the checks a spell's own get (`lintTarget`, the range rule, `lintHigher`, `lintSteps`, the self-save rule, the choice rule), each message prefixed "in `again`:", then the refusals above. A spell marked `auto` may not have a `manual` step in its later action. The spell itself still needs a duration and a working step of its own (that is the cast). Strict mode (homebrew) knows the keys and their types; `HOMEBREW_RANGES` has `again.range` (5 to 1,200 feet; no SRD spell uses it), and the numbers inside are held to the ranges a spell's own are (`area.size`, `step.*`). The work and dice budgets count the later action as a cast of its own at the highest slot, and the dearer of the two is the spell's.
4. **The engine** (`engine/casting.js` `againSpell`). The action is `{ type: 'again', actor, effect, ...the aim fields a cast of that target takes }` (`hex` for an area, `target`/`targets` for creatures, none for `self`). Every refusal, the spending and "it is not casting a spell" are as before. What is the cast's: the spell's id and name, the save DC and the spell attack bonus (the caster's for that spell, now), the level (`fx.level`: the later action's steps are scaled by `again.higher` for the slot the spell was cast with, and by the caster's level for a cantrip), and the effect (`src.fx`: a lasting part the later steps make joins it, so ending the spell or losing Concentration ends that part and takes the action away). What is the later action's own: its steps, its aim and range, whether it does harm (judged from its steps, so a warding spell with a fiery later action starts a fight and one with a healing later action does not), and `repeat`/`within`. The cast's own steps are not run again: the benefit the cast gave is applied once.
   - **Outside a fight** a harmful one aimed at others starts the fight and is not taken, exactly as `again` does today (an area: the fight is placed on the caster, whoever is caught, so it never depends on a hidden creature).
   - **A point a player names** (a sphere, a cylinder or a cube laid out at a point within range): the point and every cell of the area there must be cells the party has explored ("Pick a place the party has seen"), as for `again.move`, and for the same reason: the action costs no slot, so a blast thrown into rooms nobody has seen would roll dice for whoever stands in them, as often as wanted. An area that starts from the caster (a cone, a line, an Emanation) is not held to it, as a cast's is not. The DM is not held to it.
5. **What players are sent.** Nothing new is kept in the state: no field on the effect, the creature or the fight (`view-fields.js` unchanged). The event is the `act` the later action already sends. Twin: `twin-worlds.test.js`, "again with its own aim (twin)": a creature in an unexplored region where the point is named, or where the area's edge would reach, against none there; refused alike, no die rolled.
6. **The reader** says "While the spell lasts and the caster is its source, as an action, the caster can do something else than the cast did:" and reads the later action's steps, aim and growth under it as it reads a spell's, then "The spell's save DC, attack bonus and level are the cast's ...".
7. **Content.** No SRD spell changes tier. The survey (every "Magic action"/"Bonus Action ... later turns" in the SRD's spells): the SRD's spells of this shape are Produce Flame (a light, and a Magic action to hurl fire: already built as the attack the spell gives, `arm`) and Dispel Evil and Good (a ward, and two functions of which either ends the spell: this key gives one later action and cannot end the spell, and "sent back to its home plane" is the DM's; it stays `assist`). The others are not of this shape: Eyebite, Telekinesis, Call Lightning, Sunbeam and Heat Metal repeat the cast's own steps; Hex and Hunter's Mark move a mark when its bearer drops; Spiritual Weapon, Arcane Sword, Faithful Hound, Moonbeam and Flaming Sphere move a thing; Detect Thoughts probes the creature the cast read; Dragon's Breath gives the action to the creature touched. The key is for a table's own spells (the elemental mantles of the owner's pack). The sample pack's Stone Hide has one (a Cone of grit as an action), which `hb lint`, `hb read` and the pinned hashes cover.
8. **Not built** (DEBT W91): the client's "X again" row aims a later action with the spell's own aim, not `again.target`; several later actions on one spell, or one that ends the spell (Dispel Evil and Good); `creature.types`, a body, an object or a wall as its aim; the dry run still shows the cast alone.

### Healing from damage dealt (`drain`) (amendment, #1013)

Vampiric Touch ("you regain Hit Points equal to half the amount of Necrotic damage dealt") was held at `assist` by the want of a way to say it; DEBT's missing-vocabulary table listed "healing from damage dealt". Lead's design (V036), built on the `again` train (#1009, #1011):

1. **`heal: { drain: 0.5 | 1 }`** is a `heal` step whose amount is no dice but a fraction of the damage the step list's `damage` step just dealt to this target: half or all of it, rounded down. The creature that regains it is the **actor** (the caster, or the creature acting), not the target. It runs through the ordinary heal (`engine/rolls.js` `heal`: the maximum, waking a creature at 0 Hit Points, the Life Bond hook for a spell of level 1 or higher). 0 dealt heals 0 and sends no `heal` event; a dead actor regains nothing.
2. **The lint** (`content/schema.js`): `drain` is 0.5 or 1 and the only key of the `heal` object; the step has no `addMod` or `atLeast`; and some `damage` step comes before it in the same list (an `onHit`, an `onFail`, the top list). `HOMEBREW_RANGES` has `heal.drain: [0.5, 1]` (a half step). The reader says "The attacker regains Hit Points equal to half the damage dealt (drain 0.5), rounded down." (the number is said, as every number in a reading is; goldens: Life Leech in `reader-golden.txt`).
3. **"Damage dealt", the reading chosen (the lead's ruling).** The SRD defines no such term and never caps it. The engine reads it as the amount its `damage` event reports: **what the target took** after Resistance, Immunity and Vulnerability (the order the SRD sets) and a save's half, **Temporary Hit Points it soaked included** (they were lost, so the damage reached them), and **no cap at the Hit Points the target had**: a hit that takes 10 from a creature with 3 Hit Points left heals 5, so the log's "takes 10" and the heal agree. Damage that the steps of one list land together (a hit's slashing and its fire) is one amount; a drain takes it whole. A damage step that did not run (a `when` that fails, a spell a reaction blocked) leaves 0, even if an earlier damage step of the list dealt something.
4. **Vampiric Touch** has the drain after its damage and `again: { time: 'action' }` (a new aim at a creature, touch range as entered), no `manual` step, and is `auto`. The range is still entered as touch where the SRD says Self (so the engine can reach a creature within reach).
5. **The Vampire's and the Vampire Spawn's Bite are not changed**; see the open question below.

**Build notes (as built, #1013).** The amount is kept on the step list's frame (`f.dealt`, set by the damage step as `f.rolled` is). Test: `packages/rules/test/drain.test.js` (the lint, the reading, Vampiric Touch on a hit, with Resistance, Immunity, a nearly dead target (uncapped), Temporary Hit Points, the caster's maximum, a miss, two targets each healing by their own damage, a skipped damage step, and the `again` action on a second creature). The sample pack's Dust Lance drains half; the pinned hashes of the sample pack in `homebrew-subclass.test.js` moved (player 165f2708e9 to 9655a4e49b, DM 8776fcef0d to 77b3775c90), and the smoke's counts did not (no entry was added). One existing test's message changed: `spell-kinds.test.js`, Vampiric Touch's note that its healing was the DM's.

**Left open (not decided here).** The Vampire's Bite ("The target's Hit Point maximum decreases by an amount equal to the Necrotic damage taken, and the vampire regains Hit Points equal to that amount") regains the **Necrotic** damage only, not the Piercing part that lands with it. The bite's two damage steps land together as one instance, and `drain` takes the whole amount, so `drain: 1` there would heal the Piercing as well (wrong by 1d4 + 3). Naming the type (`drain: 1, of: 'necrotic'`), or splitting the steps, changes either the vocabulary or the Concentration and death-save counting, so the Bite stays `manual` (with its Hit Point maximum, which the vocabulary lacks anyway). DEBT W89.

**Part 2: `of` and the `maxHp` step (#1015, lead's design V037).** The open question above is closed.

1. **`of` on a drain**: `heal: { drain: 0.5 | 1, of: '<damage type>' }`. With `of`, the amount is only the damage of that type the damage step dealt to this target (the `dtype` of the `damage` events), not the whole. Without `of`, as before. The frame keeps the count by type, `f.dealtBy = { necrotic: 13, piercing: 6 }`, beside `f.dealt`, set where `f.dealt` is set and cleared where it is cleared (a skipped or blocked damage step leaves `{}`: 0 of every type).
2. **`maxHp: { drain: 1, of? }`**, a new step kind: the **target's** Hit Point maximum decreases by the damage (of that type, with `of`) the damage step before it dealt to this target. Only `drain: 1` (no SRD case has another). `t.maxHp` goes down by n; `t.hp` is capped at the new maximum; the loss is kept as `t.maxLost` (a number, absent when 0) so it can be given back; the event is the existing `{ type: 'maxHp', id, maxHp, hp }`. A maximum of 0 or less is 0 and the creature dies (SRD, "Hit Point Maximum of 0"): `durations.js` `lowerMaxHp` (the time of death, a `died` event and the loss of Concentration), whatever kind the creature is (not through `kill`, which Death Ward may stop: this is no instant kill but the rule). The same function lowers the maximum when a lasting effect that raised it ends (Aid), so a maximum a drain has since brought below Aid's own points ends at 0 and kills, never below 0. The step runs on a half-damage success as well as on a failure, by the halved damage (the one step after a `half` save's damage that does: the Succubus's "Failure or Success"). n of 0 does nothing and sends no event; a dead target does nothing. "Damage taken" is read as the drain reads "damage dealt" (part 1, point 3): after Resistance and a save's half, Temporary Hit Points soaked included.
3. **A Long Rest** (`engine/rests.js`) gives the maximum back (`maxHp += maxLost`, `maxLost` removed, a `maxHp` event) before Hit Points are set to the maximum. **Remaking a creature from its sheet** (`engine/sheets.js`, `carryPlay`: levelling, gear) keeps the reduction: the new maximum less `maxLost`, at least 1. **Greater Restoration's** Hit Point maximum part stays `manual`, and the DM has no tool that writes the maximum yet (DEBT W90).
4. **The lint** (`content/schema.js`): `maxHp` is an object with `drain: 1` and an optional `of`; it follows a `damage` step in the same list, as `drain` does. `of` (on either) is a damage type of the closed list, and one of the `damage` steps nearest above it in the same list (the run that lands together, which is what the step counts) has that type, or the entry is refused. `HOMEBREW_RANGES` has `maxHp.drain: [1, 1]`; `HOMEBREW_TYPES` has `step.maxHp`. The reader says "The target's Hit Point maximum decreases by the Necrotic damage taken." (or "...by the damage taken.") and, for a drain with `of`, "The attacker regains Hit Points equal to the Necrotic damage dealt (drain 1), rounded down."
5. **What players are sent**: `maxLost` is classified `sent` in `view-fields.js` for a party creature, as `maxHp` is. A creature that is not the party's is sent only its health word, so nothing of it is new there. Twin: `twin-worlds.test.js`, "maxHp drain" (a hidden creature that carries a drain, alive and dead, against one never drained).
6. **State**: `maxLost` is optional (absent = 0); no migration and no version bump (no test or `migrate.js` needed one).
7. **Content**: the Vampire's and the Vampire Spawn's Bite put `{ maxHp: { drain: 1, of: 'necrotic' } }` and `{ heal: { drain: 1, of: 'necrotic' } }` after the two damage steps; their `manual` keeps the willing-or-held condition (and the Vampire's Spawn rule). Specter, Wraith, Wight (Life Drain) and the Clay Golem's Slam (`of: 'acid'`) use `maxHp`; the Succubus's Draining Kiss uses it on a failure and on a success alike. All stay `assist` (their traits are the DM's). The sample pack's Dust Lance uses `maxHp` and `of`.

**Build notes (as built, #1015).** Test: `packages/rules/test/drain-max.test.js` (the Bite on a failed save: only the Necrotic heals and lowers the maximum, Resistance, Temporary Hit Points, a passed save, a maximum of 0, a Long Rest, two bites, the Clay Golem's Acid, Immunity, the lint, a remake). The sample pack's pinned hashes in `homebrew-subclass.test.js` moved (player 9655a4e49b to 9ea8ea2517, DM 77b3775c90 to 3695e02000); the smoke's counts did not (no entry was added). Open points: DEBT W90.


**Build notes (as built, #1040): `zone.caster`, a zone spell's steps on its caster.** A spell's `zone` may carry `caster: [steps]`: steps put on the caster as part of the same lasting effect as the zone, so `durations.js` ends both together (Concentration broken, the effect dismissed, the duration over, a dispel). The name follows the zone's other keys (`spare`, `foes`, `effects`): the zone says whom its steps are for, `effects` for those who come into it and `caster` for the one who cast it. Nothing in `durations.js`, `zones.js` or `effects.js` changed.
1. **Which steps**: only `modifier` and `light`, the two a spell aimed at its caster keeps on its lasting effect without a creature to aim at. `lintZone` (`content/schema.js`) refuses any other step with "`zone.caster` has only `modifier` and `light` steps", and refuses the key on anything but an Emanation (the caster's own aura), on an action's zone, or on a ward. The list is 1 to 4 steps (`zone.caster` in `HOMEBREW_LENGTHS`) and its steps are linted like any steps (a modifier's ops and ranges, a light's radii). A `condition`, `tempHp` or `eachTurn` on the caster is not built; say so in a DEBT line if a spell needs it.
2. **How it runs**: `engine/casting.js`, after the cast's own steps are queued, begins a second frame on the same effect (`src.fx`) with `zone.caster` (grown by the slot like the zone's steps, and with the cast's `choice` applied) aimed at the caster alone. The steps put their parts on the zone's `fx`, exactly as `target: { self: true }` steps do. An open spell (`again.open`) has none. The zone's own steps are unchanged: `zone.effects` if it has them, else the cast's `effects`.
3. **The caster is not hit by its own aura**: `zones.js` `holds` already says a creature is never in the zone it follows (`c.id === t.id`); kept, with a test.
4. **What the engine does when the caster moves** (reported, not changed): the Emanation moves with the caster, and `entered` compares who was in a zone before a move with who is after it, so a creature the caster walks up to **has entered** the aura and the zone goes off on it, as it does for Spirit Guardians today. A rule such as the Investiture's "not when you are the one who moves" is not kept by the engine; `zone-caster.test.js` pins what it does. The owner's pack should keep that sentence in a `manual` step or accept the difference; a rule for it is a change to emanation movement and is not in this job.
5. **State**: no new field on the state (`fx.parts` and `fx.zone` as before), so no migration and no version bump; a saved game with the aura round-trips (`zone-caster.test.js`). Players are sent nothing new (the parts on the caster are as any self spell's), so no `twin()`.
6. **Content**: the reader (`content/reader.js` `zone`) says "the caster gets the steps listed next, and they last with the zone". The sample pack gained Cinder Mantle (resists cold, sheds light, 1d6 fire on a creature that enters or ends its turn within 5 feet): the pinned hashes in `homebrew-subclass.test.js` moved (player 13ca709b3c to db4c043b5d, DM 91cf9ee561 to 87abf18baf), the smoke's counts moved (29 entries, 19 auto), and `dryrun.test.js` and `hb-cli.test.js` count 29 spells. `reader.test.js` has a fixture (Ember Mantle) and `reader-golden.txt` grew by its 20 lines. No SRD spell needed it (read in `srd52-flow.txt`: Spirit Guardians' aura changes nothing about its caster, and Aura of Life and Holy Aura give their modifiers to creatures in the Emanation, not a zone's steps to foes). Test: `packages/rules/test/zone-caster.test.js`.
## Build notes: #1042, more of the weapon's die on a Critical Hit

- The op `critDie` (schema.js `OPS`), on `damage.dealt`: `{ on: 'damage.dealt', op: 'critDie', value: 1 to 3, when: ['melee', 'attack.weapon'] }`.
  A Critical Hit with a weapon rolls `value` more of the weapon's own damage die (the first die of its damage, say the d8 of a longsword), each once,
  not doubled, and adds them to the damage (the 2014 Half-Orc's Savage Attacks). `when` must hold `attack.weapon` (an Unarmed Strike and a spell's attack
  roll are not a weapon's); `melee` is the author's to add. `modifiers.js` totals it as `out.critDie`; `engine/resolve.js` `resolveAttack` rolls it where the
  Brutal Strike die is rolled. No state field and no record field: a feature's modifier is what already carries it, so the view needs nothing new.
- `crit` and `critOn` are not it: the op `crit` (on `attack.received`) makes a hit against the creature a Critical Hit; `critOn` (a record field) lowers the
  d20 roll that is one. Neither adds a die. The SRD has no feature that is exactly this (5.2 has no Brutal Critical; Savage Attacker rerolls the weapon's
  dice; Brutal Strike adds a die on a hit), so no SRD entry uses it. A monster's trait may not carry it: a creature's own attack is its action's steps, and rolls no weapon die.
- The reader said "never applies" for a `melee` or `ranged` tag on `damage.dealt` even in a character's trait, which can judge it from the sheet's attack; it now says
  only what the spell case says (judged for a character's own attack, not for a spell or a creature's action).

## Build notes: #1042, an innate spell cast at a fixed level

- `freeCast.level` (1 to 9), on a freeCast of named spells (`{ spells, level }`): every spell it names is cast as if from a slot of that level, with no slot spent, so its
  dice, targets and duration scale as the spell's `higher` says (the 2014 Tiefling's Hellish Rebuke "as a 2nd-level spell"). Linted: no lower than the level of each spell it
  names (species and subclass features by `ctx.spell`, a homebrew feat's against the SRD's spells, a pack spell in its own pack's linter), not a cantrip, and not beside `cost`
  (a cost that pays a slot casts at that slot's level). `engine/casting.js` sets the cast's `slot` from it and refuses a spell outside that range at the cast.
- **Not done: a Reaction spell through a free cast.** `casting.js` still refuses a Reaction spell cast by hand (`sp.time === 'reaction'`), and `reactions.js` offers only a slot's
  cast as a standing instruction, so the Tiefling's Hellish Rebuke cannot be taken through its free cast at any level (DEBT T127). `freeCast.level` is built and played on a spell
  with a casting time of its own.

## Build notes: #1042, a zone that goes off only when a creature moves

- `zone.still: true`, on the zone of a spell whose area is an Emanation and that goes off on `enter`. SRD 5.2.1's Spirit Guardians says "whenever the Emanation enters a
  creature's space and whenever a creature enters the Emanation", so a zone without `still` keeps counting a creature the Emanation comes to hold as having entered. With
  `still`, `zones.js` `entered` passes over a creature that stands where it stood before the move: the caster walking up to it does nothing; the creature's own move
  (or a push, a teleport, a fall) is entering. Ending a turn in the area is unchanged. The zone record keeps `still` (the spell cast builds it, as `with` and `foes`),
  withheld from players in `view-fields.js` `ZONE_FIELDS`: that one line is the only file outside the issue's list, and a test (`view-fields.test.js`) fails without it.
- Not for a feature's action zone (its keys are `on`, `once`, `atCast`, `spare`), nor a sphere that is rolled: only the Emanation follows its caster onto a creature.

## Build notes: #1048, four vocabulary additions for a party (part 1: what dealt the damage)

- `when: ['attack.weapon']` and the new tag `attack.nonmagical` are judged at `damage.taken`. `damage()` (`engine/resolve.js`) takes `source: { weapon, magical }` and gives it to the
  `damage.taken` gather; `resolveAttack` says `weapon` (not a spell, not an Unarmed Strike) and `magical` (a spell, or a record with `magic: true`: a magic item, or an imbue with
  `plus` that `armed` read); a damage step of `effects.js` says `weapon` (its attack's `kind`), and `magical` true for a spell's own damage, false for a creature's own weapon attack,
  and nothing for a spell's weapon attack (Booming Blade: the weapon is the caster's, and the engine does not know it there). Damage with no source (the DM's `harm`, a fall, a trap,
  an area) is judged by neither tag: a modifier that asks for one never applies to it, never a guess. A modifier with neither tag resists every source, as before.
- The source is one for the whole instance of damage: a rider of another type that lands with a weapon's hit is resisted by its own type, not by the weapon's.
- For: the older Blade Ward (`types` B/P/S, `when: ['attack.weapon']`), Investiture of Stone (`when: ['attack.nonmagical']`). An Unarmed Strike is not "a weapon" here (`attack.weapon`).
  SRD 5.2.1 has no spell or monster that needs the tags (no "nonmagical attacks" Resistance in its text, nor Elemental Weapon or Flame Arrows); a monster that resists only nonmagical damage would need them.

## Build notes: #1048, part 2: an imbue with extra dice and a count of uses

- `imbue.extra` (dice such as `1d6`, or `{ bySlot: { 3: '1d4', 5: '2d4' } }`) and `imbue.extraType` (a damage type, or `chosen`, filled from the cast's `choice: { of: 'damageType' }` as a damage step's type is):
  each hit with the imbued weapon adds a part of that dice and type (doubled on a Critical Hit, resisted by its own type). `imbue.uses` (1 to 100, with `extra`) and `imbue.per`
  (`hit`, the default, or `attack`) count how many hits, or attacks hit or miss, the extra dice last for; the last one ends the imbue (`useUp`), after its own damage is dealt.
  The count is kept on the part (`imbue.uses`), which a player is sent only for a creature they see (a hidden creature's effect is not sent at all: `twin-worlds.test.js`, "imbue extra dice").
- `imbue.js` `extrasOf` reads them; `engine/resolve.js` `spendExtras` rolls and spends them in `resolveAttack`. An attack at a wall (`hitWall`) does not add them or spend a use.
- Nothing in SRD 5.2.1 uses it (no Elemental Weapon or Flame Arrows in the SRD text): the tests and the reader goldens carry invented spells, and the party's own are entered in the private pack.

## Build notes: #1048, part 3: a Reaction to taking damage of some types (Absorb Elements)

- `reaction: { on: 'damaged', of: [damage types] }` on a spell with `target: { self: true }` and `choice: { of: 'damageType' }`. It is set off by the caster taking damage of one of those types from any
  source (`engine/resolve.js` `absorbAgainst`, at the top of `damage()`, before Resistance is worked out), and is cast by the caster's standing instruction like Shield: `never` by default, `always`, or `ask` (the
  damage waits, the question names the type, the answer's slot pays). The type taken is the cast's choice: `effects.js` `chooseDamageType` puts it where the steps say `chosen` (a modifier's `types`, a damage
  type, an imbue's `extraType`). So the Resistance step (`{ on: 'damage.taken', op: 'resist', types: ['chosen'], ... ends: { on: 'turnStart' } }`) holds for the very damage that set it off, and until the start of the
  caster's next turn. `reactAgainst` (Hellish Rebuke's way, aimed at the creature that did it) skips a spell with `of`.
- Damage of more than one listed type at once is the player's pick, as Superior Hunter's Defense: the DM is told and nothing is cast. Damage from the DM's `raw` Hit Point setting, or that pierces (Overchannel), sets nothing off.
- The extra die on the next melee hit is a `damage.dealt` modifier with `uses: 1`: `dealt()` (engine/rolls.js) now spends a `uses: 1` modifier it applied (before, only rolls that asked for `used` did). `scaleSteps` grows the dice of the first
  `damage.dealt` dice modifier among the steps by `higher.slot.damage`, wherever it stands (it read only the first modifier step).
- No twin: the reaction is aimed at its caster and tells no source (no `by`, no `against`), so a hidden attacker adds nothing to what the players are sent beyond the damage they take.
- Known: the reader says the engine "never applies" a `melee` tag in a spell's `damage.dealt` modifier (it is judged only for a character's attack from its sheet, which is where Absorb Elements' hit is made).

## Build notes: #1048, part 4: ground that is difficult for everyone but its caster

- `terrain: { difficult: 'others', size: 15 }`: the Emanation of `difficult: 'foes'` (Conjure Minor Elementals), made Difficult Terrain for every creature except its caster, allies included
  (Investiture of Ice). The same rules for the lint (a size, nothing else, a lasting spell aimed at its caster), the layout (`casting.js`) and the hidden caster (`terrain.js` `difficultAt`: a party
  creature's walk cost does not tell of a caster the party does not know of, and the DM is told). Nothing else in `terrain` changes.

## Build notes: #1050, Eyebite (a later action that remembers who saved, and a choice made each time)

Eyebite ("One creature of your choice within 60 feet that you can see must succeed on a Wisdom saving throw or be affected by one of the following effects of your choice ... On each of your turns until the spell ends, you can take a Magic action to target another creature but can't target a creature again if it has succeeded on a save against this casting") was `manual`. It is now `assist`. The survey in #1021 said it repeats the cast's own steps, so `again: { time: 'action', aim: 'new' }` was the right form; what it lacked is three small things, each a key of the closed vocabulary.

1. **`again.unsaved: true`.** The spell's lasting effect keeps the ids of the creatures that succeeded on a save against this casting, `fx.saved` (effects.js `keepSaved`, on the save step's success after Legendary Resistance has had its word, and on a `sure` or `careful` success). The later action refuses a creature in that list, and one that still has a live part of the effect on it ("another creature"). A save a later action calls for is remembered too; a new casting is a new effect with a memory of its own. The lint allows the key only on a spell aimed at creatures that has a `save` step, with `aim: 'new'` (not `same`, `open` or `move`, and not with steps of its own). `fx.saved` is a field of the state's effect that `viewEffects` never names, so no player is sent it (it can hold the id of a creature the party no longer knows of). A player names only creatures the party knows of, and `apply()` has refused any other already, so the refusal text names only a creature they know.
2. **A choice made again each time.** The `again` action takes `choice`, checked as a cast's is (`chooseWords` in engine/casting.js), before anything is spent, for a spell whose own steps run again (`aim` new or same); a later action with steps of its own has no choice. The steps are filtered by it (`chooseIn`) as the cast's are.
3. **`choice: { of: 'condition', from }` with `ifChoice`.** `ifChoice` now lists values of a condition choice (the spell's `from`, three here: Unconscious, Frightened, Poisoned), so the three effects are three steps, each for the one chosen. `ends.keeps` is now allowed on `ends: { on: 'damaged' }` (it was for turn boundaries only): Asleep's Unconscious ends when the creature takes damage and the spell, with its later action, goes on, as Heat Metal's does when its part ends.

**What the engine does.** The save (Wisdom, the caster's DC), the chosen condition on a failure (Unconscious that ends on any damage, Frightened, Poisoned), all for the spell's time and ending with it or the loss of Concentration; the later Magic action at another creature with its own choice, spending the action and no slot; the refusal of a creature that saved and of one still held. **What stays with the DM** (the entry's `manual` steps and text): waking a sleeper that another creature takes an action to shake awake (the engine has no action that ends a condition on another creature; Sleep's and Symbol's entries leave it to the DM too); Panicked's Dash "away from you by the safest and shortest route" (no forced movement of that shape is built; Fear's entry leaves it to the DM too): the part carries an `eachTurn` `manual` step, so the DM is handed a reminder at the start of each of that creature's turns; and ending the fear once the creature is 60 feet away where it cannot see the caster.

**Not built.** The client's "again" row does not ask for the choice (DEBT W87 (2)); the cast's range is entered as 60 feet where the SRD says Self (the engine measures the target from the caster); the effect does not know that a Panicked creature has fled, so its Frightened part stays until the spell ends or the DM removes it.

Tests: `packages/rules/test/eyebite.test.js` (the entry, the lint, Asleep, Panicked, Sickened, the memory, the choice's refusals; each fails without its key), `reader.test.js` golden (Dread Gaze), and `packages/server/test/twin-worlds.test.js`, "eyebite memory (twin)": a hidden creature's id in the memory (alive, dead, gone) against none; it fails when `viewEffects` is made to send `saved`. No existing test changed beyond the reader golden's new fixture.

## Amendment: a higher slot grows more (#1060)

Three more things grow with the slot a spell is cast with, each a key of `higher` and each read from the SRD's "Using a Higher-Level Spell Slot" lines. All three are in `schema.js` (`lintHigher`, closed keys and ranges), `effects.js`, `engine/casting.js` and the reader.

1. **`higher.duration: { "<slot level>": "<duration>" }`.** The duration from that slot level up: the engine takes the entry at the highest level that is no higher than the slot cast, and the spell's own `duration` below the first. Hunter's Mark (3: 8 hours, 5: 24 hours), Dominate Beast (5: 10 minutes, 6: 1 hour, 7: 8 hours), Dominate Monster (9: 8 hours). Chosen over a per-level number (`slot.hours` is that, for Magic Circle's "1 hour more for each level") because the SRD gives these as a table of steps. The lint: each key a slot level above the spell's own, to 9; each value a plain duration (a number of rounds, minutes, hours or days) longer than the one before it, the spell's own first; the spell must last; not together with `slot.hours`. `effects.js` `durationAt(def, slot)` answers (and still does `slot.hours`); `casting.js` uses it for the lasting effect, for the "lasts" note and for Extended Spell, which doubles the duration of the slot cast (at most 24 hours). Durations are held to `HOMEBREW_DURATIONS` like any other.
2. **`higher.slot.size: feet`.** Feet added to `target.area.size` for each slot level above the spell's own (Fog Cloud +20, Confusion +5). `effects.js` `areaAt(def, area, slot)` copies the area with its new size; `castSpell` swaps the profile's `area` for it once the slot is known, so the cells laid out, the zone (`fx.zone.area`) and the terrain (`fx.terrain.area`) all grow together and the shared spell profile is never changed. The lint: a multiple of 5, on a spell with one sized area (no `space`, `count` or placed wall), and the area at a 9th-level slot at most 1,000 feet. Range `slot.size` 5 to 40 in `HOMEBREW_RANGES` (the SRD's largest is 20).
3. **`higher.slot.allDamage: true`.** `higher.slot.damage` grows the first damage step only, as it always has. With `allDamage` it is added to every damage step outside an `eachTurn` (the ones inside already grow with the first, below). Flame Strike's "The Fire damage and the Radiant damage increase by 1d6" is the case. Chosen over a growth for each step because it is the smaller change: one flag, no new key on steps, and nothing already entered moves. The SRD spells with `higher.slot.damage` and two or more damage steps are Divine Smite (the Fiend or Undead extra is a second step), Searing Smite and Conjure Elemental (the second is an `eachTurn` step, grown already), Ice Storm (the cold does not grow: the SRD grows the Bludgeoning only), Acid Arrow (the second is the half dealt on a miss) and Flame Strike. Only Flame Strike carries the flag, so the other five are as before (a test pins that). The lint wants `damage`, two or more damage steps, and in each plain dice of the same size as the dice added.

Tier: Flame Strike is `auto` (nothing is left for the DM). Hunter's Mark, Dominate Beast, Dominate Monster, Fog Cloud and Confusion stay `assist`: the DM still has the commands, the Advantage on the hunt, the wind, the 1 and the creatures the party does not know of. Tests: `packages/rules/test/higher-slot-more.test.js`; the reader golden has one fixture of each (`reader.test.js`).

## Build notes: #1062, Haste (Speed doubled, the wave of lethargy, and what is left)

Haste ("the target's Speed is doubled, it gains a +2 bonus to Armor Class, it has Advantage on Dexterity saving throws, and it gains an additional action on each of its turns ... When the spell ends, the target is Incapacitated and has a Speed of 0 until the end of its next turn"). Two of the three things the DM did are now the engine's; the third is not (DEBT T130), so Haste stays `assist`.

1. **`mul` on `speed`.** The op `mul`, only `{ on: 'speed', op: 'mul', value: 2 }` and only as a modifier step. `modifiers.js` keeps the product (`out.mul`) and `speedOf` works a Speed out as its own number plus what is added (or what is set), then multiplied, then bounded: every way of moving is doubled, a Speed of 0 stays 0, and a Speed set to 0 (a condition) stays 0.
2. **`afterEnd: [steps]`.** A step for a spell that lasts: it marks the creature it works on with the steps to run on it when the lasting effect ends. Only `condition` and `modifier` steps inside (one to three), each with `ends: { on: 'turnEnd' }`. The mark is kept on the effect (`fx.after: [{ target, steps }]`), not on a part, because players are sent an effect's parts and nothing of what it will do at its end (nothing new is sent). `durations.js` `endEffect` is the one place every ending goes through (its time running out, Concentration lost, Dispel Magic, the DM ending it, a second Concentration spell), so after the effect is gone it calls `ON.after`, which `engine/casting.js` sets: if the creature is alive, the steps run on it, by the effect's source, as an effect of their own with the spell's name (a `bound` one in a fight: its parts end at the end of the creature's next turn; out of a fight there are no turns, so the endings are dropped and it lasts a round of the clock, 6 seconds). If the effect ran out as the creature's own turn began (a Haste cast on its caster ends at the start of the caster's turn), that turn is its next turn: its parts carry no `born`, so that turn's end ends them, and the turn's budget (made after the endings run) is empty. A creature that is dead gets none; a fight ending takes it off as it does any ending that waits for a turn.
3. **The extra action** was left for #1066 (DEBT T130, below).

Pins moved: the sample pack's Stone Hide gained a `mul` modifier and an `afterEnd` step (`homebrew-subclass.test.js`: both hashes), the reader's golden (`many-blessings`: `reader.test.js`, `reader-golden.txt`) and `reader-kinds.test.js` (no golden monster uses either). Tests: `packages/rules/test/haste.test.js`.

## Build notes: #1066, Haste's extra action (DEBT T130)

Haste's "additional action on each of its turns ... only the Attack (one attack only), Dash, Disengage, Hide, or Utilize action" is the engine's now; Haste is `auto` (nothing is left to the DM).

1. **`extraAction: [kinds]`.** A step for a spell that lasts; kinds from `attack`, `dash`, `disengage`, `hide`, `utilize`, each once (`schema.js` `EXTRA_ACTION_KINDS`). It puts a part `{ target, extra: [kinds] }` on the lasting effect (`effects.js` `extraAction`), so it goes with the effect however the effect ends. The part is sent to players like a modifier part (nothing in it is hidden); `view-fields.js` needs no new row, as `budget.extraUsed` rides in the budget a player is sent for the creature whose turn it is.
2. **Worked out, not added.** `engine/shared.js` `extraLeft(s, e, kind)`: true on the creature's own turn while it has a part naming the kind and `budget.extraUsed` is not set. The budget is made afresh each turn, so an unused extra action is lost; a cast in the creature's own turn that grants one makes it usable at once. `blocked(s, e, time, kind)` and `need` take the kind and let it through when `budget.action` is 0 (only for `time === 'action'`). The kinds that never ask (Magic, Dodge, Search, Help, Ready, a spell, a feature that costs an action) are refused as before.
3. **Paying: `payAction(s, e, kind)`.** Dash, Disengage, Hide and Utilize spend the extra action first (it can be used for nothing else); the Attack action spends the main action first. The extra Attack action gets no Extra Attack pool (`attacks.js`: `b.attacks` is not set when the extra action paid), so it makes one attack only. Utilize is the object interaction after the free one (`characters.js` `interaction`/`pay`/`interactionOf`, `features.js` `use` and its offers) and doffing or donning a Shield. A monster's plain attack action (`takeAction`: no Multiattack, no recharge, no uses) is the Attack action too.
4. **Halt and Confusion.** `resolve.js` sets `budget.extraUsed` wherever it zeroes `budget.action` (Halt, Grovel, Drop, Confusion's 1 and 2-6 rolls and 7-8 with nobody to hit), and on the 7-8 roll with a foe, whose one attack is the Attack action's.
5. **The AI.** `ai.js`: `withActions` (monsters) makes one more plain attack with the extra action once the main action is spent, closing in first, or Dashes when nothing reaches; `withAttacks` (flat attack records) treats the extra Attack and the extra Dash as available. A Dash is paid from the extra action first, so the main action is still there to attack with. The companion brain does not (DEBT T131).
6. **Client.** `actionpanel.js`: the Dash, Disengage, Hide, Utilize (Shield) and attack rows pass their kind to `blocked`, so they are offered when only the extra action is left; the status line shows an "Extra action" pill while one is unused.

Pins moved: the sample pack's Stone Hide gained an `extraAction` step (`homebrew-subclass.test.js`: both hashes), the reader's golden (`reader.test.js`, `reader-golden.txt`) and `reader-kinds.test.js` (no golden monster uses it). `todo.test.js`: Haste was the example of an assist spell that leaves the DM a card; it makes none now, and Charm Person stays the example. Tests: `packages/rules/test/haste-action.test.js`; client: `packages/client/test/actionpanel.test.js`.

## Build notes: a save by creature type (#1072, DEBT T132)

"A Construct has Disadvantage on the save" (Shatter), "A Plant creature automatically fails the save" (Blight), "Constructs automatically succeed on the save" (Flesh to Stone) are the engine's now; those three spells keep `assist` for what is left (loose objects, a plant that is not a creature, Flesh to Stone's later saves).

1. **`types` on a `save` step.** `types: { <creature type>: "advantage" | "disadvantage" | "fail" | "succeed" }` (`schema.js` `SAVE_BY_TYPE`, the linter, `STEP_KEYS` and `HOMEBREW_TYPES` `step.save`). No number in it, so no `HOMEBREW_RANGES` entry.
2. **Read.** `effects.js`, the save step: the target's type is `kit.creatureType(t)` (a pack monster's `type`, else a character is a Humanoid; a form, Wild Shape or Polymorph, does not change it: DEBT T132). Advantage and Disadvantage go in as the step's own (Disadvantage shares the slot Heightened Spell uses; Heightened wins, and both are Disadvantage); `fail` and `succeed` roll nothing: the save event has `roll: 0`, `auto: <type>` and the DC as the total on a success, then Legendary Resistance has its word on a failure (an automatic `fail` or `succeed` skips `savingThrow`, so one-use save modifiers such as Bless are not spent and Evasion does not apply), and a success takes the `half` or `onSuccess` branch as a rolled one does. A target whose type is null (no `tpl` type, not a character) is handed to the DM with a `manual` event and rolls as normal.
3. **Reader.** One line for each type: "A Construct has Disadvantage on the save."
4. **Content.** Shatter (Construct disadvantage), Blight (Plant fail), Flesh to Stone (Construct succeed). The other SRD clauses of the same kind are in magic items and monsters (Mirror of Life Trapping, Sword of Life Stealing, the sprite's Heart Sight, the Talisman of Ultimate Evil's Celestial clause); none was changed, DEBT T132.
5. **Pins moved.** The sample pack's Frost Burst save gained `types` (`homebrew-subclass.test.js`: both hashes). The new test is `save-by-type.test.js`.


## Build notes: #1074, "can't benefit from the Invisible condition" (DEBT T134)

Faerie Fire ("objects and affected creatures ... can't benefit from the Invisible condition"), Starry Wisp (a hit: until the end of the caster's next turn) and Shining Smite (for the duration) take the benefit of Invisible away from one creature while it keeps the condition. The same clause is in Mind Spike, but there it is "against you" (the caster only) and it also stops the target hiding from the caster; that is not built (DEBT T134). The SRD has no other spell or monster with it (`grep -n "benefit from the Invisible" reference/srd52/srd52-flow.txt`: Faerie Fire, Starry Wisp, Shining Smite).

1. **`{ on: 'invisible', op: 'deny' }`.** A modifier step (`schema.js`: `OPS` gained `deny`; `lintModifier` allows it on the hook `invisible` only, as a step of a spell's effect, with no other key; a monster's trait or a character feature cannot have it). The hook `invisible` already had `immune` on the viewer (See Invisibility); `deny` is on the creature that is denied.
2. **Read in one place, `modifiers.js` `denied(s, e)`:** a part of a lasting effect, not ended, on the creature. Not through `modifiers()`, which is where it is asked from. It is read by:
   - `sources` (modifiers.js): the Invisible condition's modifiers are left out, so its attacks have no Advantage, attacks against it have no Disadvantage, and its Initiative has no Advantage. The condition itself stays (`has` is true; a spell that ends when it is lost is unchanged; when the denial ends the condition counts again).
   - `sees` (sight.js): a creature that cannot benefit from Invisible is not unseen for it, and the Hide action's "Invisible against its enemies" (`hiddenFrom`) hides nothing from it. Every rule that asks whether a creature can see another (the attack roll's unseen attacker or target, Opportunity Attacks, targeting, the party's view under the los and light rules) goes through `sees`, so Faerie Fire's "Advantage if the attacker can see it" (tag `target.seen`) now holds for one that was Invisible.
   - `rollInit` (engine/world.js): a creature that took the Hide action rolls no Advantage on Initiative for it.
   - `vision.js` `signature`: the denial is in the key of the party's view, so that it is worked out again when only the denial changed (Starry Wisp sheds no light in the engine).
3. **What a player is sent** is unchanged in kind: `view.js` needed no change. The creature is in the party's view if `canSee` says so, as any seen creature is, and nothing else that gives it away is sent: the part is on a creature a player is sent as 'seen' (visible conditions only) or 'hidden' (nothing), and `deny` is never in a player's view of it. A creature the party does not know of (an unexplored region, or hidden by the DM) stays unknown whether or not it is outlined or denied (`twin-worlds.test.js`, "faerie fire", alive and dead).
4. **Content.** Faerie Fire: the `condition` immunity it had (which also stopped Invisible being put on during the spell) is now `deny`. Shining Smite: `deny` and the 5-foot Bright Light (a `light` step), so only the trigger (a hit first) is the DM's. Starry Wisp: `deny` with `ends: { on: 'turnEnd', of: 'source' }` ("the end of the caster's next turn"); the Dim Light stays the DM's, because a cantrip that does not last has no lasting effect to hang a light on. All three stay `assist` (objects in Faerie Fire's cube; the trigger; the light).
5. **Reader.** `OP_WORDS.deny` and a sentence for the hook `invisible` with `deny`; the golden gained one fixture (`bright-outline`). `reader-kinds.test.js` leaves `deny` out of the monster ops, as `mul`: a monster cannot have it.
6. **Tests.** `deny-invisible.test.js` (the engine, the three spells, Initiative, hiding, the view). Moved: `spell-retier-party.test.js` (Shining Smite no longer hands the DM the light and the Invisible rule).
7. **Left.** DEBT T134.

## Build notes: #1078, Banishment (a creature sent off the map, and back; DEBT T135)

Banishment ("transported to a harmless demiplane for the duration ... When the spell ends, the target reappears in the space it left or in the nearest unoccupied space ... an Aberration, a Celestial, an Elemental, a Fey, or a Fiend doesn't return if the spell lasts for 1 minute") had only its save and Incapacitated; the DM took the creature off the map and put it back.

1. **The step: `{ banish: true, home?: [creature types] }`.** In `STEPS` (`schema.js`), for a spell that lasts (the linter says so otherwise, as for `resize`), a `save`'s `onFail` or any list. `home` lists the types that do not return when the effect ran its whole time (each of `CREATURE_TYPES`, once); without it the creature always returns. `LATER_NOT` has it (a later action does not run it). A creature's action cannot (no lasting effect to hang it on). Run by `effects.js` through `KIT.banishFrom` (`engine/resolve.js`); with no lasting effect to hang on it hands the DM the removal.
2. **Where the creature is kept: where Meld into Stone keeps its caster.** It stays in `state.entities`, with the `melded` mark `{ fx, banish: true, at }` (the effect that holds it, and the space it left), and the effect gets a part `{ target, banish: { home, full? } }` (`durations.js`). `melded` is the engine's mark for "set aside by a lasting effect", and every place that asks who is here already honours it: `living` (shared.js; it fills no space, is not aimed at, caught in an area, found or blocked by), sight and vision (it sees nothing and is seen by no one; a party creature gives the party no sight), zones, `classify` (a foe is `hidden`), legendary windows, reactions, the AI (a banished monster ends its turn). A separate mark would have needed each of those files, and most are not the task's. Two things differ from stone: `control` (shared.js) refuses everything but `endTurn`, `reactions` and `react` to a creature whose mark says `banish` (so `unmeld` and a cast are refused), and a cut of the wall does not expel it (the mark has no `level`).
3. **Initiative: it stays in the order.** The SRD says only that it has Incapacitated while there, so it takes no turn (its turn is ended for it: the AI does it for a monster, the DM or its player does it for a party creature) but keeps its place, as a creature that is Incapacitated does; when it returns it is where it was, rolls no new Initiative and does not "join" the fight. A fight whose foes are all away does not end: they are not beaten (`fighters` counts them), and the rounds still pass.
4. **The end: `ON.banishEnd`** (`durations.js` calls it from `endPart`, `engine/resolve.js` sets it, as `ON.meldEnd`), by whatever ends the effect: Concentration lost or dropped, Dispel Magic, the DM's `endEffect`, the time. It returns the creature through `teleport` (the engine's arrival: the space it left, else the nearest unoccupied one on each ring, `STEP_MAX`; a creature its side does not know of is not moved, the DM is told). A creature that returns where the party does not know of it stays out of the fight's order and the DM is told, as for the stone.
5. **The five types.** `expire` (durations.js) marks each `banish` part `full` when the effect's time ran out (Concentration broken or a dispel does not). A creature whose type (`creatureType`) is in `home` and whose part is `full` is marked `melded.gone` and removed by `settleBonds` after the action, by `vanish` (the engine's removal of a bonded creature: `vanished` event, its effects ended, out of the order, counted as a foe that left the fight; a creature the party could not see leaves a hidden, dead husk as any unseen vanish does). The DM is told, as a `manual` event, that the SRD sends it to a random location on a plane of its type (the DM's choice): that choice is why the spell stays `assist`.
6. **What players are told.** A `note` event with `banish: true` and `who` (not `id`: the record marks every event that names a creature the party cannot know of, and this one is melded by then), `seen` when the party knew of the creature just before, `party` when it was theirs. `view.js` tells a `seen` one as `{ type: 'note', text }` (the name the party knows it by) and nothing otherwise. The save and the condition events of the same creature are not told, as any event of a creature the party cannot see. The creature, its place in the order sent to players, and the effect's part are in no view while it is away. On its return it is told as any creature that appears. The client shows the text as it shows any note; it has no beat of its own for it (not checked in a browser).
7. **Content.** Banishment: `{ condition: incapacitated }` and `{ banish: true, home: [aberration, celestial, elemental, fey, fiend] }` in `onFail`, tier `assist` (the plane is the DM's). The reader says the step (`reader.js`), the sample pack has `hb-sample-far-shelf`, and the golden gained one fixture (`far-sending`).
8. **Not covered here.** A hold on or by a banished creature (a grapple's condition) is left as it was; a ride ends. The removal goes as an unseen one if the party did not know of the creature when it was banished (`melded.known`), whatever it could be seen as at the end. Dispel Evil and Good's Dismissal ("sent back to its home plane": no duration, no return, a save with its own rule for the plane) and Divine Word ("sent to their home plane": instant) are permanent sends, not a stay that ends: the step needs a lasting effect and returns the creature, so they stay as they are. Maze (`spells-8.js`) also takes a creature to a demiplane, with a Study action to leave: not asked for. `docs/DEBT.md` T135.
9. **Tests.** `banishment.test.js` (the engine, the five types, the lint, what players are told) and `packages/server/test/twin-banish.test.js` (away, back, gone for good and a Humanoid back after the minute, for a creature the DM hid and one in an unexplored region). The twin cannot hold for the cast itself: a hostile cast outside a fight starts the fight and needs a party creature in range, and one inside a fight is made by a creature in the order, which the fight reveals; so the hidden world is made by the engine's own step and what follows is played through `apply()`.

## Build notes: #1081, a repeated save counted to a number (Flesh to Stone, Contagion)

Flesh to Stone ("makes another Constitution saving throw at the end of each of its turns. If it successfully saves against this spell three times, the spell ends. If it fails its saves three times, it is turned to stone ... The successes and failures needn't be consecutive; keep track of both") and Contagion (three successes end the spell on the target, three failures and it lasts 7 days) were `assist`: the first save only. Built on the repeat save a condition already has (`ends: { on: 'save', save, at }`, `durations.js` `boundaryRun`), not beside it.

1. **The key: `ends.tally`** on a condition step's ending that is a repeat save at a turn boundary (`at`: `turnStart` or `turnEnd`), a whole number 2 to 5 (`HOMEBREW_RANGES['ends.tally']`), in a spell that lasts. With it `ends.onFails` (one or two `condition` steps with nothing but the condition) and `ends.stays: true` (only with `onFails`) may be given. The linter says all of it (`schema.js`); `onFails` is a step list, so it is in `STEP_LISTS` (depth, the homebrew converter) and has a length ceiling of 2.
2. **Where the counts live: on the part.** The part the condition made (`{ target, cond, ends, dc, born }`) gets `tally: { ok, bad, done? }` at its first save (`durations.js` `tallied`). The save is made as any repeated save is (the part's `dc`, Legendary Resistance, Advantage and Disadvantage, magic), and then counted, not nudged: a success is `ok + 1`, a failure `bad + 1`, in any order.
3. **Three successes** end the part and every other part of the effect on that creature ("the spell ends"); the effect ends when nothing is left of it (`spent`), as it does for the one target, so Flesh to Stone's Concentration goes with it. **Three failures** set `done` (the saves stop, `boundaryRun` skips the part) and run `onFails` on the creature (`ON.tallyFail`, `engine/resolve.js`): the steps run as an action of the spell's caster, against the same lasting effect, so the Petrified condition ends with it. With no `onFails` (Contagion) nothing more happens: the part holds until the spell does.
4. **`stays`** (Flesh to Stone: "If you maintain your Concentration on this spell for the entire possible duration, the target is Petrified until ... Greater Restoration"): the parts `onFails` made are marked `stays`; when the effect's time runs out under Concentration (`expire`) the condition is let go of the effect and stays on the creature, with a note to the table; broken or dropped Concentration, or a dispel, takes it away with the rest (`Cure` with `petrified` is the way out, as it is for any Petrified).
5. **The first save's success** is data, not a key: `onSuccess: [{ modifier: { on: 'speed', op: 'set', value: 0 }, ends: { on: 'turnStart', of: 'source' } }]` ("its Speed is 0 until the start of your next turn"). A Construct's automatic success (#1072) takes the same branch.
6. **What players are sent.** The tally is a field of the part, and a part is sent whole only for a creature of the party (`view.js` `viewEffects`): a player is sent their own creature's `tally` and `ends` (with `onFails`), a seen foe's condition and nothing else, and a creature the party does not know of nothing at all. No event carries the count: the `save` events are the ones every save sends. `view-fields.js` names creature fields, not the parts of an effect, so it is unchanged. The state shape is unchanged (a new optional field on a part), so there is no migration.
7. **Content.** Flesh to Stone now `auto` (the first save, the Construct, the speed, the count, the stone and its staying are all the engine's); Contagion stays `assist` (the chosen-ability Disadvantage and "ending Poisoned needs a Constitution save" stay the DM's: DEBT T136). The reader says the key (`reader.js` `ending`). The sample pack has `hb-sample-grey-creep` (the homebrew smoke's 31 entries and its 20 auto, 10 assist, 1 manual).
8. **Tests.** `tally.test.js` (three successes and three failures, not consecutive, the saves stopping, Concentration lost, the stone staying at the full minute, the Speed on a first success, the lint and the reader, what players are sent) and `packages/server/test/twin-tally.test.js` (a creature the party does not know of, held by a hidden caster's Flesh to Stone: the tally climbs, it turns to stone and the saves stop, and it is let go; asserted to have happened in the hidden world). The twin holds by building the hidden world with the engine's own steps (`KIT.condition`, `turnEnded`), as `twin-banish.test.js` does: a hostile cast would reveal whom it catches.

## Build notes: #1083, a teleport that carries willing creatures (Dimension Door, Teleport)

Dimension Door ("You can also teleport one willing creature. The creature must be within 5 feet of you when you teleport, and it teleports to a space within 5 feet of your destination space. If you, the other creature, or both would arrive in a space occupied by a creature or completely filled by one or more objects, you and any creature traveling with you each take 4d6 Force damage, and the teleportation fails") and Teleport ("you and up to eight willing creatures that you can see within range, or a single object", range 10 feet; the Teleportation Outcome applies to all). The SRD 5.2.1 text of Dimension Door says nothing of a size or of carried gear, so neither spell carries a `size`.

1. **The key: `bring` on a `teleport` step**, `{ count, within, size? }` (`count` 1 to 16, `within` 5 to 25 feet in fives, in `HOMEBREW_RANGES`; `size` a creature size or `"caster"`, the largest that may come). Dimension Door is `{ count: 1, within: 5 }`, Teleport `{ count: 8, within: 10 }`. `within` is both how far from the caster a traveller may stand and how far from the destination it may land. (`with` was not used: a step already has a `with` that names a resource.)
2. **Who comes: the cast's `targets`**, the field a cast names creatures in (it is in `CREATURE_FIELDS`, so a player naming a creature the party does not know of is answered as for an id that is nothing, before anything else). Checked at the cast, before anything is spent (`world.js` `carryPlan`): a list of distinct ids, no more than `count`, none the caster, each alive, within `within` feet with nothing solid between (`creatures`), no larger than `size`, and **willing**. The destination must be named (`hex`). With no one named the spell is what it was.
3. **Willing** (`shared.js` `willing`, and `carryPlan`). The engine cannot ask a creature, so consent is read from who controls it. When a player casts, only a creature that same player controls (`ownerOf`: its own character, a companion of it) may come; another player's character, a creature the DM plays and a foe are refused with "not willing" (the refusal changes nothing). When the DM casts, a creature on the caster's side may come, a foe may not. A creature that cannot act (0 Hit Points, or any Incapacitated condition such as Unconscious or Paralyzed) cannot be willing and is refused. A charmed ally that would refuse is still the DM's to keep back.
4. **Where each lands.** The nearest space around the caster's arrival that fits it (`roomAt`), on the first ring that has one (up to `within`), not one a creature the caster's side knows of stands in, not one another traveller is given. A creature the side does not know of is never counted, so that neither a refusal nor a landing tells a player it is there. A cast with no room for a traveller is refused ("no room beside the destination"), as a known creature on the caster's own destination is.
5. **Arrival.** The caster arrives as it did; each traveller then arrives by the same `teleport` (`resolve.js` `bringAlong`), as one carried by another's effect, so a Magic Circle that bars a creature teleporting itself does not stop it, and the caster's stopping does keep them with it (they go if and only if the caster went). A space a creature the party does not know of turns out to hold: a traveller's space is the engine's pick, so the traveller shares it and the DM alone is told, for Dimension Door too (#1085, #1089: `bringClash` counts only creatures the caster's side knows of, and the engine never picks a space holding one). The SRD collision ("each take 4d6 Force damage, and the teleportation fails") stays for the caster's own chosen space (`teleport`, `blocked`).
6. **Teleport's outcome is shared.** A Mishap's 3d10 Force damage is dealt to the caster and to each traveller, rolled for each, at every Mishap; on On Target the travellers arrive with the caster; on Similar Area or Off Target the DM places the whole group (the note names them). The object, and a Large or smaller one carried, stay the DM's; the manual step says so.
7. **The reader and the linter.** The linter holds the key to its shape; the reader says who comes, how far, and the Teleportation Outcome sharing. `spellProfile(...).teleport.bring` says `{ count, within, size? }` so a client can offer the choice (a client job, DEBT T137). Item and free casts refuse `targets`, so they bring no one; Teleport's "no room" refusal applies even when Similar Area or Off Target would place nobody; "that you can see" is not checked. The sample pack's Shifting Step uses it (`size: "caster"`), which moves the pinned hashes in `homebrew-subclass.test.js`; it adds no entry, so the smoke's counts and tier line do not move.
8. **Tests.** `teleport-bring.test.js` (the lint, the ally landing beside the caster, willing and hostile, reach, the caster and duplicates and too many and the dead, size, no room, the collision of a companion and of the caster, Teleport's eight, a Mishap on each, Similar Area), a `hidden-ids.test.js` cast of Dimension Door, and a twin in `twin-worlds.test.js` (every space beside the destination holds a creature the party does not know of). `dd-companion-landing.test.js` and the twin for a hidden creature on a companion's landing (#1085, see below).

**Amended by #1085 (a companion's landing).** The space a companion lands in is the engine's pick, not the caster's, so the SRD collision would tell the players of a creature the party does not know of. `bringClash` now counts only creatures the caster's side knows of (which `carryPlan` already avoids, so in practice none): a companion whose space holds an unseen creature lands sharing it, as for a step without `blocked`, and only the DM is told (`manual`); the spell does not fail and nobody takes the 4d6. The caster's own destination keeps the collision, as the caster chose it (DEBT T137 (4)).

## Build notes: #1086, a modifier that holds only inside the aura (Pass without Trace, Aura of Life; DEBT T138)

Pass without Trace ("While in the aura, you and each creature you choose have a +10 bonus to Dexterity (Stealth) checks and leave no tracks") and Aura of Life ("While in the aura, you and your allies have Resistance to Necrotic damage, and your Hit Point maximums can't be reduced. If an ally with 0 Hit Points starts its turn in the aura, that ally regains 1 Hit Point"), read in `srd52-flow.txt`. Their auras are Emanations of 30 feet that go with the caster.

1. **`inZone: true` on a modifier step.** Only a modifier step of a spell that lasts, whose area is a single Emanation (no `zone`, no `higher` that grows the area); not on the caster's own copy (`to: "caster"`), which is always in its own aura. `rolls.js` `modifier` keeps the size of the Emanation on the part (`part.inZone: 30`, read from the spell's area; a cast with no such area hands the step to the DM) and drops the key from the modifier. The creature is not told where anyone stands: nothing is stored about who is in.
2. **Judged when the modifier is gathered.** `modifiers.js` `sources` leaves out a part with `inZone` unless its creature is within that many feet of the caster now (`inAuraOf`: the caster itself is in; otherwise `apart` as an attack measures, and not past total cover, as `aurasOn` judges the Paladin's auras). No caster (gone or dead) means nobody is in. So walking out, the caster walking away, and coming back need no bookkeeping, and nothing runs at a move. There is no zone record: the spell has no `on` to put on one, and a zone cannot have `choose`. A hidden caster's aura works as it is, with no `casterSeen` guard: what it gives or takes from a creature is the spell's real, observable effect, as a hidden caster's Fireball damage is, so a twin would differ by design. A merged or banished caster (`melded`) holds nobody.
3. **`atZero: true` on an `eachTurn` step.** The steps run only on a creature with 0 Hit Points as its turn starts (`effects.js` `turnSteps`; a down creature's steps already run first, resolve.js). Aura of Life's heal is `{ eachTurn: [{ heal: "+1", when: ["target.ally", "target.within:30"] }], atZero: true }`: the creature's own side, in the Emanation, as an attack measures, with 0 Hit Points. The part is on the creatures chosen at the cast, and is never sent to players (`turn` is already left out).
4. **Content.** Pass without Trace keeps its tier (assist): the +10 is `inZone`, the tracks are the DM's. Aura of Life keeps assist: the Resistance (`inZone`) and the 1 Hit Point are the engine's; the Hit Point maximums, and an ally that was not chosen at the cast, are the DM's. `target.atZero` was tried as a tag and dropped: a tag is judged at every hook, and a creature at 0 Hit Points cannot make a check, an attack or a save for the reader's tables to play. Aura of Protection and Aura of Courage already have `aura` on a feature. Holy Aura (`spells-8.js`) is left as it was (DEBT T138 (3)).
5. **The reader** says an `inZone` modifier holds only while the creature is in the Emanation, and an `atZero` `eachTurn` runs only on a creature with 0 Hit Points. The sample pack gained Hush Veil (a 15-foot Emanation, +5 to Stealth `inZone`), which moves the pinned hashes in `homebrew-subclass.test.js` (player `f4fe7b0562` to `c81dedd9bc`, DM `154aece097` to `773a47ab74`), the dry-run, `hb-cli.test.js` and the smoke's counts (32 spells, 21 auto, 10 assist, 1 manual).
6. **Players.** A part sent to a player has `inZone: 30` and no more; walking in or out changes no byte of what they are sent about the effect (`aura-in-zone.test.js`). No twin: nothing hidden is added to a view (the size is the spell's, the same on every cast, and where anyone stands is judged in the engine and shows only as a roll's total).
7. **Tests.** `aura-in-zone.test.js`: in, the edge, out, back in, the caster away and back, a creature not chosen, the caster dead, Resistance in and out, the 1 Hit Point (in the aura, out of it, and a creature that is up), an enemy, the view, the lint and the reader.

#### Build notes: area spells reach map objects (#1093)

Part A of the survey's group 2: what an area spell does to the things on the map. Built: **set alight**. Not built: **pushed** (Thunderwave), and part B (damage to objects, Shatter, Disintegrate, Faerie Fire's outlined objects).

1. **The step.** `objects: { ignite: true }` (schema.js `STEPS`), once for the cast, in the same once-only frame as `water` and `overgrow` (effects.js `begin`). It runs `igniteObjects` (resolve.js): the objects the cast's area reaches (world.js `areaObjects`) that have a state named `lit` are put in it with `setObject`, so their light, their links and the sight rules follow as for any object. The linter lets it stand in an instant spell with no zone whose target is one cone, sphere, cube or cylinder, and nowhere else (not in a zone's steps, an action's or a later action's).
2. **The area.** The cast's own cells (the `hexes` of its `cast` event), on any level; the height is the shape's own (a cone and a sphere by distance from where they start, a cube by its 10 or 15 or 20 feet above the base, a cylinder by its height); an object fills the 5 feet above its floor; a wall between the area's start and the object shelters it, as it does a creature.
3. **The guard.** Objects carry no flammable mark: only a `lit` state counts. Each such object's whole plan (itself and what its `links` would change, `objectPlan`) is checked first (`planBlocker`): if an object in it is not found yet (`hidden`), or a state in it blocks movement, the object is left as it is with its whole plan, and nothing is half done (`setObject` never fails mid-cast). The DM alone gets `partial` notes: what was left, and the other objects in the area that are not hidden and have no burning state. A cast that reaches no object adds no event, so no replay moves. An object in a room the party has not explored is lit like any other: the twin shows that nothing the players are sent differs (the event and the map patch are filtered by what they have seen).
4. **Spells.** Burning Hands (auto to assist: its text has the same sentence) and Fireball (assist) carry it; they stay assist because the engine cannot tell which other objects are flammable. Fire Storm (ten cubes the engine does not lay out), Flaming Sphere (touched by the sphere), Delayed Blast Fireball and Meteor Swarm are as they were; Wall of Fire's text has no such sentence. Fire Bolt, which sets alight what it hits, is a cantrip aimed at a creature.
5. **Pushed.** No action moves a map object (a DM's map edit does), so Thunderwave keeps the DM's objects. The step has no `push` key: the linter refuses one rather than accept what the engine would not do.
6. **Tests.** `area-objects.test.js` (the area, heights, walls, the guard, the linter, the entries), the twin in `packages/server/test/twin-worlds.test.js` (an unfound torch in a Fireball's sphere; it fails without the guard), the sample pack's Flame Column (the step in a sample spell), and the reader golden's Kindled Burst.

## Build notes: #1099, a Bonus Action a spell lends (Conjure Woodland Beings)

Conjure Woodland Beings ("you can take the Disengage action as a Bonus Action for the spell's duration") was `assist` only because the DM granted that Bonus Action by hand. Haste's `extraAction` (#1066) is the pattern.

1. **The step.** `bonusAct: [kinds]` (schema.js `STEPS`), kinds from `BONUS_ACTS` (dash, disengage, hide), each once, in a spell that lasts; no `when`. `effects.js` `bonusAct` puts a part `{ target, bonusActs: [kinds] }` on the lasting effect, beside the `extra` part, so it ends with the effect however it ends. With no lasting effect to hang it on the step is handed to the DM, as `extraAction` is. A zone's `caster` list may carry it (`zone.caster` allows `modifier`, `light` and `bonusAct`; its steps are linted as steps of a spell that lasts).
2. **Worked out, not stored.** `engine/shared.js` `bonusActsOf(s, e)`: the creature's own `bonusActs` (Cunning Action) plus every kind a live part (`!ended`) names for it. `actTime` takes the state and uses it, so `dash`, `disengage` and `hide` with `bonus: true` pass and spend the Bonus Action; Nimble Escape is unchanged. `engine.js` re-exports it for the client.
3. **The client.** `actionpanel.js` `bonusRows` offers "Disengage (Bonus)" from `bonusActsOf(S, e)`, so the caster has the row while the spell lasts and not after.
4. **Players.** The part is sent as any part is (`view.js` clones it; nothing in it is hidden), so `view-fields.js` has no row to add.
5. **The AI** reads no `bonusActs` today, so it is left alone (DEBT T142).
6. **Content.** Conjure Woodland Beings gains `zone.caster: [{ bonusAct: ["disengage"] }]` and goes `assist` to `auto`; its text no longer says the DM lets the caster. The sample pack's Haste-like spell gained `{ bonusAct: ["dash", "hide"] }`, which moves the hashes in `homebrew-subclass.test.js`; the reader gained a sentence (`reader-golden.txt` has one new line). Length ceilings: `step.bonusAct` and `caster.bonusAct` are 3.
7. **Tests.** `bonus-act.test.js` (cast, the part, a refusal after the effect ends, Dash and Hide refused, a creature without it, Cunning Action), `actionpanel.test.js` (the row), `spell-retier-4-5.test.js` (the tier).

## Build notes: #1101, a zone that drifts (Cloudkill, Incendiary Cloud)

Both spells were `assist` with no zone: only the first save was the engine's. SRD 5.2.1: a 20-foot-radius Sphere, Heavily Obscured; a creature saves "when the Sphere moves into its space and when it enters the Sphere or ends its turn there ... only once per turn"; Cloudkill "moves 10 feet away from you at the start of each of your turns", Incendiary Cloud "in a direction you choose". Both end in a strong wind.

1. **The key.** `zone.drift: { feet, choose? }` (schema.js: `feet` a multiple of 5, 5 to 25; `drift.feet` 5 to 25 in `HOMEBREW_RANGES`, the SRD's largest being 10). For the zone of a lasting spell whose area is a sphere at a point, that goes off on `enter`; not with `move`, `with`, `ward`, `hold` or `again.move`. Both spells are `zone: { on: ['enter', 'turnEnd'], once: 'turn', atCast: true, drift }` with `terrain: { obscured: 'heavy' }`, the same save as the cast. The zone record keeps `drift` and, while a chosen move is waiting, `due: true`; both are `withheld` in `view-fields.js`.
2. **The mover is the one that was there.** `casting.js` `driftMove` shifts the zone with `zones.js` `shiftZone` and runs `entered` for the creatures newly inside, as `againMove` does: a creature a step moves onto saves as one that enters, once a turn (the zone's own `once`), and a hidden one it moves onto is revealed as in any area. `shiftZone` now carries the spell's terrain with the zone (`fx.terrain` keeps its hexes and origin in step), so the Heavy Obscurement moves with it and a creature that is left behind is no longer obscured. One `zoneMoved` event is sent for the whole move (from, to); each 5-foot step is its own shift, so a creature caught by the first step and left by the second is made to save, and one that stays inside is not made to save again.
3. **When.** `resolve.js` `HOOKS.drift` (set by `casting.js`, as `HOOKS.window` is by `legendary.js`) is called as a creature's turn starts, before the zones it starts its turn in, and as it ends, before the zones it ends its turn in. Only a zone whose `source` is that creature drifts. **Out of a fight there are no turns, so nothing drifts** (DEBT T143, 4). A cloud whose caster lost Concentration is gone with its effect, and its obscurement with it.
4. **Which way.** Each 5-foot step goes to the neighbouring space farthest from the caster (the grid's own distance), and of those the one most in line with the way from the caster to the cloud's centre, so a cloud goes straight and not slantwise (on a grid many neighbours are equally far); the first found on a full tie. A space off the map is never chosen. The issue said "first found on a tie"; the alignment is only a tie-break of that, and without it a cloud east of its caster drifted south-east.
5. **`choose: true` (Incendiary Cloud).** At the start of the caster's turn the drift is marked due, not made. During the turn the caster makes it with `moveZone { actor, effect?, to, drift: true }`: no action or Bonus Action, once per due drift, `to` exactly `feet` from the cloud's centre and no nearer the caster than the centre is now; a refusal (not due, wrong distance, toward the caster, nothing there, a player naming a place the party has not seen) changes nothing. A drift still due when the caster's turn ends is made straight away from the caster, and the DM alone is sent a `partial` `manual` note. The history label for the action says a cloud was moved.
6. **What players are sent.** A zone is sent as its shape wherever the party sees the cells, whoever cast it, so a cloud drifting is told to them as `zoneMoved` (from and to as far as they are sent cells, never who moved it). Which way it goes is what anyone looking sees. A caster the party does not know of gives them nothing else: the AI is not involved, and the due flag and the drift are withheld. `twin-drift.test.js` (the caster is an Invisible creature in the fight's order under the light rule, so the fight puts it in the order and the party still does not know of it): the same Cloudkill in two worlds whose casters differ in kind, id and place (the same side of the cloud), sent the same bytes; it fails when `zoneMoved` names its caster, and a control with the caster on the other side of the cloud shows the worlds do differ when the cloud goes the other way.
7. **Not built** (DEBT T143): the party's view is not rebuilt when a fog moves (`vision.js` is outside the job: one line), strong wind, the caster choosing before it acts, a drift out of a fight, walls in the way, the brains choosing, the client control.

Lead's fixes after review: `moveZone { drift: true }` is refused outside the caster's own turn in a fight, and a drift still due when a fight ends is cleared with it (`endEncounter`). A player is sent `drift` and `due` only for a zone of a party creature the party knows (`view.js` `zoneRecord`; `view-fields.js` marks both `scrubbed`), so the caster's player can choose the way (#1103); of any other caster's zone they are withheld, as they would say whose turn moves it. `shiftZone` carries a spell's terrain with its zone only where the terrain has hexes and does not follow a creature; no SRD spell has both `zone.move` and terrain, so only a homebrew one can meet it.

## Build notes: #1105, walls the caster shapes (Wind Wall, Wall of Thorns, Wall of Fire)

Group 6 of the party assist survey ("free-form area shape"), first part. SRD 5.2.1, read in `srd52-flow.txt`: Wind Wall is "up to 50 feet long, 15 feet high, and 1 foot thick ... any way you choose so long as it makes one continuous path along the ground"; Wall of Thorns is a straight wall of 60 by 10 by 5 feet "or a circle that has a 20-foot diameter and is up to 20 feet high and 5 feet thick"; Wall of Fire is 60 by 20 by 1 feet "or a ringed wall up to 20 feet in diameter, 20 feet high, and 1 foot thick". Fire Storm's ten cubes are not built.

1. **`area.path: true`** on a placed Line (schema.js, reader.js; `placed` is needed, so Wind Wall gained `placed: true`, `width: 5`, `height: 15`, and its aim is now `area`, as every placed Line is: `areas.test.js` says so). The cast may carry `path: [{ q, r }, ...]`. `casting.js` reads it (a list of whole-number pairs, one to `size / 5` of them, not with `hex`, `toward` or `ring`); `world.js` `shapedWall` checks the cells, before anything changes: each next cell at grid distance 1 from the one before (on squares, diagonals too), none twice, each with ground under it on the map (`landing`), the first within the spell's range (`aimArea`'s own range check, applied to the first cell). The wall's cells are the path, one cell thick; its origin is the first cell; its height is the area's from the surface at each cell (`high` looks up the cell a creature stands in, so a wall over a step is judged at each cell's own ground). With no `path` the wall is the straight placed Line it was.
2. **`area.ring: { size, height? }`** on a placed Line (schema.js: `size` a multiple of 10, `height` a multiple of 5; `HOMEBREW_RANGES` `ring.size` [10, 50] and `ring.height` [5, 50], 2.5 times the SRD's 20). The cast may carry `ring: true`; the wall is the cells at distance `size / 10` from the space aimed at (`G.range(aim, n)` less the nearer ones, which is the ring of 12 hexes for 20 feet on hexes and the 16 squares of the border on a square grid), origin the aimed space, height `ring.height ?? area.height`. `casting.js` puts that height on the `sp.area` the zone and the terrain are made from, so the Heavy Obscurement and the zone's height follow the ring, not the straight wall. Refused with `path`, with `toward`, and for a spell whose entry has no `ring`. Thorns and Fire carry `{ size: 20, height: 20 }`; Fire's "one side" damage is as it was (the DM's: the zone is the wall itself).
3. **Everything after the layout is as it was**: the saves, `atCast`, the zone and the terrain read the cells the layout returned. `aimArea` takes the shape as a last argument (`form`), so the monster AI, which calls it with no form, still lays out the straight wall (`ai.js` is untouched; `wall-shapes.test.js`: "aimArea with no form").
4. **Players.** A player may name only cells the party has seen: a path or a ring with any cell in an unrevealed region is refused with the same words as the other aimed spells ("Pick a place the party has seen"), before the ground is judged, so the refusal says nothing about the place. The straight wall is as it was (no check). No new hidden state: nothing is stored beyond the cells of the wall, which a zone sends as it did, so there is no twin. `view-fields.js` is not touched: `ZONE_AREA_FIELDS` is a whitelist and neither key is in it.
5. **Content.** Wind Wall: `path: true`, tier `assist` (the wind's other effects are the DM's), text no longer says the engine cannot lay it out. Wall of Thorns and Wall of Fire: their `ring`; both stay `assist` (Thorns: the 4 feet of movement per foot; Fire: the chosen side's 10 feet), and their text says the caster may make a ring.
6. **The reader** says what a placed Line with a `path` or a `ring` lets the caster do. `history.js` needed no change: the label of a `cast` names the spell and not the aim. `apply-terrain.test.js` is unchanged (it plays `cast` already; the new fields are read only where the spell allows them).
7. **Tests.** `wall-shapes.test.js` (the entries, the linter, the path laid and refused in each way with nothing changed, range, heights, a ring of both spells, who a ring catches, the old straight wall, the unseen rule, squares, `aimArea` with no form). Existing tests changed: `areas.test.js` (Wind Wall is `area`, not `none`) and `reader-kinds.test.js` (no monster action has `path` or `ring`, as with `placed`).

Lead's fixes after review: for a player, a shaped wall's cells (path or ring) are refused alike where the party has not seen ground and where there is no ground at all (a player's map does not tell the two apart), and an unseen first space or ring centre is refused before the range is measured from its ground. Only the first space of a path is held to the spell's range ("rises from the ground at a point you choose within range"), so a Wind Wall may run on past it. Who a path catches is still judged by line of effect from its first space (DEBT T144).

## Build notes: #1109, cubes the caster joins (Fire Storm)

Group 6 of the party assist survey, second part. SRD 5.2.1, read in `srd52-flow.txt`: Fire Storm's area is "up to ten 10-foot Cubes, which you arrange as you like. Each Cube must be contiguous with at least one other Cube"; each creature in the area saves once; "Flammable objects in the area that aren't being worn or carried start burning."

1. **`area.count`** (a cube with a range; `count` on any other shape is a lint error) makes the spell's `aim` `area` (`effects.js` `aimable`). A monster action's `area.count` stays `none` (`actionProfile`, and the reader for a monster), as before. The cast takes `cubes: [{ q, r }, ...]`: 1 to `count` whole-number spaces, none twice, with no `hex`, `toward`, `path` or `ring`. A cast of a counted spell with no `cubes` is refused ("Name the cubes"), and so is `aimArea` with no `cubes`, so nothing, the AI included, lays a guessed single cube.
2. **`aimArea`** lays each aim out as a ranged cube is (an aim at a time: the range check from its ground, and for a player the seen-ground rule with the same words as the shaped walls), then checks every cube touches at least one other (some cell of it at grid distance 0 or 1 of a cell of another; a single cube is fine), all before anything changes. The area is the union of the cells; each creature is caught once, judged by the cube it stands in (its height, and line of effect from that cube's origin). The origin returned is the first cube's.
3. **Objects.** Fire Storm carries `{ objects: { ignite: true } }`, as Burning Hands and Fireball do, and the lint lets an `objects` step sit on a counted cube with a range. Tier stays `assist`: objects carry no flammable mark, so one with no burning state is named to the DM. **Limit:** the step (`resolve.js`, outside this job's files) judges the objects of the whole area from the first cube's origin and height, so on a map with the cubes on different levels an object's height is measured from the first cube (DEBT T145).
3b. **Review of #1110 (notes and tests).** The rule is the SRD's literal one, per cube: each cube touches at least one other, so a chain and two separate joined pairs are accepted, and a lone cube apart from a pair is refused. Overlapping cubes are allowed (harmless: the cells are counted once). For a player, the seen-ground rule is checked at each cube's aim only, not at its body cells (a cube may reach a little past seen ground, as a ranged cube always has). On unseen ground and no ground a player gets the same words, in range or out, for the first or any later cube. **On squares**, two cubes that meet only at a corner are accepted, since touching is grid distance 1 (the SRD's "contiguous" is a shared face); this is pinned in the tests and left in DEBT T145 rather than changed.
4. **The cast event** is as before (`hexes` is the union); no new event field, no new hidden state, so no twin. `history.js` needed no change (the label of a `cast` names the spell); `apply-terrain.test.js` is unchanged.
5. **The reader** says what a ranged cube with a `count` lets the caster do. **The AI** (`ai.js` `castShape`) does not cast a spell whose area has a `count`.
6. **Tests.** `fire-storm.test.js`. Existing tests changed: `areas.test.js` (Fire Storm is `area`, not `none`), `area-objects.test.js` (Fire Storm now has the step; the lint accepts ten cubes with a range, and refuses `count` on other shapes or with a Self range), `reader.test.js` and its golden `reader-golden.txt` (the ten-cubes fixture is laid out now).

Lead's fix after #1110's full test: `count` stays allowed on any area shape (a homebrew pack's pillars; the owner's pack uses it). Only a cube with a range is laid out from `cubes`; on any other shape the spell's aim stays `none` and the DM arranges the shapes, as before #1109.

## Build notes: #1113, Tsunami's wave

Stacked on #1112 (#1101's drift). Group 3 of the party assist survey, second part. SRD 5.2.1, `srd52-flow.txt`, "Tsunami": a wall up to 300 feet long, 300 high and 50 thick; each creature in it saves (Strength) as it appears, 6d10 Bludgeoning, half on a success; at the start of each of the caster's turns after that "the wall, along with any creatures in it, moves 50 feet away from you"; a Huge or smaller creature "inside the wall or whose space the wall enters when it moves" makes a Strength save or takes 5d10 Bludgeoning, "only once per round"; "at the end of the turn, the wall's height is reduced by 50 feet, and the damage the wall deals on later rounds is reduced by 1d10. When the wall reaches 0 feet in height, the spell ends"; a creature in it swims, needs a Strength (Athletics) check against the save DC to move at all, and "a creature that moves out of the wall falls to the ground".

1. **Tsunami is a zone on its placed Line**: `zone: { on: [], once: 'round', atCast: true, effects: [Strength save, onFail 5d10], drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 } }`. The cast's own steps are the 6d10 save (`atCast`, as Wall of Fire's); the zone's own `effects` are the later wave's, with no `half`.
2. **Keys.** `drift.carry` (a placed Line; `drift.feet` is now 5 to 50, and 25 at most for a cloud; `carry` and `choose` are not together; the zone has `on: []`, so walking into a wall that is not moving does nothing, as the SRD has it), `zone.wane { height, dice }` (a multiple of 5, 5 to 100; `dice` 1 to 3; only with `drift.carry`, and the zone's own steps hold a damage step of plain `NdS` dice) and `zone.once: 'round'` (only with `drift.carry`). `HOMEBREW_RANGES`: `drift.feet` [5, 50] (the SRD's largest is now 50), `wane.height` [5, 100], `wane.dice` [1, 3]. `view-fields.js`: `wane` is `withheld` (the zone record has no other new key: the turn it moved on is `movedOn`, already withheld). The reader says all three.
3. **The height is the SRD's 300.** `area.height` in `HOMEBREW_RANGES` is now [5, 300] (it was [5, 100], which is why the entry was 100: A2's note). `space.js` judges a creature against `origin.z + height` and nothing caps it, so nothing else had to move; B1's 2.5-times rule holds (Tsunami is now the SRD's largest, 300). With `wane` 50 the wall lasts six moves, as the SRD's. A homebrew area may now stand 300 feet high too.
4. **The move** (`casting.js` `waveMove`, from `HOOKS.drift` at the start of the caster's turn in a fight; out of a fight there are no turns, so nothing moves: the manual step says the DM moves it). The path is the cloud's: each 5-foot step to the neighbour farthest from the caster (`awayFrom`), from the wall's origin, which is its centre cell. Every cell of the wall shifts by the same step, so its shape is kept (`hexes` translated, not re-laid; a cell with no column on the map is dropped). Per step: the creatures the wall holds are noted; the zone shifts (`shiftZone`); each goes along by the same step, to the space it lands on there (a flier keeps its height; on the ground, the surface nearest its height), or, if another creature that is not going stands there, the nearest free space on the rings round it (out to 6, as a teleport does); a creature that cannot go (the locked arena of its fight, nothing to stand on, no free space) stays where it is and the DM alone is sent a `partial` `manual`. No fall damage: nothing is dropped inside the water. A creature the wall newly holds after a step (its space was entered) takes its go then; a creature it carried takes it at the end of the move. One `zoneMoved` event for the move (`by` as the cloud's; `view.js` drops it for a caster the party does not know of), one `moved` event (`forced`) for each carried creature with its whole path.
5. **The wave** (`zones.js` `waveHit` = `trigger`, why `rolled`): the zone's own steps, at most once a round for each creature: `z.last['<id>/round']` holds the stamp `<fight>:<round>` (`once: 'round'`), so a creature entered at the third step and still inside at the end is hit once, and a creature on its own turn is not hit again. A creature that was inside as the wall moved is hit even if it could not be carried (it was in the wall). The wave goes off on nothing else.
6. **`wane`** (`waveWane`): at the end of the caster's turn on which the wall moved (`z.movedOn` is that turn: no new field, `movedOn` is withheld already), `area.height` drops by `wane.height` and every plain `NdS` damage in the zone's own steps loses `wane.dice` dice (they reach none: 5, 4, 3, 2, 1 on moves one to five, none on the sixth, whose go the engine skips, the zone's steps being emptied). **The later dice are stored in the zone's own steps** (`z.steps`, a copy made at the cast), so the number a player is shown of a hit is the dice rolled; the first cast's 6d10 is the cast's and is not touched. At height 0 or less the effect ends (`endEffect`: Concentration and the zone go together). A turn the wall did not move on (the cast's own) does not wane.
7. **What stays the DM's** (`assist`, `text` and the manual step say so): swimming (the Strength (Athletics) check to move at all), the fall of a creature that moves out of the wall, and a **Gargantuan creature**: the engine has no size condition on a zone, so it leaves a Gargantuan creature alone (no save, no damage; it is carried) and says so to the DM (`manual`, `partial`), the SRD's wave being for Huge or smaller. It is DEBT T146.
8. **Players** (`twin-drift.test.js`, the Tsunami tests): a hidden caster's wall is sent as the cloud is (its cells, `zoneMoved` with no `by`, the carried party creature's `moved`, its save and damage, the shrinking and the end of the effect), the same bytes whichever creature the caster is; a control with the caster on the other side shows the worlds differ when the wall goes the other way; and an Invisible creature inside a party caster's wall, carried and hit, is told to the party in no way (the worlds differ in its kind, id and space). The twin fails when the hidden classification in `view.js` is removed, and when `zoneMoved` names its caster.
9. **Tests.** `tsunami.test.js` (the entry and its reading, the lint, the cast's own save, the move and the carry, a creature in the way, once a round, the wane and the end at six moves, an occupied space, the arena, a Gargantuan creature, a flier, the height). Existing tests changed: `wave-manual-a2.test.js` (Tsunami's text and manual no longer say "only the first wave" or 100 feet; the entry's height is 300) and the zone-drift lint test is unchanged (a cloud may still not drift 35 feet; its message now also says why).
10. **Not built** (DEBT T146): walls and cliffs in the way of the carry, the client (nothing was drawn for a wall that moves: the zone is redrawn as it is for any zone), square grids (the translation is by whole `q`, `r` steps and the grid's own `range`/`dist`; not played on squares here), a wall moved out of a fight.

Review of #1114: the later dice reach 0 (above); a move whose effect ends midway (a creature it entered made the caster lose Concentration) still tells of the creatures already carried and stops; creatures are carried front first and each placed or left creature counts as standing where it is, so two never share a space (`tsunami.test.js`, crowded front). `once: 'round'` is stamped in `zones.js` `trigger` only after every refusal (`foes`, `seen`, `hold`), where the zone is certain to go off.

## Build notes: #1115, caster-turn zones (Earthquake, Storm of Vengeance)

Stacked on the drift (#1101) and Tsunami (#1113), which built the hook this extends: `HOOKS.drift` in `engine/resolve.js`, called at the start and the end of every creature's turn, now also runs the zones of the creature whose turn it is. Group 3 of the party assist survey, the last two (DEBT W70 (1) and (2)). SRD 5.2.1, `srd52-flow.txt`: Earthquake, "when you cast this spell and at the end of each of your turns for the duration, each creature on the ground in the area makes a Dexterity saving throw", Prone and its Concentration broken on a failure; Storm of Vengeance, "at the start of each of your later turns" turn 2 acid 4d6 (each creature and object), turn 3 six bolts (10d6 Lightning, Dexterity, half), turn 4 hail 2d6, turns 5 to 10 cold 1d6, and from turn 5 until the spell ends Difficult Terrain and Heavily Obscured.

1. **Vocabulary.** `zone.on` takes two new words, `casterTurnStart` and `casterTurnEnd`: the zone goes off on every creature in its area at once, at the start or the end of each of its caster's turns in a fight, whoever else's turn it is. They are the whole of `on` (not with `enter`, `step`, `turnStart` or `turnEnd`), on a spell's zone that stays where it was laid out (not an Emanation), and not with `once`, `move`, `hold`, `ward` or `drift`. `zone.phases: [{ from, to?, effects?, terrain?, manual? }]` (only with `on: ['casterTurnStart']` alone and no `zone.effects`): which steps a start of turn runs depends on which turn it is. `from` and `to` are caster turns 2 to 10 (`to` left out is `from` alone), in order and not overlapping; a phase has `effects` (steps for each creature in the area; no `manual` step, which would be said once per creature), `terrain` (`difficult: true` and/or `obscured: 'heavy' | 'light'`) and/or `manual` (text for the DM, said once). At least one. A turn no phase holds does nothing. `HOMEBREW_RANGES`: `phases.from` and `phases.to` [2, 10]; `HOMEBREW_LENGTHS`: `zone.phases` 9; the work estimate (`workOf`) counts the dearest phase's dice for the table's creatures, rolled once. `view-fields.js`: `phases` and the turn count `turn` are `withheld`.
2. **Turn counting.** The cast is turn 1; `zone.turn` starts at 1 and each `casterTurnStart` in a fight adds one before the phase is found, so the first start of the caster's turn after the cast is turn 2. Only a start of the caster's turn in a fight is counted (`HOOKS.drift` returns at once with no encounter): a Storm cast before a fight whose first turn is the caster's gets turn 2 in the very call that starts the fight (the hail and acid come with the first round), and its ten rounds are then turns 2 to 11, turn 11 holding no phase. **Outside a fight there are no caster turns, so nothing goes off and nothing is counted** (as Tsunami's wave and Cloudkill's drift); the manual step and `text` say so, and the DM runs a Storm or an Earthquake's end-of-turn save by hand then.
3. **The run** (`casting.js` `casterTurn`). Every living creature the zone holds (`holds`: the cylinder, the caster too, spared creatures and a creature merged with stone never) gets one `zone` event, and the steps run as one `begin` over all of them with `sharedRolls`: the dice are rolled once for all, as the SRD's "Damage against Multiple Targets" has it for an area. Saves are each creature's own. A creature a failed Earthquake save leaves without Concentration loses its spell as in any `endConcentration` step; the caster's own failure ends the spell (and the terrain and the held Prone with it) and the creatures after it in the list are still run, as at the cast.
4. **Terrain.** A phase's `terrain` becomes `fx.terrain` at the start of that turn (area, cells and origin of the zone), so the movement cost (`difficultAt`) and sight (`obscuredAt`) read it as they read any spell's, it is gone when the effect ends (the ten rounds, a broken Concentration, a Dispel), and a later phase with terrain adds to it. The DM is told once (`manual`, `partial`). It reaches players as other terrain does: through what they see and what a step costs, not as a record (`view.js` sends no terrain field; the zone record's `phases`, `turn` and `on` are withheld).
5. **Earthquake** is `zone: { on: ['casterTurnEnd'], atCast: true, effects: [Dexterity save, onFail Prone and endConcentration] }`; the cast's own steps are unchanged (the opening save, Prone held by the spell, the manual step). The end of the turn it was cast on counts: it is the caster's turn too. The 5-foot cylinder stays the stand-in for "on the ground" (a flier above it is not held).
6. **Storm of Vengeance** is `zone: { on: ['casterTurnStart'], atCast: true, phases }`: turn 2 `4d6` acid, turn 3 nothing but the `manual` hand-off, turn 4 `2d6` Bludgeoning, turns 5 to 10 `1d6` Cold with `terrain: { difficult: true, obscured: 'heavy' }`. Both stay `assist`.
7. **Turn 3's bolts are a `manual` hand-off, named honestly**, not built: the engine has no way for a caster to choose targets at the start of its turn. `zone.drift.choose` is a movement marked `due`, answered with `moveZone { drift: true }`, which checks a distance and moves a zone; a choice of six different creatures or objects is a different action with a different answer (targets, a save each, 10d6), and bending `moveZone` to it would not fit cleanly. The DM is told at the start of that turn (a non-partial `manual` event, which a table is sent when the caster is its own, like the cast's own manual step): each of the six makes the Dexterity save against the caster's DC, 10d6 Lightning, half on a success.
8. **What stays the DM's** (`text` and the manual steps say so): objects under the cloud (turn 2's acid), the bolts, "ranged attacks with weapons are impossible" and the strong wind (the vocabulary has no such terrain), Earthquake's fissures and collapsing structures, a flier (the stand-in), and every turn outside a fight. It is DEBT T147.
9. **Tests.** `caster-turn-zones.test.js`: the entries and their reading, the lint (order, range, `on` alone, no `manual` steps, terrain), each phase at its turn and only then on the creatures in the cloud (the cleric far outside is untouched; once for each creature, one roll for all), the bolts' hand-off said once, the terrain from turn 5 and gone after the ten rounds and after a broken Concentration, no fight / a dead caster / another creature's turn, Earthquake's turn-end save every turn, Concentration broken for a creature that failed and the caster's own end of the spell, a creature at another height, and a rules-level paired world (a DM-hidden creature in the cloud against one in no zone: the party is sent the same events and effects, and its id is in none). The server's `twin()` is the stronger form of the last and was not written here (`packages/server/test` is outside this change's files). Existing test changed: `wave-manual-a2.test.js` (Earthquake's and Storm's text and manual step no longer say "only the opening" and "only the first turn is the engine's").

## Build notes: #1123, the brains use a lent Bonus Action and Haste's extra action (DEBT T142 (1), T131 (1))

1. **Which Bonus Actions.** `ai.js` `bonusFor(s, e, kind)`: Nimble Escape's (Disengage, Hide), and every kind `bonusActsOf` lists (Cunning Action's own, and what a live `bonusAct` part lends), while `budget.bonus` is left and the engine would allow it. A creature with a harmful action of its own that takes a Bonus Action keeps it (`keepsBonus`); a caster's bonus spells are tried first by `casterStep`, so what it does not cast is free.
2. **Disengage** is sent (`{ type: 'disengage', bonus: true }`) before a step that leaves a foe's reach, when the foe it knows of could make an Opportunity Attack on it (`disengaging`; judged from where it stands, for foes it is aware of, never a hidden one). The brain walks away from a foe in two places: a caster's step to Touch a downed friend or to a spell's reach, and `guard` (a free companion that can't attack). In `guard`, with nowhere safe to step, a Disengage it holds opens the way: a Bonus Action first, else Haste's extra action. Nothing else changed in `approach`, which never starts beside a foe.
3. **Dash** as a Bonus Action replaces the Dash action where the brain Dashed (movement spent, a melee creature with nothing in reach), so the action is left for the attack. **Hide** in round one (a Stealth bonus on the stat block) is a Bonus Action when it has one for it, else the action as before; Nimble Escape's is sent exactly as it was.
4. **Haste (T131).** The Find Steed brain (`protect`) makes one more attack with the extra action when its action is spent (a plain attack: no Multiattack, recharge or uses). A free companion already used it through `withActions`/`withAttacks`. A creature with no command (`orders: 'command'`) is refused anything but the Dodge action and a move (`UNLOCKED`), so `guard` for it sends neither a Bonus Action nor an extra action (`companionStep` passes `locked`).
5. **Pins.** `e23-replay`, `companions-brain-replay`, `companions-brain-history`, `starters-built-golden`, `items-between`, `summons-385` and `apply-terrain` did not move: no creature in them holds a lent Bonus Action or Haste. Tests: `ai-lent-actions.test.js`. No existing test was changed. Left: DEBT T150.

## Build notes: #1117, forced walks

Group 13 of the party assist survey: Command's Approach and Flee, and Confusion's roll of 1. Each used to hold the creature's movement and tell the DM to walk it (`manual`). The engine now walks it, at the start of its turn, in a fight.

1. **One walk, the ordinary one.** `resolve.js` sits below `movement.js`, so it is lent the walk: `HOOKS.walk` (set by `movement.js`, as `HOOKS.drift` is by `casting.js`) is `forcedWalk(s, e, how, ev)`. It lays out `moveOptions` from the turn's budget and walks with `walk` (difficult terrain, occupied spaces, Opportunity Attacks, drag, falls, traps, zones, noticing), exactly as `move` does. A party creature's route is laid out on what the party knows (`knownWays`, `walkKnown`), so a walk never bends round a creature the party cannot see and stops short of it as a `move` does (the creature is then found). What players are sent is the `moved` events of the ordinary walk (a hidden creature's are not sent); the DM's `partial` `manual` says what the engine did. An Opportunity Attack a player is asked about pauses the turn change like any other question and the walk goes on when it is answered. It returns null, and the DM walks as before, for a creature that rides or is ridden, is held aloft or has no Speed.
2. **Approach.** The creature walks to the place it can stop at that is nearest the caster (distance in hexes or squares, footprints counted), the cheapest way among equals, then the lowest key; it does not move if it can get no closer. It is not a step-by-step chase: it is the cheapest legal route to the nearest reachable place. **The SRD reading:** "ending its turn if it moves within 5 feet of you". Its turn ends (movement, action and Bonus Action taken) only if the walk takes it to within 5 feet; short of that, or already within 5 feet and so not moving, it keeps its action. It does not Dash.
3. **Flee.** "Spends its turn moving away from you by the fastest available means": the creature Dashes (the Dash action's own effect on the budget, with a `std` event, the action it is spending), then goes to the place it can stop at that is farthest from the caster, the cheapest way among equals, then the lowest key (a global choice among everything its movement reaches, not a greedy step; deterministic). Its best Speed is what `moveOptions` offers from the budget (walking, and a Fly, Swim or Climb Speed where they apply); anything quicker (a teleport) is the DM's, and the `manual` says so. The turn ends: its remaining movement, action and Bonus Action are taken. It does not avoid hazards.
4. **Confusion, 1.** The d10, the draw and then the d4 are rolled in the same order as before. The engine takes the action, walks the creature in the direction as far as its movement allows, and takes what is left of the movement. `grid.compass(way, i)` gives the step: **squares** are the four side neighbours; **hexes** are pointy-top, so east and west are neighbours, and north and south alternate the two hexes that lean that way, so that the walk keeps to its column: north is north-east, north-west, north-east... (`[1,-1]`, `[0,-1]`), south is south-east, south-west... (`[0,1]`, `[-1,1]`). A walk of six steps north is `(+3, -6)` and south `(-3, +6)` on hexes. It goes one step at a time, each as the ordinary walk's step (so the next step is judged from where it now stands), and stops where a step is not one it can take: a creature, a wall, no ground, the arena's edge, a trap, a zone that holds it, an Opportunity Attack that downs it. Told to the DM alone, as before ("walked N steps", or "no distance"); the player of a party creature is told the roll and the heading by the plain note, as before.
5. **Whose walk it is.** The engine's: not the AI's and not a player's, for a monster, a player's character and a companion alike. It is walked as part of starting the turn (`beginTurn`), so the walk's events follow the `turn` event, and a fight that ends in the walk ends the turn change there. Outside a fight there are no turns and nothing changes.
6. **A turn that "ends".** The engine takes the budget (movement, action, Bonus Action, as Halt and Grovel do) and does not end the turn itself: the AI, the DM or the player ends it, with nothing left to do.
7. **Tests.** `forced-walk.test.js` (Approach: already within 5 feet does not move and keeps its action, and the DM is told that; Flee that cannot be walked (Speed 0) spends its turn and the DM is told; Approach: stops within 5 feet and ends the turn on hexes and squares, keeps its action when Speed is short, walks round holes, provokes an Opportunity Attack, waits for a player's answer to one; Flee: Dashes, ends farther, ends the turn, replays alike, works on a player's character; Confusion: each of the four directions on hexes and squares, stopped by a creature and by no ground, replays alike; a party mover's walk on what the party knows, which fails without `lurkers`) and `packages/server/test/twin-forced-walk.test.js` (a creature the party does not know of, commanded to Approach or Flee or confused and rolling 1, in two worlds that differ in its kind, id and place; a party fighter commanded to Approach, and a Confused one that rolls 1 west, walking into an Invisible creature of another kind and id that the party does not know of; and a control where the creature is plainly seen in one world, which differs). Without the `lurkers` guard (`forcedWalk` laying the route out on the truth) the Approach twin fails (the party is sent the creature's presence in one world's route and not the other's); the Confused twin does not, since the creature's cell is simply not one it can stop on and it stops short in either case, so the rules test (`a party creature's forced walk is laid out on what the party knows`) is what pins the compass walk's bump. Existing tests changed: `wave3a-spells.test.js` ("Command, Drop..." now expects the engine to have walked the Approach and Flee creature, where it expected the DM to be told to) and `wave3b2-spells.test.js` ("Confusion: a 1..." now expects "The engine walked it" where it expected "DM moves it"). The entries' `manual` and `text` (Command in `spells-1.js`, Confusion in `spells-4.js`) say who walks; both stay `assist` (Drop, and whether a creature understands the word, are the DM's).

## Build notes: #1119, sent home for good (Dismissal, Divine Word, Break Enchantment; DEBT T135 (1), W91 (2), T149)

Dispel Evil and Good ("You can end the spell early by using either of the following special functions") and Divine Word ("forced back to its plane of origin ... can't return to the current plane for 24 hours") were `assist` with the sends and the early end handed to the DM.

1. **`banish` with `forever: true, home: [types]`** (`schema.js`, `reader.js`, `engine/resolve.js` `banishFrom`, `sendHome`). A send that never returns, in a spell of any duration (the lint's "a spell that lasts" rule is for a `banish` without `forever`). A creature of a `home` type is marked `melded: { banish, gone, known, at }` and `settleBonds` removes it after the action with `vanish`, the one path out of the game Banishment's `melded.gone` uses: ids, a `vanished` event, a creature the party never knew of leaving the husk an unseen vanish leaves, bonds, its own effects, the order, and a fight that loses its last foe ending. The note players are told is Banishment's (`banish: true`, `who`, `seen`, `party`), worded "is sent back to its home plane"; `setAside` is the part both sends share. A creature of another type is not affected; one whose type the engine cannot tell is the DM's (a `manual` event, `partial`). The DM is told (`partial`) that the engine removed it and where the SRD leaves the plane. `rolls.js` `kill` and `condition` skip a creature marked `gone`, so no later step runs on one that has already left. Divine Word's order (lead's ruling, hp-gates): the Hit Point effects apply first and the send is the last step of `onFail`; `sendHome` does nothing for a creature that is dead, so a Fiend with 15 Hit Points dies where it fell and one with 40 is deafened and then sent home. `LATER_NOT` lets a later action have a `banish` that is `forever`.
2. **`again.ends: true` and `again.other: { target, range, effects, higher? }`** (`schema.js` `lintAgain`, `engine/casting.js` `againSpell`, `reader.js`). `ends`: once the later action is done the spell's effect ends (`endEffect`: its Concentration, what it put on anyone). `other`: a second function of the same kind of later action as the first (own aim, own steps), chosen with `other: true` on the `again` action; without `other` in the data the field is refused, nothing spent. Both are for the later action with steps and an aim of its own (#1021). Time, Magic action spending and every refusal are `again`'s. A key the table's own packs may use (`HOMEBREW_TYPES`, `CHILD`, the work budget counts the second function as a cast of its own).
3. **`target.creature.types` on a later action of its own** is built now (it was refused): a creature of another type is an invalid target as a cast's is (SRD, "Invalid Targets"): the action is taken and spent as aimed, the creature appears to have succeeded on a save with no die rolled (`save` with `invalid`), or the spell does nothing to it, and it is left out of the steps. This is why a player is not refused for naming a creature of another type (a refusal would tell the player what kind of creature a figure is). The test of the issue ("a creature of another type cannot be chosen") reads as "it takes no effect"; the action is spent. A creature whose type the engine cannot tell is treated as one, and the DM told.
4. **The cure word `outsiderEnchantments`** (`CURE_WORDS`, `rolls.js` `cure`): ends Charmed and Frightened on the creature whose `source` is a Celestial, Elemental, Fey, Fiend or Undead (`OUTSIDERS`); a condition from another creature, from none (the DM's) or from one that has left the game stays. Possession is not kept by the engine.
5. **Content.** Dispel Evil and Good: `again: { time: action, ends, target: creature, 1, types: [the five], range: touch, effects: save Cha, onFail: banish forever; other: { creature, 1, touch, cure outsiderEnchantments } }`. Dismissal's "within 5 feet" is `touch` (5 feet): no new number in `again.range`'s ceiling. Divine Word: the `banish` step last in `onFail` (after the conditions and the kill), home `celestial, elemental, fey, fiend`. Both stay `assist` (where the creature went; the 24 hours; Divine Word's timed conditions, for which the condition endings count no time; possession; the DM's own conditions). The sample pack is unchanged (a key on an existing step, a cure word and two `again` keys are not new step kinds), so its hashes and the smoke's counts did not move.
6. **Tests.** `packages/rules/test/send-home.test.js`, `packages/server/test/twin-send-home.test.js` (a Fiend the party does not know of, or one the DM hid, sent home by Divine Word against a Humanoid with many Hit Points that is left alone; a control with the creature in sight). Existing tests changed: `again-steps.test.js` (the lint no longer refuses `target.creature.types` in a later action; "no SRD spell uses the form" now names Dispel Evil and Good as the one that does).
7. **Not done.** The client has no control for `other` (Break Enchantment), and `effects.js`'s plain description of the step (`banish`: "for as long as the spell lasts") does not know `forever` (T149).
8. **Review (#1120).** `effects.js` `exec` skips every step on a target marked `melded.gone` (a second send too), so no step works on a creature that has left the game; the lint holds a `forever` banish to the end of its list, or to be followed only by `condition`, `kill` and `manual` steps (the exception is no longer used by Divine Word, whose send is last). A hidden last foe sent home ends the fight as a hidden last foe killed does: the existing rule, not new. Dismissal's "you can see": `creatures()` (world.js) asks for no sight of a spell's creature target for a player, as no other creature-aimed cast does (only `walled`, a wall between), so `again` does not either: DEBT T149.

## Build notes: #1125, a player makes the drift of its own cloud

DEBT T143 (8) said a player at a table was not offered Incendiary Cloud's drift, because the zone reached them as an alias (`z1`) with no `source`. That was not so for the case it names. `view.js` gives an alias only to a zone whose caster the party does not know of (`zoneAliases`); a zone of a party caster is sent under the effect's own id with its `source`, and with `drift` and `due` (#1102), so `driftaim.js` `drifters` finds it and `moveZone { effect, drift: true }` names the effect by the id the engine knows. Checked three ways: a twin through the table server, the client's functions on the rules' own `view()` of a player, and the smoke pass with a wide DM and a phone player (who is offered the row, taps a lit space, and both windows see the cloud move). So no change to the view, to `view-fields.js` or to `moveZone`.

1. **What a player is sent**, unchanged: for a zone of a party creature the party knows, `source` (the caster's id, which the player of that creature has), the zone's real effect id, `drift` and `due`. For a zone of a hidden caster: an alias, no `source`, no `drift`, no `due`. For a monster's: `drift` and `due` are not sent (the `side === 'party'` and `classify !== 'hidden'` test in `zoneRecord`).
2. **The one gap found, in the client.** A party caster's cloud whose centre the party has not seen is sent with `origin: { z }` and no place (a zone's origin goes only where its cell is sent); `drifters` took that for a cloud to aim from, and `driftCells` read `q` and `r` as `undefined`. Both now want an integer `q` and `r`, so such a cloud is not offered (the DM's own view has the place).
3. **Tests.** `twin-drift.test.js`: Pat's wizard has a cloud; Pat sends `moveZone { drift: true }` twice through the table server; a creature the party does not know of is in it alive (a goblin, or an owl in another space), dead, or stands outside it, and every player is sent the same bytes. The guard test: a hidden caster's cloud being due in one world and not the other is sent the same bytes (it fails if `drift`/`due` are sent whoever the caster is), and its control, the party's own caster's cloud due or not, is told apart. `driftaim.test.js`: the offer from a real player view, and the cloud with no place. `scripts/smoke/drift.mjs`: the table case.

## Build notes: #1131, a burst around the target (Ice Knife)

Ice Knife's "Hit or miss, the shard then explodes. The target and each creature within 5 feet of it" had no way to be said as data: an area step is aimed at a point, and a `save` step runs for the creatures a cast names. One key on an existing step says it, so there is no new step kind.

1. **The key: `around: <feet>` on a `save` step.** `{ "save": "dex", "around": 5, "onFail": [{ "damage": "2d6", "type": "cold" }] }`. The step runs for the spell's one target as before, but instead of saving for that creature alone, the engine takes the target and every other creature whose space is within `around` feet of any part of the target's (`space.js` `apart`, so size, height and the table's vertical rule count, as for any "within 5 feet"), and each makes the save. Damage under it is rolled once and shared (as in any area), and its steps run on each creature that failed or succeeded as a `save` step's would. Creatures are taken from everyone in the game that is not dead, merged or a thing: the caster, allies and unseen creatures are caught like any other ("each creature"). A target killed by the attack before the burst is not a creature to save; the others still are.
2. **Hit or miss.** The step is an ordinary top-level step after the `attack` step, not under `onHit`, so it runs whatever the attack did (the effect list does not stop on a miss).
3. **Cover** is judged from the target's space (the burst starts there), not from the caster; the target's own save has no cover. The save is magical (a spell's) as any other.
4. **Higher slots.** `higher.slot.damage` grows the first damage step; in a spell with an `around` step it grows the damage of that step instead, because the SRD grows the burst ("The Cold damage increases by 1d6"). `scaleSteps`, the linter's preview and the reader all pick the same step.
5. **What it does not do.** It is not an area to aim: no cells are laid out, nothing is sent to players but the saves and damage (the cast event names the target only), walls do not stop the burst (only cover from the target's space changes the save), and it does not make a zone. It is for a spell aimed at one creature; chaining or leaping to other creatures (Chromatic Orb) is not this. A target with no place on the map (no `pos`) cannot be measured from: the engine hands the burst to the DM with a `manual` event ("the burst around X: the DM applies it") and does not guess. A creature that is dead, merged with stone or a thing is never caught, and a creature with no place is skipped.
   The dice: the burst's roll, and each save, come from the game's one seeded stream in the order the creatures are caught (the target first, then the others in the order they entered the game). A hidden creature's save draws from that same stream, as in every area spell (hidden-information.md, section 7), so the twin test (`twin-worlds.test.js`, "ice knife burst") ends with it as the last roll.
6. **The linter.** `around` is on a `save` step at the top level of a spell's `effects` (not under a branch, not in a zone, a monster, an item or a feature); a whole number of feet, a multiple of 5, 5 to 30 (`step.around` in `HOMEBREW_RANGES`); the spell is aimed at one creature (`target.creature` with `count` 1 or left out, no `higher.slot.targets`); there is one such step; and it has `onFail` (a save with only `onSuccess` is not a burst of harm).
7. **Tier.** Ice Knife is `auto`: the attack, the burst, its saves and its damage are all the engine's. Tests: `packages/rules/test/burst-around.test.js`.

## Build notes: #1132, a shield that answers a hit (Fire Shield)

Fire Shield's "whenever a creature within 5 feet of you hits you with a melee attack roll, the shield erupts: the attacker takes 2d8 Fire damage from a warm shield or 2d8 Cold damage from a chill shield" had no way to be said as data: no reaction is spent, no save or attack roll is made, and the damage type is the opposite of the type the caster chose to resist. Nothing new is needed on the lasting effect: the part is a modifier, as every other lasting change to a creature is, and it ends with the effect (10 minutes, `endEffect`).

1. **The op: `retort` on the hook `attack.received`.** `{ "on": "attack.received", "op": "retort", "value": "2d8", "types": ["chosen"], "opposite": true, "when": ["within5", "melee"] }`. `value` is dice (an optional modifier on the dice is allowed, no sign). `types` is exactly one damage type, or `chosen` (the cast's `choice: { of: "damageType" }`, filled in by the cast as for a Resistance). `opposite: true` turns the type round: Cold is answered with Fire and Fire with Cold, and nothing else has an opposite (the lint holds a cast's `choice.from` to those two when `types` is `chosen`, and a named `types` to one of them). `when` must hold `melee`, as the SRD says "a melee attack roll"; `within5` is how the SRD says "within 5 feet" (a reach weapon from 10 feet does not set it off). The other keys a modifier may have (`against`, `uses`, `once` and the rest) are refused: it is this and nothing else.
2. **Where it runs.** `resolve.js` `rollToHit`, the one place every attack roll (a weapon's, a spell's, an Opportunity Attack's, a Reaction's) is settled, once the hit is final (after Shield and the like have been weighed) and its `attack` event is told. `modifiers(s, target, 'attack.received', { attacker, target, ranged, hit: true })` gathers the `retort` entries (`out.retort`); for each, the dice are rolled from the game's stream and the attacker takes them through `damage()` (so its Resistance, Immunity and Temporary Hit Points apply, and a Concentration check is asked of it), from no attack and no save: no Reaction is spent, there is no critical hit, and nothing is asked of anyone. The damage is magical (a spell's). A hit the attacker made that the shield turned into a miss, and a miss, set nothing off.
3. **Who.** An attacker that is a creature and is up (not dead or melded; an object on the map has no Hit Points). The caster hit by a creature the party cannot see: the attacker takes the damage as it would from any source, and the note ("... erupts", `id` the caster) names the attacker as its `actor`, so a player's view keeps it only where it keeps that creature's own events (as for the `largest` note of #495). `twin-worlds.test.js` ("fire shield") holds a Hiding attacker that hits with Stealth Attack (`keepHidden`, so the hit does not unhide it) to the same bytes whether it survives the shield or is killed by it, and fails if the note carries no `actor`. A creature in a region the party has not revealed cannot be the attacker: it is outside the fight. What the twin shows and the issues do not cover: when the shield kills a Hiding attacker that concentrates on a spell, the party is sent that spell ending on a creature of theirs (`condEnd`, `effectEnd`), which tells them something unseen died; that is how a concentrator's death is told for any cause, not the shield's, and the case is marked `todo` with #1133.
4. **The attacker dying of it (a ruling, DEBT T152).** The SRD does not say whether a hit that triggers the shield still lands if the shield kills the attacker. The engine rules that the shield and the blow are one moment: the hit has landed, the attack's own damage to the caster is rolled and applied as before, since the shield and the blow are one moment. Nothing is run on the dead attacker after that: `damage()` refuses a dead target, and the attack's steps that act on its attacker are skipped when it is dead (`resolveAttack` and the effect stack already guard `t.dead`; the attacker's own riders, such as a smite, were spent before the roll).
5. **The light stays with the DM** (a `manual` step, as before). The `light` step is the caster's own light and could be added, but the spell's two radii are Bright 10 and Dim 10 more, which it cannot say; it is left as it was.
6. **The reader and the linter.** `schema.js` (`OPS`, `lintModifier`, `lintChoice` for the Cold and Fire choice) and `content/reader.js` say it in words. Tier: stays `assist`, the light being the DM's.
7. **Tests.** `packages/rules/test/retort.test.js` (a hit from 5 feet for each choice, a miss, a ranged attack, a hit from 10 feet, the end after 10 minutes and by `endEffect`, the attacker killed by it, Resistance and Immunity, the linter, the reader).

## Build notes: #1148, damage shared with the caster (Warding Bond)

Warding Bond's "each time it takes damage, you take the same amount of damage" had no way to be said as data, and nor had "The spell ends if you drop to 0 Hit Points or if you and the target become separated by more than 60 feet. It also ends if the spell is cast again on either of the connected creatures." The +1 to AC and saves and the Resistance were already modifiers. One op says the sharing; the endings are checked where the engine can check them cleanly.

1. **The op: `mirror` on the hook `damage.taken`.** `{ "on": "damage.taken", "op": "mirror", "within": 60 }`, a modifier step of a spell and nothing else: no `value`, `types`, `when` or other key. `within` is feet, 5 to 120 (`modifier.within` in `HOMEBREW_RANGES`). The modifier sits on the warded creature as any lasting modifier does, and goes with the effect. `modifiers.js` gathers it as `out.mirror: [{ by, within, name, fx }]`, `by` being the effect's source, the caster (`sources` now says it).
2. **Where it runs.** `resolve.js` `damage()`, which every damage to a creature goes through (a weapon, a spell, a fall, a zone, a retort). Once the creature's damage is fully settled (its Resistance, Immunity, Temporary Hit Points, its death or Concentration check), each damage part that landed (`n` after Resistance and Vulnerability, whatever the Temporary Hit Points soaked: the creature "takes" it) is dealt to the caster as a part of the same type, in one instance, through `damage()` again. The caster's own Resistance, Immunity, Vulnerability and Temporary Hit Points apply, and its Concentration is tested: the SRD gives the share no exemption. The share is magical, from no attack and no save, with no `by`, so it spends no Reaction, sets off no rider and ends no ward. A part of 0 (Immunity, an absorbed amount) shares nothing. The DM setting Hit Points (`raw`) shares nothing.
3. **A caster killed by the share.** The share is the last thing done: nothing runs on the caster after it but the usual death or down events, and the bond ends because the caster is at 0 Hit Points. A caster already at 0 or dead is not dealt a share, and the bond is ended before the damage is worked out.
4. **Loops.** A share does not set off the shares of the creature it is dealt to beyond a chain that has not been through that creature: `damage()` carries the creatures a chain has already hit (`chain`), and a bond whose caster is on it shares nothing. So a caster that is itself warded by another bond passes the share on once, and two creatures that ward each other (cast again on either ends the earlier, point 6, so only by a hand-built state) cannot ping-pong. A caster cannot ward itself: the SRD says "another creature"; a cast on the caster ends the effect and is handed to the DM.
5. **Distance and the 0 Hit Points ending.** The spell ends when the caster is at 0 Hit Points or dead, or the two are more than `within` feet apart (`space.js` `apart`, so size and height count). Checked (a) at the start of any damage to the warded creature, before its Resistance is worked out, and the share is dealt only to a caster in range; (b) after every action (`settleBonds`, `resolve.js`), which catches a move, a push, a teleport, a fall and a level change by whoever made them. What it does not catch: a creature that is out of range for the middle of an action and back by its end (a Misty Step out and in) is not parted; one that is out of range between actions keeps the Resistance until something checks (an action, or damage). A creature with no place on the map (a scene with no map) cannot be measured: the damage is handed to the DM with a `manual` event and the bond is not ended. `world.js` is not touched: nothing needs to run at each step.
6. **Recast.** `effects.js`, as the `mirror` step runs: any other effect of the same spell with a `mirror` part whose caster or warded creature is the target of this cast is ended ("the spell is cast again on either of the connected creatures"), whoever cast it. A caster that wards a second creature keeps the first bond (the text ends it only on a cast at either of its two creatures).
7. **Hidden creatures.** A share is a `damage` event on the caster and a note says whose; the note carries `actor` (the warded creature) and `id` (the caster) so a player's view keeps it only where it keeps those creatures' own events, as for the shield's note of #1132. A caster the party does not know of, hurt by the share of a warded party creature, tells the party nothing beyond the damage the party's creature took. `twin-worlds.test.js` ("warding bond") holds a hidden caster that takes the share and one that is immune to it to the same bytes, and fails if the note does not carry the caster as its `id`. A caster the share kills, or one too far away, ends the bond on the party's creature in one world only: the party is told its spell ended ("it ended", no name, no reason), as for any spell of its creature.
8. **Tier.** Stays `assist`: a willing target and the pair of rings (50 GP each, worn for the duration) are the DM's, said in a `manual` step. Warding Bond's +1, Resistance, the sharing and every ending are the engine's.  The Resistance and the bonuses hold "while the target is within 60 feet": the effect ends at a distance, so they are in force beyond it only between a separation and the next check of point 5.
9. **Rulings and gaps** are DEBT T153: Temporary Hit Points do not reduce the share (the warded creature took it), the checks of point 5, a creature with no place, and the DM's `setHp`.
10. **Tests.** `packages/rules/test/warding-bond.test.js` (the entry and the linter, Resistance then the share, no share to or from the caster itself or from `setHp`, the caster's Resistance, Immunity and Vulnerability, Temporary Hit Points on both sides, the end by `endEffect` and by time, the 0 Hit Points ending, the share that takes the caster to 0, the 60-foot ending by a move and at damage, recast, a self-cast, a chain and a ring, no place on the map), `reader.test.js` (a golden reading) and the twin "warding bond" in `twin-worlds.test.js` (a hidden caster takes the share or is immune to it).

## Build notes: #1149, a creature runs from the caster on its Reaction (Dissonant Whispers)

Dissonant Whispers' "On a failed save, it takes 3d6 Psychic damage and must immediately use its Reaction, if available, to move as far away from you as it can, using the safest route" was `assist`: the damage was the engine's and the run was the DM's. The engine already walks a creature away from another (`HOOKS.walk`, #1117); the run is that walk, taken now and out of turn.

1. **The vocabulary: two values on the `move` step, one new key.** `{ "move": "speed", "dir": "away", "reaction": true }`. `move: "speed"` is "up to its Speed" instead of a number of feet; `reaction: true` says the target spends its Reaction on it. Both come together and only with `dir: "away"` (no `largest`): the linter refuses one without the other. Nothing else in `STEPS` or the hooks changes. The step sits after the damage in `onFail`, so the creature that the damage drops or kills runs nowhere. The reader says what it does in words.
2. **What it does.** In a fight, to a target that is in the order, up (not dead, not at 0 Hit Points) and that `canReact` (Reaction not spent, not Incapacitated; a Confused creature has none): its Reaction is marked spent, a `reaction` event is sent (the Reaction taken, with the spell's name and no caster), and the engine walks it by `forcedWalk` (movement.js, `how.react`) from a budget of its own, as `legendaryMove` does, `{ move: its best Speed, out: true }`, which is kept by nothing and spent from nothing of any turn. The walk goes to the place it can stop at that is farthest from the caster, the cheapest way among equals, then the lowest key, by walking, flying or swimming, whichever Speed is best (the same global choice as Command's Flee, #1117 point 3), and says so to the DM in a `manual` and to the creature's player in a `note`. It is walked on what the party knows, as `move` is, so it never goes round a creature the party cannot see.
3. **No Dash.** The creature moves "up to its Speed". Dash is an action, and a Reaction gives none (Command's Flee Dashes because it spends the creature's turn). The walk does not Dash.
4. **Opportunity Attacks: the walk provokes them.** SRD, "Opportunity Attacks": a creature does not provoke when it "is moved without using your movement, action, Bonus Action, or Reaction". This creature moves *using its Reaction* (the spell says it "must use its Reaction ... to move"), so the exemption does not apply, and nothing else in the text takes the run out of the rule: it provokes, as Command's Flee does. A foe whose Reaction is spent makes none, and the creature's own Reaction is spent already, so it cannot make one. The ordinary walk does the rest (a player's answer to an Opportunity Attack pauses the cast and the walk goes on when it is answered).
5. **Reaction not available.** Spent, Incapacitated, or Confused: nothing moves, the Reaction is not touched, and a `manual` (the DM alone) and, for a party creature, a `note` say that it could not use a Reaction. A creature that is down is not told of: its damage was.
6. **Handed to the DM** (`manual`, the creature does not move, its Reaction is spent where it had one): a creature that rides or is ridden, one held aloft, one with no Speed (0 walking, no Fly and no Swim in water; Grappled and Restrained have 0), and one the walk finds no place farther from the caster for. A caster that is gone or has no place: the DM too.
7. **Out of a fight.** There are no Reactions to count (nothing resets one, and `cast` does not enforce one). A harmful cast at a creature starts a fight before its steps run, so this is rare (a DM-run cast with no fight). The step does nothing in that case but tell the DM, who moves the creature as far as it can go in 6 seconds. It does not spend the flag.
8. **Who is told what.** The `moved` events are the ordinary walk's: a creature the party cannot see is not told of, and the route is laid out on what the party knows. The `reaction` event carries the target and the spell and names no caster; the `note` to a party creature's player names neither the caster nor the way it went; the DM's `manual` (the caster is its `actor`, so a player is never sent it) says what the engine did. **The direction of the run shows where the caster is, by the rules**: the creature goes as far from the caster as it can, as Command's Flee does and a push does (Thunderwave), and the party sees its creature move. The engine does not hide that and cannot; what it keeps from the party is who the caster is, its Hit Points and whether it lived. `twin-worlds.test.js` ("dissonant whispers") has an Invisible caster the party does not know of cast it on a party creature, the caster in the same place but another name, kind, id and Hit Points in each world and dead afterwards in one, and holds the party to the same bytes (it fails if the note names the caster).
9. **"The safest route", and what the walk does not do.** The SRD says nothing of what makes a route safe. The walk keeps to ground the creature may stand on (it goes round holes and traps it knows of, creatures it may not pass, no ground; difficult terrain costs what it costs), takes the cheapest way among equals, and ends at the place farthest from the caster. It does **not** weigh Opportunity Attacks, zones (Spike Growth, Moonbeam), foes' reach or ranged foes against distance: it takes the farthest place, not the least harmful one, and nobody (the creature's player included) is asked which way. DEBT T154.
10. **Tier.** `auto`: the save, the damage and the run are the engine's; what it cannot walk it hands to the DM in a `manual` at the time (points 6, 7).
11. **Tests.** `packages/rules/test/dissonant-whispers.test.js` (the entry and the linter; a failed save on hexes and squares: damage, then the Reaction, then a walk of its Speed with no Dash; a passed save; a spent Reaction; Incapacitated; Speed 0; killed by the damage; an Opportunity Attack; a party creature's note; out of a fight; replay) and the twin "dissonant whispers" in `twin-worlds.test.js`.
12. **No existing test changed.**

## Build notes: #1152, a creature that cannot cast (Befuddlement)

Befuddlement (SRD 5.2.1, level 8, Instantaneous): on a failed Intelligence save the target takes 10d12 Psychic damage "and can't cast spells or take the Magic action. At the end of every 30 days, the target repeats the save, ending the effect on a success. The effect can also be ended by the Greater Restoration, Heal, or Wish spell." The save and the damage were the engine's; the rest was the DM's. What was missing: a lasting effect that an Instantaneous spell leaves, that bars casting, that repeats a save by the world's clock, and that other spells can end.

1. **What exists.** A cast is refused for Rage's `noSpells` (an effect of the creature's own, engine/casting.js), a Verbal component in Silence, a whole form, untrained armour. An instant spell may leave a *bound* effect (`boundEffect`, engine/rolls.js): it lives as long as its parts. The world clock (`s.clock`, minutes) moves in `rests.js`, `travel.js` and `features.js`, each of which calls `durations.js tick`. No Magic-action flag is needed for a spell: every spell cast as an action goes through `cast`, which is refused whole.
2. **The step `noCast`.** `{ noCast: { save: "int", every: 30 } }`, a step of a spell's `onFail` (or any list): the creature it works on can't cast spells (so it can't take the Magic action to cast one). `save` is the ability of the repeated save, `every` the days between saves (a whole number of days, 1 to 365). The save's DC is the cast's. The step makes an effect of its own for each creature it bars (a bound one, duration `special`, as Command's and a counted save's are), with a part `{ target, noCast: { save, dc, days, next } }`, where `next` is the clock minute of the next save (the cast's time plus `days`). An Instantaneous spell has no effect of its own, so the step makes it; nothing is made on a passed save, whose branch does not run. The effect's `source` is the barred creature itself and it carries `noSpells: true`, exactly as Rage's effect does: the four places that read the mark (`cast`, rolls.js `slotsFor`, resolve.js `hitWays`, ai.js `casterStep`) ask `fx.source === creature.id && fx.noSpells`, so a barred creature is neither offered a spell by its standing instructions or its smite choices nor sent to cast one by the brain, without any of those files changing. The caster is not kept (nothing reads it, and the party is never told who it was). Two casts of one spell on one creature make one bar.
3. **The bar.** `durations.js` `castBar(s, e)` is the lasting effect that bars `e`, if any. `cast` refuses with the effect's name before anything is spent or changed, beside Rage's refusal. A refused cast changes nothing.
4. **The repeated save.** `tick` (every move of the clock) finds each live `noCast` part whose `next` has come, rolls the save for the creature (as a turn's repeated save is rolled: a spell's, so magical, with the creature's own modifiers), puts a `save` event, and on a success ends the part (and the effect, nothing else left of it); on a failure `next` moves on by `days`. If the clock jumped over several periods the saves are rolled one after another until one succeeds or the clock is reached. A dead creature is not rolled for. The hook is `ON.noCast`, set in `engine/casting.js` (the roll is the engine's, durations.js does not roll).
5. **Ending it by a spell.** `cure` takes one more word, `noCast`: it ends every `noCast` part on the creature, whatever cast it. Greater Restoration has that step with no `ifChoice` (whatever it was cast to end, the SRD says it ends Befuddlement) and Heal has it in its list. Wish stays `manual` and its entry is not changed (the Befuddlement entry says a Wish that ends it is the DM's to apply) (the DM picks what a Wish does; the DM's `endEffect` ends the bar).
6. **What stays the DM's.** (a) A Magic action that is not a cast: using a magic item (`use`, engine/features.js), a master's `command` or `dismiss` (engine/companions.js) and a creature's own Magic-action features are not stopped: they do not read the mark. The DM judges them. DEBT T156. (b) A Wish that ends it is the DM's.
7. **Who is told what.** The refusal goes to the actor, as every refusal. The effect and its part are sent for a creature the party owns (view.js sends the part of an `open` creature; nothing for a hidden one); the repeated save's event names the creature, so a player is sent it only for one the party can see, as a turn's repeated save already is. No new field is read by a player of someone else's creature. No twin: nothing hidden is made visible by it.
8. **Tier.** `assist`, as it was. The engine bars casting, repeats the save and ends the bar; the Magic actions that are not casts (point 6a) and a Wish are the DM's, which a `manual` step in the entry says. The step is `{ manual }` after the `noCast` in `onFail`.
9. **Tests.** `packages/rules/test/befuddlement.test.js`.

## Build notes: T156(1), the Magic action that is not a cast (Befuddlement)

Befuddlement: the target "can't cast spells or take the Magic action". #1152 barred the cast (`castBar`); this bars the Magic actions that are not casts.

1. **One check.** `engine/shared.js` `magicBar(s, e, what?)`: refuses with "X can't take the Magic action: <effect name>" when `castBar(s, e)` finds a bar, before anything is spent. It reads `castBar` only: Rage's `noSpells` bars a cast but not the Magic action, so a raging creature may still take one. A refused action changes nothing.
2. **Where it is read.** (a) `engine/companions.js` `magicAction` (the one place that charges the master's Magic action there): a `command` with `bond.cost: 'magic'` (the Mage Hand), `dismiss` and `recall`; the DM's release of a familiar from a master who can't act (`release`) is not a Magic action and is not barred. (b) `engine/features.js` `feature`: a feature action whose `time` is `action` and that is not a part of the Attack action (`inAttack`: a breath weapon) is the Magic action (Channel Divinity, Divine Spark, Turn Undead, Wild Shape's Moonlight Step and the like; the vocabulary has no flag of its own), checked before its form, its cost or its steps; also the form path (`shapeShift`). (c) `engine/features.js` `planItem` (`use` with an item): a use whose time is `action`, and, since reading or casting a spell from an item is a cast, any use of a spell (a scroll, a wand's spell) whatever its time, with "can't cast spells" for a spell that takes another time.
3. **Not covered here; settled later.** A spell's later Magic action (`again` in `engine/casting.js`: Moonbeam's move, Call Lightning and the rest) did not read the bar; #1172 bars it. `moveZone` needs no bar: its moves are a Bonus Action (Flaming Sphere), movement (a pack) or a drift, none a Magic action. A cast itself (`cast`, casting.js) and the brain's cast read the bar already.
4. **Tier.** `befuddlement` stays `assist`: the `manual` step is kept for Wish, and its text no longer says the Magic actions are the DM's.
5. **Tests.** `packages/rules/test/befuddlement-magic.test.js`.
6. **A spell's later action (#1172).** `engine/casting.js` `againSpell` calls `magicBar` before anything is spent when the later action's time is `action` (`again.other`'s own time counts): Moonbeam's move, Call Lightning, Sunbeam, Vampiric Touch, Eyebite and Dispel Evil and Good, each a Magic action in the SRD; Heat Metal's Bonus Action is not barred. `packages/rules/test/befuddle-again.test.js`.

## Build notes: #1157, damage ends the whole spell (Animal Friendship)

Animal Friendship (SRD 5.2.1): "If you or one of your allies deals damage to the target, the spell ends." Cast with a higher slot on several Beasts, damage to any one of them ends the spell on all of them. The engine ended only the damaged Beast's charm (`ends: { on: 'damaged', by: 'source' }` ends one part) and the DM ended the rest (DEBT W39).

1. **The word.** `ends.whole: true`, on a condition or modifier step whose ending is `on: 'damaged'`. When that part ends by damage, `durations.js` `damaged` ends the whole lasting effect with `endEffect` (every part on every target, the usual `effectEnd` event and `afterEnd` steps), not only that part. It changes nothing else: who may end it is still `by` (with `by: 'source'`, only the caster or a creature on the caster's side; damage from no creature, or from another side, ends nothing, and the part stays). Without `whole`, every existing ending behaves as before (Charm Person, Charm Monster, Turn Undead and the rest).
2. **Lint and reader.** `schema.js` `lintSteps` says `ends.whole` is true and goes only with `on: "damaged"`. The reader says "When it ends, the whole spell ends, on every creature it holds."
3. **Entry.** `animal-friendship` says `ends: { on: 'damaged', by: 'source', whole: true }`. Nothing is left for the DM (the Beast limit is the target filter), so the tier is `auto` and the text no longer names the DM.
4. **No twin.** Nothing hidden is added: the effect already ends for every target through `endEffect`, whose event is sent as any ending is.
5. **Tests.** `packages/rules/test/animal-friendship-whole.test.js`.

## Build notes: #1158, an ability score that is drained (the Shadow's Draining Swipe, Greater Restoration)

SRD 5.2.1, Shadow: Draining Swipe, "Hit: 5 (1d6 + 2) Necrotic damage, and the target's Strength score decreases by 1d4. The target dies if this reduces that score to 0. If a Humanoid is slain by this attack, a Shadow rises from the corpse 1d4 hours later." Greater Restoration ends one of: a level of Exhaustion, Charmed or Petrified, a curse, "any reduction to one of the target's ability scores", "any reduction to the target's Hit Point maximum". Until now the engine kept the second to last only as a lasting modifier and the last as the pool `maxLost`, and handed both to the DM.

1. **The step.** `{ abilityDrop: { ability: "str", dice: "1d4" } }` (a plain dice expression of one kind, `NdM`), in any list; the Swipe has it after the damage step in `onHit`. It rolls the dice (the game's seed) and lowers the target's score by that much, and by no more than it has. A dead target is passed over. When the score reaches 0 the creature dies (`died` event, Concentration lost: as a `kill` step does, no Death Saving Throws: the SRD says "dies"); nothing else (Death Ward does not read it: the SRD's ward is for an effect that kills without damage, and this one comes with damage and a hit that already dealt it, so it is not asked). Event `abilDrop { id, ability, amount, score }`.
2. **Storage.** The live score, `abil[x]`, is lowered in place, so what reads the score live sees it: saving throws and ability checks (a character's, from its score), spell attack and save DC, Concentration, carrying and the like. What was worked out from the score when the creature was made does NOT follow it: a character's weapon attack bonus and damage and its AC (`derive.js` bakes them into the record; `resolve.js` uses `atk.bonus`), and a monster's `saveBonus`, skills and attack bonuses. DEBT T157. A rebuild lowers `abil` after `derive`, so rebuilt attacks use the unlowered score as well. The reduction is also kept: `abilLost: { str: 3 }`, the total taken from each ability, present only for the ones lowered. Why a second field: a sheet rebuild makes `abil` again from the sheet, and Greater Restoration needs the amount to give back. No state version bump: the field is optional and a game that has none is unchanged; nothing is derived from it. In a form (Wild Shape, Polymorph) the form's own score is the stat block's and is not lowered: the creature's own score, which it leaves the form with (`form.kept.abil`), is. A Long Rest does not give it back: the SRD gives it back only by a spell or an effect that says so.
3. **The rebuild.** `sheets.js` `carryPlay`: a creature remade from a sheet (`remake`, a level) takes the sheet's scores and has `abilLost` taken off them again, leaving at least 1 (a score of 0 is a death, which is kept as any `dead` is); `abilLost` is carried with what it actually took. A hand-typed record (`editCharacter`, no sheet) is the DM's word on the scores: the form sends back the shown, already lowered, numbers, so they stand and `abilLost` is carried as it was, not taken off again.
4. **Greater Restoration, ability score.** `cure` takes the word `abilityScore`: it gives back the reduction to one ability and clears its entry. The choice of the spell is one value (`ability-score`), so the cast does not say which. The engine ends it when the creature has a reduction to only one ability, and gives back at most that reduction (and no score past 30, if a hand-typed record raised it since) (the engine keeps the total of each ability as one reduction). With reductions to several abilities the engine ends none and hands the choice to the DM in a `manual` event that names them (a cast `choice` offers one value of one list, and `engine/casting.js` is not in this job's files). With none, it passes over.
5. **Greater Restoration, Hit Point maximum.** The engine pools drains in `maxLost`, and a pool cannot be split into the effects that made it. So the drains are counted too: `maxLostHits`, how many drains the pool is made of (each `maxHp` step that took something adds one; a Long Rest clears it with the pool; the rebuild keeps it with the pool). `cure` takes the word `maxLost`: when the pool is of exactly one drain the engine gives it back whole (`maxHp` event, as a Long Rest does; Hit Points are not raised); when it is of several, it ends none and the `manual` event names the creature and the pool for the DM to split; with no pool it passes over. A maximum lowered by something that is not a `maxHp` drain (a lasting modifier) is not in the pool and is the DM's, as before; the entry's `manual` step says so.
6. **Who is told what.** `abilLost` and `maxLostHits` are creature fields sent for a creature the party owns, as `maxLost` is (`view-fields.js`); a creature the party cannot see is sent nothing, so a hidden Shadow's drain reaches only the player of the creature it hit, as damage does. The `abilDrop` event names its creature, as `maxHp` does, and is not one of the types view.js sends a player (it is not in `AS_IS`): a player is told by the creature's fields, `abil` and `abilLost`. Twin: a Shadow the party does not know of drains a party member, hidden alive, dead and gone.
7. **Tier.** Shadow: stays at its tier, the Draining Swipe's ability drop is now the engine's; the rising of a slain Humanoid as a Shadow 1d4 hours later stays a `manual` step. Greater Restoration: `assist`, as it was; the pick among several reductions, a split of several drains and a curse the engine does not keep are the DM's.
8. **Tests.** `packages/rules/test/ability-drop.test.js`.

## Build notes: escape from a spell's hold (#1169)

SRD 5.2.1: Entangle, Web, Black Tentacles and Ensnaring Strike each restrain a creature and say it "can take an action to make a Strength (Athletics) check against your spell save DC" (Entangle: "ending the condition on itself on a success"; Web: "it is no longer Restrained"; Ensnaring Strike: "On a success, the spell ends"). Until now the engine ran the save and left that check to the DM. The `escape` action already did it for a grapple (`g.holds`, escape DC); this reuses it.

1. **The key.** A `condition` step on `restrained` may carry `escape: { skill: "athletics", ends: "condition" | "spell" }`. Closed vocabulary: the skill is only `athletics`, `ends` is one of the two, nothing else is allowed in the object, and the DC is not written in it: it is always the caster's spell save DC as cast. A number in `escape` is still a grapple's escape DC (a Grappled step in a creature's action); `lintHold` tells them apart by the type. The key is for a spell that lasts (the part needs a lasting effect), not for a creature's action.
2. **Storage.** `effects.js` makes the condition as before (`kit.condition`) and then sets `escape: { skill, ends }` on the part that call made on the lasting effect (the part is `{ target, cond, escape, ...ending }`) and the cast's spell save DC on the effect itself, `fx.escapeDc`. Why the effect: `view.js` sends a party creature's parts whole but builds an effect's other fields by name, so a monster caster's DC is not sent to a player (a grapple's escape DC is withheld the same way, `view.js` `holdsShown`); the client row then shows no DC for a player, and the DM and solo play, which read the full state, show it. The `check` event's `dc` is withheld by `view.js` already, for an `escape` that is not the party's. Nothing is kept when no part was made (immune, already Restrained, no lasting effect) or no DC is known (a cast with no DC): the condition is then the DM's, as before. `durations.js` `breakFree(s, ev, fx, p)` ends it: `ends: "condition"` ends only that creature's part (the condition goes, a `condEnd` event; the spell, its terrain and its other creatures stay), `ends: "spell"` ends the whole effect (`effectEnd`). No state version bump: the field is optional on a part and a game with none is unchanged. A party creature's own parts are sent whole (`view.js` clones them), so the client reads the key; a part on a creature the party only sees is sent as a condition and nothing more, as before.
3. **The action.** `{ type: 'escape', actor, effect? }`. With `effect` (a lasting effect's id) it is the spell's; with `from` it is the grapple's; with neither it is the one thing the creature can escape, a spell when it has a Restrained part with `escape` and no grapple, a grapple when it has no such part (the old path and its refusals, byte for byte). Held by a grapple and a spell, or by two spells, it must say which. Refused before anything changes: out of turn and with no action left in a fight (the same budget rule as the grapple's), down or unable, a skill other than `athletics`, an `effect` that does not hold it, `effect` and `from` together. It rolls `abilityCheck` for Strength (Athletics) against the effect's `escapeDc`, with Advantage and Disadvantage from the creature's modifiers as any check (the `escape` tag of Powerful Build is the grapple's and is not set), spends the action in a fight and nothing out of one, and pushes the usual `check` event with `escape` (the caster's id, `someone` when none), `effect` (the spell's name), `dc` and `success`.
4. **The brain.** `ai.js` `escaping` weighs the spell's holds with the grapple's, under the same conditions (nothing it can hit from where it stands, no one of its own held, an action left): the lowest DC wins, and a spell's is sent as `{ type: 'escape', actor, effect }`.
5. **The client.** `grapple.js` `holdRows` offers an Athletics row for each spell that holds the creature, labelled with the spell's name; `effect` is sent only when more than one thing holds it (a view may carry a zone's alias in place of an effect id).
6. **Content and tiers.** Entangle: `auto` (nothing is left to the DM: the save, the terrain and the check are the engine's). Web: stays `assist` (its collapse, a creature that leaves the webs, burning). Black Tentacles: stays `assist` (the entry has no Difficult Terrain). Ensnaring Strike: built as a spell cast right after a weapon hit (`hit: { with: "weapon" }`, concentration, the save, Restrained with `ends: "spell"`, 1d6 piercing at the start of each of its turns, `higher.slot.damage`); `assist`, because a Large or larger target's Advantage on the save has no tag (`target.largeOrLarger` is planned in `on-hit.md`, O2), the success ending the spell is the DM's (`endSpell` is for an `eachTurn` only) and a creature within reach helping with the check is the DM's: the engine's escape is the target's own. Freezing Sphere's frozen water is not built (an instant spell has no lasting effect to hang a part on; the DM keeps it). The Black Tentacles `escape` and the other three `checked` flags stand: every field compared with the SRD text.
7. **Tests.** `packages/rules/test/spell-escape.test.js`, `packages/client/test/grapple.test.js`.

## Build notes: movement cost in a spell's area (#1179)

SRD 5.2.1: Wall of Thorns, "For every 1 foot a creature moves through the wall, it must spend 4 feet of movement"; Gust of Wind, "Any creature in the Line must spend 2 feet of movement for every 1 foot it moves when moving closer to you". Difficult Terrain: "Every foot of movement in Difficult Terrain costs 1 extra foot, even if multiple things in a space count as Difficult Terrain."

1. **The key.** A lasting spell with a single Line area may carry `terrain: { cost: 2 | 4, toward?: true }` (beside `obscured`, say). `cost` is the feet of movement a foot moved in the area costs; `toward: true` limits it to a step that ends nearer the caster than it began. Closed in `schema.js` (`lintTerrain`, the `terrain` key list, `HOMEBREW_RANGES` `terrain.cost` 2 to 4, `HOMEBREW_TYPES`); the reader words it.
2. **What was settled: the dearest holds.** A cost is a per-foot price, not an extra, so it is not added to Difficult Terrain or overgrown ground and not multiplied by them: a step pays the dearest of the costs that apply (ground, Difficult Terrain 2, overgrown 4, a spell's area 4 or 2). Wall of Thorns over forest is 4, not 6; over overgrown grass 4, not 8; Gust of Wind over Difficult Terrain is 2. Freedom of Movement does not remove it (it frees a creature of Difficult Terrain only); dragging a creature still adds its toll on top.
3. **Where it is read.** The cast (`engine/casting.js`) copies `cost` and `toward` from the entry into `fx.terrain` beside the area it lays out (`hexes`, `origin`, the wall's height), and `costAt` reads them there: a homebrew spell is in `SPELLS` only inside `using`, so a preview or the brain outside it would otherwise see no cost. `terrain.js` `costAt(s, from, pos, mover, seen, costOf)` answers for one step; `engine/world.js` `moveOptions` takes the dearest of it and the tile's cost for walking and climbing steps, for each swimming step and for each flying step. `moveOptions` is the one path finder every `move`, the reach preview (the client reads the same reach) and the monster brain (`ai.js` calls it) use, so they agree: nothing else changed.
4. **Which steps.** The cost is by the cell a step enters, as every other terrain's is (the destination column is in the area, at the height the wall stands; a big creature by any cell of its space). Wall of Thorns costs anyone moving through it, a flyer too, below its 10 (or the ring's 20) feet. Gust of Wind: any creature in the Line, flying or swimming too, but not its caster. "Closer" is the grid's distance, from the caster's space where it stands now: `G.dist(to, caster) < G.dist(from, caster)`, height not counted; a step sideways (the same distance) or away costs what it would.
5. **Hidden casters.** A cost the party could feel from a caster it does not know of would tell it something is there (a refusal of a walk the bare ground allows, a shorter reach) and, for Gust of Wind, which way the caster lies. So, as for the aura of Conjure Minor Elementals, a party creature is charged nothing by the area of a caster that is hidden or not known (`shellSeen`); the monsters and every creature of the caster's side still pay, and the zone's saves are as before. The cast does not yet tell the DM so (that note is made in `engine/casting.js`, outside this issue's files): the DM charges it by hand (DEBT T160). The area is still drawn to the party where it sees its cells (`view.js` `zoneRecord`). Twin: `packages/server/test/twin-worlds.test.js`, "gust of wind", and without the guard it fails.
6. **Content and tiers.** Wall of Thorns: `terrain: { obscured: "heavy", cost: 4 }`, its `text` says the engine charges it (and that the DM does for a hidden caster's wall); it stays `assist` for that. Gust of Wind: `terrain: { cost: 2, toward: true }`; the flames and gas and the caster's Bonus Action to turn the Line are still the DM's, so it stays `assist`.
7. **Not built.** Gust's Line stays where it was cast (the engine lays it out once): the caster walking on, or turning it, does not move it (only "toward" follows the caster). A ladder or rope through the wall is not charged. A step that crosses the wall without entering its cells is not (a wall of one cell thickness is entered). The client's reach preview needs nothing new: it is drawn from the engine's reach.
8. **Tests.** `packages/rules/test/area-move-cost.test.js`.

#### Build notes: timed end of an instant spell's condition (#1177, survey group 4)

Tests in `packages/rules/test/timed-condition.test.js` and the twin "sunburst" in `packages/server/test/twin-worlds.test.js`. SRD 5.2.1: Divine Word (21-30 Hit Points: Blinded, Deafened and Stunned for 1 hour; 31-40: Blinded and Deafened for 10 minutes; 41-50: Deafened for 1 minute) and Sunburst (Blinded for 1 minute, a Constitution save at the end of each of its turns ends it sooner).

1. **The step.** A `condition` step in a spell with duration `instant` may say `ends: { after: "<timed duration>" }` (rounds, minutes, hours or days; not instant, special or until dispelled), alone or with `on: "save"` (whichever comes first). It goes with no other `on` (a turn boundary and a clock are two things, and nothing needs both). `schema.js` lints all of it; `after` on any other step, or in a spell that lasts, is refused: a spell that lasts already times its conditions out with its own length, so there is no second clock to say.
2. **The design: the `kid` effect again, not a new mechanism.** `rolls.js` `condition`, given such a step, puts the condition through a lasting effect of that length for that creature alone (`timedKid`, on the generalised `kidFx` that Symbol's `kid` already uses): named after the spell, its caster as source, `kid: true`, started `here` (a fight's rounds when one is in play, else the world's clock). Two conditions of one length on one creature share it (Divine Word's 21-30 band: one effect with three parts); a different length is another effect. So the clock and the DM's `endEffect` end it as they end any lasting effect (Dispel Magic does not: item 7), and a save that ends the last part ends the effect (`spent`). The part keeps the save but not the `after` (`ending()` strips it): the effect's length is the clock. No change to `durations.js`.
3. **Which bands mix.** Only the 21-30 band gives more than one condition for one length (all three, 1 hour); the 31-40 band is one length too (10 minutes); the 41-50 band gives only Deafened (1 minute). No creature is in two bands, so each creature gets one effect. Divine Word's entry now has a Deafened step for each band (before, one step covered 21-50).
4. **Players are not told what they do not know.** The effect's `effectStart` and `effectEnd` carry `kid`, which `view.js` already filters (nothing is sent for a creature the party does not know of). The twin gives a Sunburst blinding a creature in an unexplored region, alive and dead, and fails without the flag. No change to `view.js`.
5. **Content.** Sunburst: `ends.after: "1 minute"` added next to its repeated save; its text no longer hands the 1 minute to the DM. Divine Word: the three conditions are timed; the `manual` step keeps only what is still the DM's (where a sent-home creature went and the 24 hours), so the entry stays `assist`. Both re-read against the SRD text; `checked` stays true.
6. **Ids.** The effect's id is `fk:<creature>:<spell>:<length>` (a `#n` suffix if one of that name is still there), not the next of the shared counter (`startEffect` takes a given `id`): a number taken by an effect on a creature the party does not know of would show in every id issued after it (the twin spawns a monster after the cast). `kidFx` does this for Symbol's `kid` too.
7. **Dispel Magic (the lead's ruling).** These are instantaneous spells: there is no ongoing spell for Dispel Magic to end, so `dispel` skips such an effect (`fx.timed`). A cure (Lesser Restoration) still ends the condition; so do the clock, the DM's `endEffect` and a passed save.
8. **Not done.** A modifier step with `after`, and an instant spell's condition with any other kind of ending, are not built (no entry needs them).
