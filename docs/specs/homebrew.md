# Spec: homebrew, and a builder an AI can drive

Status: draft by an agent, to be reviewed by the design owner. Issue #237, part B
(the owner's request of 13 November), amended by #278 to agree with the owner's
homebrew answers of 14 November (#237): **strictly the DM adds homebrew**,
homebrew monsters are never sent to players, and AI help stays outside the game
for now. Amended again to the owner's answers of 15 November (#347, issue
#193, the comment "Beej (lead 4), 15 November, 09:45 ET"): a homebrew piece a
travelling character names is **denied by default, but the DM is shown what it
does in plain words and may allow it** (this reopens "homebrew is never taken
from a file"; Decisions 3 and 4 are rewritten); the limits are confirmed, a
take-down contact and a way to delete a table's packs are wanted, there is **no
device library**, and a joining player sees that the table uses homebrew
before approval. **Amended 20 November 2026 (#592)** to the owner's answer on #349, proposal 1: homebrew is
of **two kinds**, the character's own pieces (its spells, items and equipment, feats, subclass and species, and a
companion) which a character file may carry, and everything table-wide (rules, monsters that are not a companion,
objects, shops, anything not tied to one character) which only a table pack may carry; the 12-entry, 24 KB cap is
replaced by a size guard that protects the server; each carried piece is checked, read to the DM and allowed or
declined one by one (Decision 4 is rewritten; Decision 5, the tables of what to add and the tasks, review points 14
to 17, the risks and the questions follow it). Every detail the owner did not state is marked as the lead's
proposal. Nothing here is built. No code is written by this spec.

The owner asked: given the engine as it is, what can be added to support
homebrew rules, and how would they be constructed? Is there a builder for the
language of a spell? He would love it to be something an AI can use, so that a
user need not learn the vocabulary (a stretch goal).

This spec says what a homebrew pack is and where it lives, what the closed
vocabulary can and cannot express today (with evidence), the limits that keep a
table safe, how homebrew shows in the compatibility report of
`portable-characters.md`, the builder, the AI route, and what is cheap now and
what is a stretch. It ends with the jobs in build order, the review points and
the questions for the owner. Style follows `table-ui.md`.

## Rules that bind this design

- **Content is data, and the vocabulary is closed.** A homebrew entry is data
  that `lintPack` (`content/schema.js`) accepts. A new effect step, hook, op or
  tag is an engine change with a spec amendment, never a pack (`CLAUDE.md`).
  Homebrew therefore cannot do what the vocabulary cannot; what it cannot say
  becomes a `manual` step with text for the DM, and the tier says so.
- **The repo stays SRD-only.** Homebrew packs belong to a table (or to the
  device of the person who runs it as DM), never to the repo, and never to
  `content/srd52/`.
- **Strictly the DM adds homebrew** (amended 20 November, #592). Players cannot
  upload homebrew to a table. A character file may carry **the character's own
  pieces** (its spells, items and equipment, feats, subclass, species and a
  companion), held outside the table, **denied by default**, read back to the DM
  in plain words, and entering the table only if the DM allows each one
  (Decision 4; the owner, 15 and 20 November). **Anything table-wide** (rules,
  monsters that are not a companion, objects, shops, anything not tied to one
  character) comes only in a table pack the DM adds. The DM still decides what
  the table plays.
- **Never trust a client.** A pack is linted on the server by the same linter
  as the SRD pack, with stricter limits, before it can touch a table. A client
  that lints for its user's convenience proves nothing to the server.
- **The server is authoritative; everything goes through `apply()`.** Adding
  or removing a pack is a message the DM sends; what the pack does in play runs
  in the engine like any content.
- **The engine never pretends.** A homebrew spell the engine cannot fully run
  is `assist` or `manual`, and the table is told in words, as for SRD entries.
- **Players are sent only what their characters can see.** Homebrew monsters
  are never sent to players: their stat blocks stay with the DM, as SRD
  monsters' do (Decision 5).
- **The rules package is pure.** The schema export, the linter, the reader and
  the dry run are plain functions with no I/O, no clock and no `Math.random`;
  the dry run uses a seed.
- **No dependencies, no bundler.** JSON Schema is produced by our own function;
  no validator library is added.
- **No model is called from inside the game.** AI help is outside the app: the
  app hands out instructions to copy into any AI the user already has, takes the
  result pasted back, lints it and shows the reading (Decision 8).
- **No text copied from any rulebook.** The builder, the reader's sentences and
  the examples are written for this project. The project says "5E compatible".
- **Phones are first-class.** The builder is a form that works at 390 x 844.

## Where we are

What exists today, with the file and function so a builder can check.

| Feature | Exists today | Does not exist |
|---|---|---|
| **The vocabulary** | `content/schema.js` exports closed lists: `STEPS` (20; `summon` was added after this was written), `BRANCHES`, `HOOKS`, `OPS`, `TAGS`, `CONDITIONS` (15), `DAMAGE_TYPES` (13), `SCHOOLS`, `CAST_TIMES`, `AREA_SHAPES`, `SIZES`, `SKILLS`, `GRANTS`, `REACTION_TRIGGERS`, `OBJECT_KINDS`, `TIERS`. | A single declarative description of each entry kind. The shape of a spell, monster or item lives in the code of `lintSpell`, `lintMonster`, `lintItem` and so on, which are not exported (only `lintPack`, `lintRecord`, `lintMultiattack`, `coverage` are). |
| **The linter** | `lintPack({ pack, spells, monsters, pregens, conditions, objects, classes, weapons, armour, feats, items, multiclass, advancement })` returns plain-sentence problems like `spells/fire-bolt: damage "x" is not dice like 2d6+3`. It refuses functions anywhere in an entry (`findFunction`) and cross-checks ids (a class's spells must be in the pack). | Limits on size, count or depth. `lintSteps` and `walkSteps` recurse through `onHit`/`onFail`/... without a depth limit, so a deeply nested entry is a stack-overflow risk. Most kinds accept **unknown extra fields** (only `lintItem` and `lintFeatDef` check their key list); the monster action copy `runtimeAction` in `content/index.js` `structuredClone`s everything but `text` into every creature. A pack from a stranger needs a strict mode. |
| **How packs load** | `content/index.js` imports each file of `srd52/` statically, builds `PACKS` (one pack), and builds the lookups `CONTENT`, `SPELLS` (`spellProfile`), `MONSTERS` (`legacyMonster`), `MONSTER_ACTIONS` and `PREGENS` **once, at import**, as plain objects. About 130 places read `CONTENT`, 53 read `SPELLS`, 23 `MONSTERS` (`rules`, `client` and `server`). | A table-specific content set. A second pack cannot be added without editing the file; there is nothing that loads data at run time. |
| **How a spell runs** | `effects.js`: `spellProfile(def)` (aim, kinds, harmful, area, count), `spellKinds(def)` (damage, healing, control, utility: a spell's own optional `kinds` field when it has one, else read from its steps; table-ui.md, E12 amended, #374), `run` executes the steps on a stack kept in the game state. A cast goes through `casting.js`. | Reading a spell back in words. `spellProfile` makes a UI profile, not a description. |
| **Evidence of the gap** | `npm run content` prints the tier of every entry. Spells: 339, **45 auto, 86 assist, 208 manual**. Monsters: 329, 57 / 270 / 2. Feats 17: 6 / 8 / 3. Magic items 75: 36 / 15 / 24. Objects 24: 16 / 7 / 1. Conditions 15: 5 / 10 / 0. **All 208 manual spells are exactly one `manual` step** (counted by walking the pack); the 270 assist monsters carry 176 `manual` steps in their actions. | Entries that say *why* they are manual in a machine-readable way. The reason is the text of the `manual` step. |
| **Table rules** | `state.settings`, the DM's `setting` action, validated against `SETTINGS` in `engine/dm.js`: thirteen named switches (`sight`, `autoEngage`, `passiveFind`, `vertical`, `climbing`, `cover`, `creatureCover`, `engageRange`, `unseenTurns`, `diceThrow`, `pace`, `conclusion`, `xpShare`). | `rules-expansion.md` Decision 8 describes options *declared in packs* with an id, description, choices and default, read at fixed rule points. Today the list is a constant in the engine; a pack cannot declare a switch or add a choice. |
| **Packs on a table** | The table state has no record of which packs it uses (`rules-expansion.md` says it should). `pack.version` is 1 and nothing reads it. | Per-table packs, pack ids in the state, pack storage on the server. |
| **Server storage and limits** | One JSON file per table in `DATA_DIR`; per-address and per-table limits in `limits.js`; uploaded images under `DATA_DIR/assets/<code>/` with a size, count and type check (`assets.js`). A DM's action may be up to 4 KB, a map action up to 1 MB (`MAX_ACTION_BYTES`, `MAX_MAP_ACTION_BYTES`). | A place for a pack, or a message that carries one. |
| **What players are sent** | `playerView` (`view.js`) sends the entities the party knows; a foe is a `seenRecord` (name, health word), not a stat block. The client bundle holds the SRD monsters' stat blocks because they are SRD content. | A rule about what of a table's own content players may have. |

## What the vocabulary can say today, and what it cannot

An honest inventory by kind. "Plays by the rules" means `auto`: the engine runs
it. Everything else is text for the DM.

### Spells (the builder's first target)

**Can express, and the engine runs (45 auto spells and the auto parts of 86
assist spells):**

- Casting time from `CAST_TIMES`; range `self`, `touch` or feet; components
  `v s m`; duration `instant` or a count of rounds, minutes, hours or days;
  `concentration`, `ritual`.
- Targets: `self`, one or more creatures (`count`, `repeat`, `within`), or an
  area of one of six shapes (`cone sphere line cube cylinder emanation`) with
  `choose`, `count`, `exceptCaster` and creature-type filters.
- A spell cast right after its caster hits (`hit: { with }`, a Bonus Action aimed at the caster) with damage steps marked `withHit: true`, rolled with the hit's damage and doubled on a Critical Hit; the tag `target.fiendOrUndead` (on-hit.md, stage O1). A hit spell may have a `save` step: it is the creature hit's, so the linter's rule against a save in a spell aimed at its caster does not apply to it (on-hit.md, #997).
- Steps: `attack` (spell or weapon, melee or ranged) with `onHit` and `onMiss`;
  `save` with `onFail` and `onSuccess` (a half-damage save is `half`);
  `damage` (dice plus a flat number, one of 13 types or the caster's `chosen`
  type, `times`, `onZero`, `onKill`); `heal`, `tempHp` (`addMod`, `atLeast`);
  `condition` (15 conditions, with how it ends: a turn boundary, a repeat save,
  damage); `modifier` (a number or advantage or resistance at one of 24 hooks:
  checks, saves, attack rolls, damage, Armor Class, speed, initiative, and so
  on, scoped to a skill or ability, with situation tags); `move` (push or pull a
  multiple of 5 feet), `fall`, `teleport`, `cure`, `kill`, `remains`,
  `endConcentration`, `counter` (for a reaction that cancels a spell), `set`,
  `reveal`.
- Growth: more damage or healing or targets per slot level above its own,
  cantrip dice by character level.
- Areas that last: `zone` (steps on entering or at a turn's start or end),
  `terrain` (difficult or obscured).
- A later action the spell gives its caster while it lasts: `again: { time: 'action' | 'bonus', aim?: 'new' | 'same' }` (`docs/specs/rules-expansion.md`, "A spell's later action (`again`)"). On a later turn the caster may run the spell's own steps again, as a Magic action or a Bonus Action, at the level it was cast at: at a new aim of the spell's own shape (`new`, the default: Call Lightning's point) or against the creatures the cast first caught (`same`: Heat Metal's holder). Only on a spell with a duration and a working step; `aim: "same"` only on a spell aimed at its caster or at exactly one creature (no `higher.targets`). It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again. The action is `{ type: 'again', actor, effect, ...the cast's aim }`. Two more keys (#1017): `open: true` says the cast runs none of the steps and names nothing, it only starts the spell, and the steps are the later action's alone ("until the spell ends, you can take a Bonus Action to ..."; not with `aim: "same"`, a `choice`, a `terrain`, a `reaction`, or a `summon`, `wall`, `glyph`, `portal`, `imbue` or `teleport` step); the cast's aim fields are not read. On a spell with a `zone` the later action is `again: { time, move: feet }` and nothing else: it moves the area up to that many feet (`{ type: 'again', actor, effect, hex }`), and the zone's own steps go off on a creature it moves onto as on one that enters; for a sphere, a cylinder or a cube laid out at a point, on a zone without `zone.move`. A later action with steps and an aim of its own (#1021): `again: { time, target, range, effects, higher? }`, the three written as a spell's own are and all three together. The cast does what the spell's own steps say (a benefit on its caster, say) and the later action does these instead, at this aim (the caster, creatures, or one area: a cone or a line from the caster, a sphere, a cylinder or a cube at a point within `range`), against the caster's spell save DC and attack bonus, at the level the spell was cast at (`higher` here grows the later action; the spell's own `higher` grows the cast). Not with `aim`, `open` or `move`; not on a spell with `hit` or `reaction`; it may stand beside a `zone`. Not built for it: a map object, a wall, `creature.types` or `creature.dead` as its aim, and the steps a cast makes itself (`summon`, `wall`, `glyph`, `portal`, `imbue`, `teleport`, `polymorph`, `counter`, `water`, `overgrow`, `upfall`, `cut`, `meld`, `revive`, a `move` to a chosen space). A player may name a point for it only where the party has seen. `hb dryrun` shows the cast alone.
- Healing from damage dealt: a `heal` step whose value is `{ drain: 0.5 }` or `{ drain: 1 }` instead of dice (`docs/specs/rules-expansion.md`, "Healing from damage dealt (`drain`)"). The creature acting regains that fraction, rounded down, of the damage the `damage` step before it in the same list dealt to this target: after Resistance, Immunity and Vulnerability, Temporary Hit Points it soaked included, and not capped at the Hit Points it had (the amount its damage event reports). No `addMod` or `atLeast`; a `damage` step must come before it. Dust Lance in the sample pack uses it. `of: '<damage type>'` inside the drain object (`{ drain: 1, of: 'necrotic' }`) takes only the damage of that type the damage step dealt to this target, and some `damage` step before it in the same list must have that type.
- A Hit Point maximum drain: a `maxHp` step, `{ maxHp: { drain: 1 } }` or `{ drain: 1, of: '<damage type>' }`, after a `damage` step in the same list. The target's maximum goes down by the damage it took (of that type, with `of`), its Hit Points are capped at the new maximum, the loss is kept as `maxLost`, a maximum of 0 kills it, and a Long Rest gives it back (`docs/specs/rules-expansion.md`, "Healing from damage dealt (`drain`)", part 2). Dust Lance in the sample pack uses it.
- A choice made at casting (a skill, an ability, a damage type, a condition).
- A reaction cast by standing instruction (`reaction: { on: hit | cast | damaged }`).

**Cannot express (the 208 manual spells and the manual steps in the assist
ones), grouped by what is missing.** A keyword pass over the 208 manual texts
(counts are indicative, not exact; the grouping is by reading, not by a field)
puts about 72 in group 1 (objects and barriers), 29 in group 1 (summons), 42 in
group 2, 37 in groups 3 to 5 (numbers, triggers, wording), and 26 elsewhere:

1. **Making things.** A creature that appears and acts (summons, conjured
   creatures, a familiar, animated objects), an object or a barrier or a wall
   put on the map, light or an illusion that persists. There is no `summon`
   step, no `create` step, no way for a spell to add something to the map or
   to the fight. About 29 of the manual spells are summons and about 72 make
   objects or barriers.
2. **Information.** Detecting, locating, learning, speaking with, perceiving
   through another's eyes. These are answers the DM gives, so they are
   honestly `manual`; no step could replace the DM. About 40 spells.
3. **Numbers the vocabulary has no formula for.** A base Armor Class of 13 plus
   a modifier (`modifier` with `op: set` takes a number only), a Speed that
   becomes a formula, ability-score setting, hit points granted as a pool (a
   few dozen spells).
4. **Triggers the engine has no hook for.** A spell cast *after* a weapon hit
   and adding to it (the smites: `CAST_TIMES` has no "on hit"; a
   `reaction.on` of `hit` means being hit, not hitting), a spell that waits and
   fires later, a spell that follows the target for minutes and acts each
   turn without a zone.
5. **Wording the dice cannot hold.** `DICE` in `schema.js` is one dice group
   plus a flat number (`2d6+3`); damage cannot add an ability modifier (only
   `heal` has `addMod`), cannot be `1d8+1d6`, and cannot be "your level
   times 2".
6. **Closed lists.** Damage types, conditions, schools, creature types and
   skills are lists the engine knows. `lintCondition` requires the id to be
   one of the fifteen (`CONDITIONS.includes(e.id)`), so **no new condition** is
   possible, and no new damage type. A homebrew "frostbitten" condition is a
   `modifier` step bundle with a name in the text at best.

**Consequence.** An author who asks for "a spell that damages and slows in an
area, and a creature that has to save each turn" gets `auto`; one who asks for
"summons a wolf pack" or "gives +2 to the next weapon hit" gets `manual` text
for the DM. The builder and the reader must say which, in words, up front.

### Monsters

Fully data: size, type, `cr`, `xp`, `ac`, `hp`, speeds, senses, abilities, saves,
skills, resistances, immunities, condition immunities, traits (modifiers at
hooks, a `reaction` of `hit`), actions (the same steps as spells, attack bonus
and save DC written in), `multiattack`, `recharge`, `uses`, and bonus actions
(`time: 'bonus'`). 57 of the 329 SRD monsters are auto because the rest have
a feature the engine does not run (legendary actions, spellcasting, lair
actions, summoning, many traits): 270 are `assist` with 176 manual steps among
them. Homebrew monsters are therefore mostly *playable as attacks and saves*
and `assist` for anything exotic.

### Magic items, feats, objects

- **Items** (`lintItem`): category, rarity, attunement (any, by class,
  spellcaster), where worn, a base weapon or armour, a +1 to +3 bonus, a
  damage type, properties, `grants` (the same vocabulary as class features,
  minus what is a class's own), charges, and `activate` (a use that casts a
  spell of the pack or runs steps; **nothing runs `activate` yet**, so those are
  `assist` or `manual`, 24 of the 75 SRD items are manual). Since #2197 a use
  may also be a switch, `{ time, switch: { on, off, why?, light? } }`: off, the
  item's magic does not apply (`rules-expansion.md`, "Build notes: R10"); and on
  a weapon `trained` may list weapon ids whose proficiency covers it.
- **Feats** (`lintFeatDef`): category, prerequisite (level, ability, a
  feature), ability increase, proficiencies, spell picks, `grants`.
- **Objects** (`lintObject`): doors and things with states, light, triggers
  that fire on enter, leave or near, uses with checks, keys, hidden states and
  finding them.
- **Weapons and armour** (`lintWeapon`, `lintArmour`): fully data, all `auto`.

### What is not content at all, or only one of

- **Classes** are data (`lintClass`: a 20-level table and features with
  `grants`) but `derive` and `validate` assume exactly **one subclass per
  class** (`classOf(...).subclass`, and `validate` tests `k.subclass !==
  k.c.subclass.id`). A homebrew *subclass* for an SRD class, the most common
  request, is therefore impossible; a whole homebrew class is possible in
  principle and a large job in practice (spell progression, multiclass table,
  build screen).
- **Species and backgrounds** are not in the pack at all, and a sheet has no
  field for them (`SHEET_FIELDS` in `derive.js`). The importer reports them as
  names (`import-fgxml.js`). Homebrew species need an engine and sheet change.
- **Table rules**: only the thirteen switches above. A pack cannot declare a
  new one, and "a homebrew choice at an existing rule point" (Decision 8) is
  not built: there is no code reading a pack's option.
- **Maps** are documents, not packs (`map.js`); a homebrew object kind beyond
  `door` and `thing` is not possible.

## The nine decisions

### Decision 1: a homebrew pack is the SRD pack's shape, with a strict prefix

**Question.** What is a homebrew pack, and how does it avoid shadowing the SRD?

**Choice.** A homebrew pack is a JSON document with the shape `lintPack` takes,
for the kinds that can be homebrew now:

```js
{
  format: 'hextable-pack', v: 1,
  pack: { id: 'ember-folk', name: 'Ember Folk', version: 1, license: 'CC0, by the author', attribution: 'Written by the table.' },
  spells: [...], monsters: [...], items: [...], feats: [...], objects: [...], weapons: [...], armour: [...]
}
```

- **Kinds in the first version:** spells, monsters, magic items, feats,
  objects, weapons, armour. **Not** classes, subclasses, species, backgrounds,
  conditions, pack-declared table rules: Decision 9 says why and what each
  costs.
- **Ids are namespaced.** Every id in a homebrew pack matches
  `^hb-<pack id>-<kebab>$` (the existing `ID` pattern allows only lowercase,
  digits and single hyphens, so a dot or double hyphen is not available).
  `hb-` is reserved: no SRD id starts with it, and the linter refuses an SRD
  pack id in a homebrew pack and any id that does not carry the pack's prefix.
  A homebrew entry cannot replace or shadow an SRD entry because it cannot have
  its id. Two packs on one table cannot collide because their prefixes differ.
- **`source`** is `homebrew:<pack id>`; `checked` is `false` and the linter
  requires it, since nothing was compared to a rulebook. The reader shows
  "Not checked against any rulebook" beside every homebrew entry.
- **`tier` is derived, not declared.** `tierOf(kind, entry)` returns `manual`
  when the entry has a `manual` step, otherwise `auto`; the author may lower
  `auto` to `assist` with a flag only where the existing rules allow it
  (`lintSpell` already refuses `auto` with a `manual` step and `manual`
  without one). The builder sets it; a pack that declares a tier the steps
  contradict is refused.
- **`license` and `attribution`** are required by `lintPack` already; for
  homebrew they are the author's statement, shown on the review, and are not
  checked by anyone.
- **Strict mode.** The linter gains `strict: true` (Decision 2) so that a
  pack from a client is checked against the key list of each kind, with no
  unknown field anywhere.

**Reasons.** The same linter and shape means the SRD pack and a homebrew pack
play by one set of rules. The `hb-` prefix is checkable by a regex and is
visible in a character file (`portable-characters.md`).

**Cost.** Ids are longer than the SRD's. A pack that is renamed changes every
id, so `pack.id` is fixed for the life of the pack and changing it is "a new
pack".

### Decision 2: limits and safety are a budget checked before the linter

**Question.** What stops a hostile or clumsy pack from hurting the server, the
table or a player?

**Choice.** A pure function `budget(pack)` runs first, iteratively (no
recursion), and refuses a pack that exceeds any of these. The numbers are
defaults in one constant, `HOMEBREW_LIMITS`, set so that a generous table is
never near them:

| Limit | Default |
|---|---|
| Pack file, as JSON | 256 KB |
| Entries per pack, all kinds | 200 |
| Packs per table | 4 |
| Bytes of one entry | 8 KB |
| `text` of an entry | 1,500 letters |
| Names | 60 letters |
| Steps in one entry | 40 |
| Depth of nested steps (`onHit` inside `onFail` ...) | 6 |
| Depth of the whole document | 16 |
| Any other string | 200 letters |
| Numbers | whole numbers in the ranges the linter already uses |

After the budget, `lintPack(pack, { strict: true })` runs. Strict means:

- **A key list per kind.** Any field not in the list is a problem. The lists
  are written once, in the shape table of Decision 6.
- **No functions** (already enforced by `findFunction`), no `__proto__`,
  `constructor` or `prototype` keys anywhere (the linter and the budget refuse
  them; entries are cloned with `structuredClone`, but a prototype-looking key
  has no business in data).
- **Text is plain text.** Control characters are refused; the client shows
  every string with the `esc` it already uses (`app.js`, `importfg.js`); no
  string is ever rendered as HTML, a link or an image.
- **Ids prefixed** as Decision 1 says, and every cross-reference (an item's
  `spell`, a monster's `multiattack`, a class's spells) resolves inside the
  pack or the SRD.

**What players are sent** (Decision 5): spells, items, feats, weapons, armour
and objects, which they need to draw their own sheets and spell lists; never
monsters.

**Cost.** The strict key lists must be maintained with the vocabulary; a test
that every SRD entry passes strict mode keeps them honest.

### Decision 3: where a pack lives, how it is added, and how the engine reads it

**Question.** The engine reads `CONTENT`, `SPELLS` and `MONSTERS` as module
constants built at import. How does a table have its own content?

**Options.**

- A. **Thread a content object through `apply()`** (`ctx.content`) and change
  the roughly 200 read sites. The clean answer and a very large job: it
  touches nearly every engine module, the client and the server at once, which
  the repo's "small PRs, one module at a time" cannot absorb.
- B. **Keep the packs in the game state.** Replayable, but every pack byte
  goes into every undo patch, every `playerView`, every snapshot and the
  state version, and monsters would reach players.
- C. **A scoped registry.** A new `content/registry.js` builds an *overlay*
  from a table's packs (the same lookups as `content/index.js`: `CONTENT`,
  `SPELLS`, `MONSTERS`, `MONSTER_ACTIONS`) and `using(overlay, fn)` installs it
  over the SRD lookups for the duration of one synchronous call, then removes
  it in a `finally`. The server wraps `apply`, `view` and `viewEvents` for a
  table in `using(overlayOf(table), ...)`; the solo transport does the same
  with the device's packs. Because the engine is synchronous and single-threaded,
  no other table runs in between.

**Choice: C for now, with A as the long-term direction.** The overlay adds ids,
and ids are prefixed, so it can never replace an SRD entry; `using` refuses
an overlay that would. The overlay's `SPELLS` profiles are built by
`spellProfile` once per pack hash and cached.

**Where the pack is stored.** In the table's record on the server, beside
`state`, not in it: `table.packs = [{ id, version, hash, data }]` in the table's
JSON file (`index.js` already saves the table object). The state keeps one thing:
`state.packs = [{ id, version, hash }]`, so a saved game or an export says what it
needs and an engine can refuse a state whose packs are absent. Adding that field
is a state version bump (`VERSION` in `migrate.js`, 20 today) with a migration
giving `packs: []`. The DM's export of a table carries `packs` beside `state`
and `assets` (`export` in `tables.js`). In solo the packs live in the browser
(`hextable.solo.packs`) the same way.

**Who adds a pack.** The **DM only**, by a server message `pack` with the
pack as JSON (the frame limit is raised for the DM to 256 KB plus the envelope;
a DM's map actions already may be 1 MB). **Players cannot upload homebrew to
a table.** A character file can carry the pieces its sheet names, but those wait
in the DM's review, denied unless the DM allows them (Decision 4); they are not
a `pack` message, and a player never sends one. A player who wants a piece that
is not in a file hands it to the DM outside the app. The server refuses a `pack`
message from any sender who is not the table's DM.

The server's steps on `pack`: size and budget; `lintPack` strict; the pack
`id` is new or the `version` is higher; the cross-reference check against the
SRD and the table's other packs; then it computes `hash` (SHA-256 of the
canonical JSON), stores it, updates `state.packs` through an action
`setPacks`, and tells every approved member `packs` (their filtered view,
Decision 5). The refusal is a plain sentence listing the first few problems
with their `spells/hb-ember-folk-x: ...` prefixes, the linter's own words.

**Removing a pack.** The DM can remove one only if nothing refers to it: no
living creature has a template from it, no sheet names its ids, no map object
uses it. The server lists what blocks it. A pack in use is never half
removed.

**Updating a pack.** A higher `version` with the same `id`. A character or
creature referring to an id whose hash changed is flagged in the compatibility
report. The engine uses the new definition. Creatures already made from a
monster keep their own copy of its actions (`makeEntity` copies
`MONSTER_ACTIONS`), so a new version affects new creatures only; this is stated
in the DM's update screen.

**Operator controls** (the owner, 15 November: allowed within the limits, plus a
take-down contact and a way to delete a table's packs; the forms are the lead's
proposal). The About screen shows a contact address for take-down requests, set
by the operator in `HEXTABLE_CONTACT` (an environment setting like
`TRUSTED_KEYS`; unset, About says there is none). The operator can delete a
table's packs from the server's command line (`node packages/server/ops.js
packs delete <code> [<pack id>]`, the lead's proposal for the name), which
removes them from `table.packs`, writes `state.packs` through `setPacks` the next
time the DM connects, and reports what the table lost. The usual "in use" check
(above) is for the DM; the operator's delete is not blocked by it, and the table
is told in words ("The host removed a pack: 3 spells; creatures made from it
keep their own copies"). Nothing is deleted by itself.

**Cost.** One new module (`registry.js`), a state version, a message pair, a
server record. The overlay is a hidden global during a call: it is safe only
because `apply` and the view functions are synchronous and the wrapper cannot be
skipped. A test asserts that two tables with different packs, called in turn,
never see each other's ids, and that a throw inside `apply` leaves the SRD
lookups as they were. The rules package stays pure: `using` mutates a registry
of derived lookups, not game state, and gives the same results for the same
inputs.

### Decision 4: homebrew a character carries, and homebrew only a table pack carries

**Amended 15 November 2026, and again 20 November 2026 (#592).** Two owner's answers shaped this decision.

*15 November (question 1, second half):* "The second half is not confirmed. A homebrew piece a travelling character names
is denied by default, but the DM is shown a generated plain-language description of the piece and may allow it." The
14 November rule "homebrew is never taken from a file" was replaced.

**Owner's answer, 20 November** (issue #349, proposal 1, the 12-entry and 24 KB bundle with no monsters, which the lead
had proposed and he is amending): "why the limitation. The DM has to approve any homebrew. Agreed, no monsters unless
it's a companion or something specific to the character. A homebrew rule that affects the table shouldn't be in a
character sheet, it should be in a table package. can we separate those. The character should have equipment and special
spells, etc."

*What changed:* (1) homebrew is now of **two kinds**, what a character may carry and what only a table pack may carry,
and the line between them is a test the server runs, not a size; (2) the 12-entry, 24 KB cap is **gone** and is replaced
by a size guard that protects the server and nothing else; (3) the kinds a file may carry grow from "spells, items,
feats, weapons, armour" to the character's own pieces, including its subclass and species and a companion; (4) a
declined piece has a fixed outcome. *What stays:* a file never puts anything into a table by itself; every piece is
read back to the DM in generated words and enters only on the DM's Allow; the default is Deny; the gate, the reading
and every safety rule below. Everything the owner did not state is **the lead's proposal**, for him to confirm; the
questions at the end say which.

#### The two kinds

A **table pack** is what the owner calls a "table package": the DM's pack of Decision 1, added by the DM (Decision 3),
for everything that belongs to the table. A **carried piece** is homebrew that belongs to one character and travels in
its file.

| | A character file may carry | Only a table pack may carry |
|---|---|---|
| **Kinds** | **Spells** the character knows. **Magic items, weapons and armour** it owns or wears. **Feats** it has. Its **subclass** (of an SRD class) and its **species**, once those kinds exist (`homebrew-subclasses.md`, `species.md`; until built, the server refuses the key with "this table's rules cannot hold that yet"). A **companion** that belongs to it: a familiar, a steed, an animal companion, a creature its own spell summons or a form its own feature takes (`companions.md`, Decision 5 below). | **Monsters** that are not this character's companion. **Objects** (doors, things on a map). **Whole packs.** **Anything table-wide:** rules and options, conditions or damage types if the vocabulary ever allows them, settings, shops and prices, maps and adventure content, anything a DM would say "is for the table". Anything the character's sheet does not use. |
| **Who adds it** | A player offers it in the character file; the DM allows each piece, one by one (below). | The DM, by a `pack` message (Decision 3). A player cannot. |
| **Where it lives at a table** | The **guest store** (below), marked with the character it came with. | `table.packs`, as in Decision 3. |
| **When the character leaves** | The piece goes with it: the file keeps its bundle, and the table keeps nothing the DM did not already own. (A table's own copy of a guest piece is removed with the character, below.) | It stays with the table. |

**The server decides which kind a piece is; the file's word counts for nothing.** Two tests, both run on the server on
every entry of a bundle, after the gate of Decision 2:

1. **The kind test.** The kind is the key the entry sits under in the bundle (`spells`, `items`, `weapons`, `armour`,
   `feats`, `subclasses`, `species`, `companions`), and the linter must agree it is that kind. A bundle key not on the
   list ("monsters", "objects", "rules", "packs", anything else) is refused whole with "that belongs in a table pack, ask
   the DM to add it". The `companions` key holds monster entries; no other key may.
2. **The own-ness test** ("specific to the character"). Each entry must be **named by this character**: its id is named
   by the sheet (the spell list, items, weapons, armour, feats, subclass or species), or by another carried piece that
   itself passed (a carried spell's `summon`, a carried feat's grant, an item's `spell`). A companion must be named by the
   sheet or by a carried piece as the creature it summons or the form it takes. An entry nothing of the character's names
   is refused with "not part of this character". This is what stops a file from carrying a table monster or an
   unrelated item by calling it a companion. The server works the names out from the sheet and the checked entries; it
   never reads a declaration in the file.

**A carried piece may still act on other creatures, as any spell does** (a carried spell that damages, a carried item
that gives an ally a bonus). That is what the reading says in words; the DM judges it. What a carried piece cannot do is
change a *rule*: the vocabulary has no way to change a table setting, add a condition or alter another character's
sheet outside play. The lead's proposal for later: when a step, hook or field that does change a table-wide rule is
added (for example pack-declared options, Decision 9), `schema.js` marks it table-wide and the kind test refuses it in
a bundle, so a table pack remains the only way to bring one in. No such step exists today.

#### How a file's homebrew is checked and offered

The file lists in `needs.homebrew` the `{ id, pack, hash }` of every homebrew entry its sheet names, so a table can say
what it lacks, as before. It may also carry `homebrew.bundle`: an object whose keys are the kinds above and whose
values are lists of the entries themselves (shape of Decision 1; no `format` or `pack` envelope: each entry keeps its
own `hb-<pack id>-` id). The bundle is unsigned like the sheet: the signed history does not vouch for it.

**The gate, per entry, in this order, on the server** (the lead's proposal, as before, with steps 1, 4 and 5 new or
changed):

1. **The size guard** below, on the whole offer, before anything is parsed further.
2. **Budget** (Decision 2: iterative, bounded), then **strict lint** (`lintEntry`), the same linter as a pack.
3. **The hash**: the server recomputes the SHA-256 of the canonical JSON and compares it with the `hash` in
   `needs.homebrew`.
4. **The kind test.**
5. **The own-ness test.**

An entry that fails any step is **refused for the review**: it is not stored, the DM is told "refused: <the sentence>"
(the linter's own, or "that belongs in a table pack", or "not part of this character"), the piece is treated as
absent, and the rest of the bundle is judged on its own. **Nothing from the bundle enters `table.packs`, the guest
store, `state.packs`, the overlay or any message to another player before the DM's Allow.** The checked entries wait in
memory with the pending member's review result and are dropped when the member leaves, is declined or is admitted.

**What the DM is shown, piece by piece.** For each piece the table does not already hold, the DM's review shows the
**reading** of Decision 6 (generated by `readEntry` from the entry after it passed the gate, as before: the tier banner,
the numbers list, what the piece is; a companion is read with the monster reader), grouped under the character. **The
reading is generated from the linted data and from nothing else.** The entry's `text`, its name and any `manual` step
text appear only beside it, in quotation marks, labelled "the author's words, not checked", escaped, never in the
reading's own sentences. Each piece has its own choice, **Deny** (pre-selected, the same as doing nothing) or **Allow**.

- *Pieces that need each other.* If a carried piece names another carried piece (a spell that summons a carried
  companion, a subclass that grants a carried feat), the review shows them linked. Allowing the first needs the second
  allowed or already in the table's packs; denying the second denies the first, and the review says so ("denied
  because it needs X").
- *One tap for a long list* (the lead's proposal; the owner asked for fewer hurdles). A button **Allow all of this
  character's pieces** sits above the list. It only sets every piece's choice to Allow on the screen; the DM still
  sees every reading below it, can flip any piece back to Deny, and nothing is added until the DM confirms the review.
  There is no setting that allows pieces by itself, and an absent DM leaves the member pending.

**What Allow does.** Allowing is a DM action; the server adds the piece to the table's **guest store**: a part of the
table record beside `table.packs`, holding allowed carried pieces, each marked `origin: character` with the seat it
came with (a label for the DM, never an identity) and kept as one guest pack per pack id the pieces name. (This changes
the 15 November text, where a guest pack was one of the table's four packs: the guest store has its own ceiling, so
five players cannot use up a DM's four packs.) From then the piece is in the overlay and in `state.packs` like any
pack's entries, goes to players as Decision 5 says, and plays. If the table already holds an entry with that id: with
the same hash nothing happens; with a different hash Allow is not offered, "the table's version plays". Two players who
carry different pieces under one id get the table's first; the second sees that sentence. If the guest store's ceiling
would be passed, Allow is off with the sentence of the limit.

A **companion** in the guest store is marked with its master. It is not offered in the DM's monster lists, a `spawn`
cannot place it, and only its master's own summon, bond or form can make it; it is sent as Decision 5 says. (This is
an engine check for B5/B8 to build, not a new vocabulary.) When the character leaves or is removed, its guest pieces
and companions are removed from the store (creatures already made keep their own copies, as Decision 3 says for
updates).

#### A piece the DM declines

**Choice: the piece is removed from the character's playing copy at this table, and the character plays without it.**
It is *not* handed to the DM as a `manual` note. The character is accepted, refused or stood in for under the
existing choices of `portable-characters.md` ("accept without it"); the DM-only report says in one line what the
character does not have here (the name, shown as quoted author text). What removal means for each kind:

| Piece | A declined piece |
|---|---|
| Spell, feat | Taken off the playing copy; the sheet stays valid. |
| Magic item, weapon, armour | Not on the character's inventory or worn slots. |
| Companion | The character has no companion here; a spell that would summon it is removed with it, as "denied because it needs X". |
| Subclass, species | The sheet keeps the id and **the existing "pack not loaded" path** of `homebrew-subclasses.md` and `species.md` applies (no traits built, one DM-only note, the sheet still valid); or the DM may refuse the character, or use a stand-in under `portable-characters.md`. |

*Why removed, not manual.* (1) The DM said no to what the piece does; a `manual` stub would put the author's unchecked
words into play anyway, in the one place the DM never read them as rules (the reading is generated from data; a stub
would be text). (2) The engine never pretends: a `manual` hand-over would tell the table the piece is "played by the
DM", which is only true if the DM agreed. (3) It matches what the importer and "accept without it" already do, so a
declined piece looks like every other thing a table could not take. (4) Nothing is lost: **the player's file is not
changed by a decline** (the bundle stays in it, and the name goes into `parked`), so another table may allow it. (5) A
DM who wants to run the thing by hand can, as at any table, outside the app. Deny is the same as doing nothing, so the
default is also the safest.

*Allowing later.* A decline is not stored on the server, because the declined entry was never stored. The player offers
the file again (the existing offer, one per ten seconds) and the DM sees the piece afresh; a piece already allowed and
unchanged (same id and hash) shows nothing. The DM can also remove an allowed piece or a whole guest pack from the pack
manager, with the "in use" check of Decision 3.

#### The size guard

The 12 entries and 24 KB of the 15 November proposal are **withdrawn**. The DM approves every piece and reads each
reading, so the guard's only job is to stop a hostile or broken file from hurting **the server**: memory, work and
stored bytes. It is generous on purpose, so no honest character is near it. The numbers are one constant,
`HOMEBREW_CARRY`, beside `HOMEBREW_LIMITS`:

| Guard | Number | What it protects, and why this number |
|---|---|---|
| The whole character file | **192 KB** (was 96 KB) | Parse time and memory of one offer. The sheet and history keep their 96 KB; the bundle gets up to another 96 KB. A pack file from the DM may already be 256 KB, so this is no new kind of frame. The player's frame limit at a table that takes files rises to match (`portable-characters.md`, A8). |
| The bundle inside it | **96 KB and 48 entries** (was 24 KB and 12) | The work of linting and hashing: the budget and lint are bounded per entry, so 48 entries is a bounded multiple, to be measured (B1, B8: a file at every limit is gated under a time budget, 250 ms as the first guess). Four times the old count, and more than any level 20 sheet names. |
| One entry | **unchanged** (Decision 2: 8 KB, 40 steps, nesting 6, text 1,500 letters, names 60) | The linter's recursion and a strict, closed shape. These are not taste: a deeper entry is a hostile one. |
| Problems reported per file | The first **10** | The size of the reply and the DM's screen. |
| Offers | **unchanged**: one per ten seconds per member, three stored, none at a table whose `characters` is `new` | Repeat work. |
| The table's guest store | **1 MB and 400 entries across all characters** | The table's JSON file is rewritten on every save, and a DM's four packs already allow up to 1 MB. This is the same ceiling again, apart from the DM's own, so players cannot crowd the DM's packs out. |

There is **no cap by kind** (a character may carry many spells and few items, or the reverse) **and no cap on
companions**; the own-ness test is what limits them. If a real character is stopped by a number, the constant changes.
On a phone the device list of `portable-characters.md` already shows the room left: 20 files of 192 KB is under 4 MB,
inside the 5 MB quota only in the worst case, and the panel says so before saving.

#### The safety rules that still apply, unchanged

- **No functions**, no `__proto__`, `constructor` or `prototype` keys, plain text only, no control characters; every
  string shown with `esc`, never as HTML, a link or an image (Decision 2).
- **The closed vocabulary**: nothing a pack could not say. A carried piece is data the same linter takes; what the
  vocabulary cannot say is a `manual` step, and the reading says so.
- **Linting by the server**, strict mode, budget first, the `hb-` prefix, `checked: false`, no SRD ids, no shadowing
  (Decision 1 and 2). A client's lint proves nothing.
- **The hash** matches `needs.homebrew`; a changed byte voids the piece.
- **Nothing reaches another player before the DM's Allow**: the reading goes to the DM only; the offering player sees
  their own report; the lobby tells a pending member a count of packs and nothing of their content (Decision 5).
- **After Allow, players are sent what a pack's entries are**: spells, items, feats, weapons, armour, subclasses and
  species, as Decision 5 says. **A companion's block goes to its master only**, the Decision 5 exception for a
  creature a player runs; no other player and no one outside the table is sent it.
- **Only the DM adds to the table**, on one piece at a time; a player's `pack` message is refused; no setting allows
  automatically.
- **The reading is generated from linted data**; free text appears only beside it, labelled and escaped.

**Cost.** One optional field in the file (`homebrew.bundle`, now keyed by kind), the kind and own-ness tests (pure
functions in `compat.js` over the sheet and checked entries), a per-piece choice with links in the review, the guest
store in B5, the file and frame limits of `portable-characters.md`, and a `HOMEBREW_CARRY` constant. Until the gate and
the reader exist the report shows ids and hashes only and every piece is denied, as in the 14 November design.

### Decision 5: what players are sent of a pack

A table's homebrew is the DM's secret in part. The rule: **a player is sent
what their character needs to play, never what it does not.**

- **Sent to every approved member:** the pack's id, name and version, and
  its spells, items, feats, weapons, armour, objects, and, when the pack has
  any, its subclasses (docs/specs/homebrew-subclasses.md, Decision 2; a pack
  without them is sent, and hashed, as it always was). These are needed to show
  a spell list, a magic item on a sheet, a door's states and a character's
  subclass features, and are no more secret than the SRD's.
- **Allowed carried pieces** (Decision 4, amended 20 November) are sent exactly as a pack's entries of the same kind
  are, to every approved member, and not before the DM's Allow. A carried **companion** is a monster: it follows the
  exception below and is sent to its master only.
- **Never sent:** monsters (the owner's decision, 14 November). The client draws a creature from the view's
  `seenRecord` (name, health word), and the SRD stat blocks in the client
  bundle are public SRD content; a homebrew monster's stats are a surprise and
  stay on the server. A creature that has been met is shown as the view shows any
  creature.
- **The one exception, a creature a player runs (the owner's ruling of 18 November, #457, answering #193).** A homebrew spell may
  summon a homebrew creature of the table's packs, a homebrew creature may be the form of a familiar or of Wild Shape, and a player
  who runs such a creature is sent its block, as for any familiar or steed: a creature a player controls is that player's to see.
  *No other player is*: they are sent what they would be of a foe they can see (`seenRecord`: name, `tpl`, size, place, a word for
  its health), with its `side` kept. A homebrew creature the DM runs, on either side, is sent to no player. The monster entries
  themselves are still not in a player's copy of the pack. See the build notes on #457.
- **The DM's notes** on a pack (a field `dmNotes`, at most 500 letters, in the
  key list) are stripped before sending.
- **Where a client reads** `MONSTERS[e.tpl]?.name` (`app.js`, `actionpanel.js`)
  a homebrew template is unknown to a player's overlay, so the code already
  falls back to "Creature". A test asserts the fallback and that no player
  message contains a homebrew monster's text.

**A joining player is told before approval** (the owner, 15 November, question 8:
yes). The lobby shows a player who has asked to join, before the DM approves them,
a line "This table uses homebrew: 2 packs" (design choice, lead's proposal: the
count of packs and nothing of their content, so no spell, item or monster name
is sent to someone not yet approved). The server adds the count to the join
reply it already sends a pending member. A character that would lose homebrew is
told so in its own compatibility report as before.

The client installs the filtered overlay with the same `using`-style registry
on each update; in solo the player is the DM and has everything.

### Decision 6: the plain-language reader, the schema and the linter are three pure functions

The AI route and the builder rest on three functions in the rules package, all
pure, all returning plain data, none doing I/O:

```js
schemaOf(kind)                  -> JSON Schema (2020-12) for one kind of entry, or { all: ... } for the pack
lintEntry(kind, entry, ctx)     -> [ 'spells/hb-ember-folk-x: plain sentence', ... ]   // strict by default; ctx names the pack and the SRD ids it may refer to
readEntry(kind, entry, ctx)     -> { title, tier, lines: [ 'plain sentence', ... ], doesNot: [ 'what the DM does by hand', ... ], numbers: [ ... ], hash }
```

**`schemaOf`.** The vocabulary lists are already exported constants, but the
*shape* of each kind is imperative code. A new `content/shapes.js` states each
kind's fields as data (field name, type, enum from the vocabulary, range,
required, which step or branch may nest; a spell's optional `kinds`, a list from
`SPELL_KINDS`, is one such field) and `schemaOf` and the strict key
lists are both derived from it. JSON Schema cannot express the linter's
cross-field rules (a zone needs an area and a duration; an `auto` entry has no
manual step; a chosen damage type needs a `choice`). So the schema is a
**structural** schema, and says so in its own description: valid by the schema
is necessary, not sufficient; `lintEntry` is the judge. A conformance test
checks every SRD entry validates against `schemaOf` (so the schema is never
stricter than the linter), and a test mutates entries and checks that the
linter's sentences, which are plain, are what a model is sent back.

**`lintEntry`.** The existing per-kind functions (`lintSpell`, `lintMonster`,
`lintItem`, ...) exported as `lintEntry(kind, entry, ctx)`, with `strict` and the
budget. A change to `schema.js` that exports and parameterises, not a
rewrite. The messages are the linter's own; a model can read "`damage "x" is
not dice like 2d6+3`" and fix it.

**`readEntry`.** Templates per step, per target, per duration, written for this
project, deterministic from the data. Not a language model: the reading must be
what the **engine** will do, which is the whole point of the user approving it.
Example, for an invented spell:

> **Ember Burst** (level 3 evocation, 150 feet, action, instant).
> Each creature in a 20-foot sphere makes a Dexterity saving throw. On a
> failure it takes 8d6 fire damage; on a success, half. Cast with a higher slot,
> +1d6 for each level above 3rd.
> *Tier: auto. The engine rolls and applies all of this.*
> *Not checked against any rulebook.*

and for one it cannot fully run:

> **Wolfsong** (level 2 conjuration, self, action, 1 hour, concentration).
> *The engine does not do this, the DM does:* "Summons three wolves that fight
> for you and obey spoken commands."
> *Tier: manual.*

The reading has fixed parts: the numbers with their units, **every step in the
order it runs**, what the engine does not do (each `manual` step's text, shown
as the author's words in quotes), the tier in a sentence, and two checks that
catch an AI's mistakes: `numbers` lists every number the entry holds with the
step that uses it, and the reader prints the author's `text` and the reading
side by side so a mismatch ("the description says 2d6, the entry has 8d6") is
visible. For a monster it adds average damage per round from the dice (an
arithmetic the reader does, not a promise about play) and the actions with their
save DCs and attack bonuses. `hash` is the SHA-256 of the entry's canonical
JSON, so an approval of a reading is an approval of one exact entry.

**Cost.** `shapes.js` is the biggest piece: about a dozen kinds, one table each,
with tests against the SRD. The reader needs one template per step and per area
and per hook (about 60 phrases), and a golden-text test per template so a
change to a sentence is a visible change.

### Decision 7: the builder is a form over the vocabulary, with a live reading and a dry run

**Question.** What does a person who does not know the vocabulary use?

**Choice.** A client screen, `homebrew.js`, for the person running the table as DM, in the
table settings. **There is no device library** (the owner, 15 November,
question 7: "no device library"; his note: "This could be a setting. If not by
device, rather by session, then a way to group homebrew rules would be nice.").
What the builder makes is saved into one of the table's own packs, and a pack is
the group. **The lead's reading, for the owner to confirm:** (a) homebrew
belongs to a table, not to a device: in solo it is stored with the saved solo
game (the session), not under a device-wide key; (b) a pack is the way to group
homebrew rules, and the DM can switch a pack **off** for the table without
deleting it (a flag `enabled` in `table.packs`; the engine sees a disabled pack
as absent, so it is refused while anything uses it, as removal is); (c) a table
setting **Homebrew: on/off** (off by default, on when the first pack is added)
is the "setting" the owner mentions, a gate over all packs; (d) to reuse a pack
at another table the DM downloads it as a file and adds it there, as the
`pack` message already allows; the app keeps no copy of its own. If he meant
something else (a per-device list after all, or a grouping finer than a pack),
only (b) to (d) change. Players do not get the builder: a player has no way to
add homebrew to a table (Decision 3), and the portable character screens offer
SRD content only. It builds one entry at a time. For a **spell** (the first target; monsters and items
follow the same pattern):

1. **Basics**: name, level, school, casting time, range, components, duration,
   concentration and ritual, with the closed lists as selects. A rules text field
   for the table's own description.
2. **Target**: self, creatures (how many), or an area (shape, size).
3. **Effects**: a list of steps, each added from a short menu ("Make a saving
   throw", "Make an attack", "Deal damage", "Heal", "Apply a condition", "Push
   or pull", "Add a bonus or penalty", "Teleport", "Something the DM does by
   hand"). Each step is a small card with the fields that step has, the choices
   from the lists, and nesting shown as indented "On a failed save" /
   "On a hit" blocks. The "by hand" card is the escape hatch and is always
   visible, so nobody is stuck.
4. **Higher levels** and **what lasts** (a zone, terrain).
5. **The reading**: always visible, updating as the person types, from
   `readEntry`. Problems from `lintEntry` are listed in the reader's words
   under the field that caused them and block Save; the tier banner at the top
   says "The engine plays all of this", "The engine plays part, the DM does X" or
   "The DM plays this".
6. **Try it**: a dry run (below).
7. **Save** adds the entry to the pack being edited on this device. **Add to
   table** uploads the pack through Decision 3 (the DM only).

**Dry run.** `dryRun(kind, entry, { seed })` in the rules package makes a
throw-away game from `newGame(seed)`, installs the entry through the registry
overlay, gives a pregenerated character the spell (or a pregenerated foe the
monster, or the item), places a few target dummies, runs one `cast` (or one
round) through `apply()`, and returns the events with the client's own
`describe` wording and the result of 200 seeded repetitions (average damage,
how often a save succeeded). It touches no table and no saved game, and is the
only way to see the engine do the thing the reading says. It runs in the
browser for the builder and in the CLI for tools. Because it uses `apply()` it
can reveal that an entry the linter allows does something unexpected, and that
is the point.

**Mobile.** One column; each step is a collapsible card; the reading is a
bottom sheet that opens with a tap and stays pinned as a one-line tier banner;
every control is at least 44 px; nothing depends on hover.

**Cost.** The builder is a large client job, done in slices: spells first
(a whole PR for the shell and the step menu, another for areas, higher levels
and zones), then monsters, then items, feats and objects. It must not compute
rules: it reads the schema and calls `lintEntry`, `readEntry`, `dryRun`.

### Decision 8: the AI route, and the user approves the reading, never the data

**Question.** How can an AI model turn "a spell that ..." into a valid entry
without the user learning the vocabulary, and without the user having to trust
raw data they cannot read?

**Choice.** The same three functions, offered to a model, with a fixed
procedure around them:

1. The user (the DM) describes the entry in words, in an AI tool of their own,
   outside the game.
2. The model **reads the schema** (`schemaOf`), writes an entry, and **calls
   `lintEntry`**; on problems it reads the plain sentences and fixes the entry,
   repeating until the linter is silent (the model's loop, not the user's).
3. The model calls **`readEntry`** and shows **the reading** to the user,
   with the original request beside it.
4. **The user approves the reading.** The raw data is behind an "Advanced:
   show data" fold and is not what the button says. The approval is for one
   `hash`: if the entry changes by one character the reading is regenerated and
   the approval is void.
5. The approved entry goes into the DM's pack on their device, and to the table
   through Decision 3, where the server lints it again.

**Why the user can trust the reading.** The reading is produced by our code from
the data the engine will run, not by the model. A model that writes a spell that
does 8d6 but describes it as 2d6 is caught because the reader's sentence says
8d6. What the reading cannot catch is a model that misreads the *request*
("fire" instead of "cold"); the request is shown beside the reading so the
user can see it, and the dry run shows what happens. Both are reasons the user
approves in words.

**Where the functions run.**

| Where | What runs | Status |
|---|---|---|
| **The client** (browser) | `schemaOf`, `lintEntry`, `readEntry`, `dryRun`, all of them, from `./shared/...`. Powers the builder and the "paste from an AI" screen. No network. | Cheap once the functions exist |
| **The server** | `budget`, `lintPack` strict and the hash on every pack a DM uploads; nothing is trusted from a client. **No public lint endpoint**: an unauthenticated route that runs the linter and the dry run is a CPU target, and no part of this design needs it. | Required |
| **A small CLI**, `scripts/hb.mjs`, no dependencies | `hb schema <kind>`, `hb lint <file>`, `hb read <file>`, `hb dryrun <file> --seed n`. Reads and writes JSON on the user's machine; the AI tool the user already runs (a coding assistant, say) calls it as a shell tool. | Cheap |
| **A tool server** `scripts/hb-mcp.mjs` | The same four functions as tools of a stdio tool server in the style of the Model Context Protocol (JSON-RPC 2.0 over stdio; the part needed is small and is written here without a library), so a chat client that supports such tools can call them directly. | Stretch |
| **Inside the app, a model call** | A "Describe it" box that sends the user's words to a model service. This needs a key, a network call from the browser, a privacy statement (the user's text leaves the device), and a place to pay; none exists. | **Not planned: the owner's decision is that AI help stays outside the game for now.** A built-in assistant remains a possible later offering of the official server (`portable-characters.md`, Decision 8) and needs its own spec |

**The in-app route is the only one the app has.** "Paste from an AI" needs no
key and calls no model: the screen shows a
**Copy instructions** button that puts the schema, a short written brief (one
page, in the repo's own words: what the vocabulary is, the loop above, "if you
cannot express it, use a manual step and say what the DM does") and the user's
kind of entry on the clipboard; the user pastes that into any model and pastes
back what it makes; the screen lints it, reads it and asks for the approval.
Everything on the user's side is the client; nothing is sent anywhere by the app.

**Security of the AI route.** The model's output is untrusted data like any
other pack: budget, strict lint, no function, escaped text. A prompt injection
in the model's input can change what the model writes, but cannot make the
output do more than the closed vocabulary allows, and the reading shows what
it does. A `text` or `manual` step written by a model is shown as a quoted
author's line, never as the app's own voice, and is capped in length.

**Cost.** The brief is a document (`docs/homebrew-ai.md` in a later pull
request) that must be kept current with the vocabulary; a test makes the
schema export and the brief's vocabulary list agree.

### Decision 9: what is cheap now, what is a stretch, and what needs the engine

| Item | Size | Why |
|---|---|---|
| Export `lintEntry` per kind, budget and strict mode | Small | Code exists, needs exporting and a key list |
| `shapes.js` and `schemaOf` | Medium | The shape data is new; tests against the SRD keep it honest |
| `readEntry` for spells, then monsters, items, feats, objects | Medium, per kind | Templates and golden tests |
| Scoped registry, pack message, table record, `state.packs` | Medium to large | The singleton problem and a state version |
| Pack manager screen (review readings, tiers, add, remove) | Medium | Uses the reader |
| `dryRun` | Small to medium | Uses `newGame`, `apply` and the overlay |
| The builder, spells | Large | Many cards; sliced |
| The builder, monsters, items, feats, objects | Large each | Same pattern |
| Paste-from-AI screen with Copy instructions | Small once the three functions exist | |
| CLI | Small | Thin over the functions |
| Tool server (stdio) | Small to medium (stretch) | Needs care and tests |
| In-app model call | Not planned (outside the game for now) | Keys, privacy, cost; a later offering of the official server, if ever |
| **Homebrew subclasses of SRD classes** | Large; engine | `derive`, `validate`, `lintClass`, `classOf`, the build screen and the importer assume one subclass per class |
| **Homebrew species and backgrounds** | Large; engine | Species: built (`docs/specs/species.md`, SP1 the kind and the sheet's field, SP7 the kind in a table's pack). Backgrounds: no such content kind and no sheet field |
| **New conditions or damage types** | Large; engine | The closed lists are read in many places |
| **Pack-declared table rules** (Decision 8 of `rules-expansion.md`) | Medium to large; engine | Rule points read an option; none does |
| **Vocabulary growth** for what makes spells manual: a `summon` step, an AC formula in `modifier`, an "on weapon hit" trigger, an ability modifier in damage | Each an engine job with a spec amendment | Not decided here; the 208-spell gap is the evidence of where the weight is |

Vocabulary growth is how the gap closes for *every* table at once, SRD
spells included, and it is better value than any homebrew-only feature. This
spec does not schedule it; it names the groups so the milestone
"More of the SRD plays by the rules" (ROADMAP 5) can order them.

## What the engine, server and rules must add

| # | Addition | Kind | Who may send | Touches | State version |
|---|---|---|---|---|---|
| H1 | `budget(pack)`, `HOMEBREW_LIMITS`, strict mode, `lintEntry` per kind | rules | n/a | `content/schema.js`, `tests` | no |
| H2 | `shapes.js`, `schemaOf` | rules | n/a | `content/shapes.js` (new), `tests` | no |
| H3 | `readEntry` | rules | n/a | `content/reader.js` (new), `tests` | no |
| H4 | `registry.js`: `overlayOf(packs)`, `using(overlay, fn)`; `loadPack` | rules | n/a | `content/registry.js` (new), `content/index.js` (export the builders), `tests` | no |
| H5 | `state.packs` and the action `setPacks` | state, action | DM (the server composes it) | `engine/dm.js`, `migrate.js`, `tests` | 23 to 24 (corrected in #380: the state was at 23 when this was read) |
| H6 | Message `pack` (add, update, remove; DM only), the table record, the filtered view `packs`, the export, limits | server | DM | `tables.js`, `index.js`, `limits.js`, `packages/server/README.md`, `view.js` (nothing for players but the filtered message) | no |
| H7 | `dryRun` | rules | n/a | `content/dryrun.js` (new), `tests` | no |
| H8 | Compatibility kinds for homebrew: ids and hashes, and for a bundled piece that passes the gate its reading and the DM's Allow or Deny, **piece by piece with links between pieces** (amended 20 November: the kind test and the own-ness test of Decision 4, `HOMEBREW_CARRY`); nothing enters the table without the DM's Allow | rules | DM (Allow) | `compat.js` (portable-characters P2), `content/schema.js` (`HOMEBREW_CARRY`, bundle keys) | no |
| H9 | The **guest store** (`origin: character`, apart from the table's four packs; companions marked with their master), pack `enabled` flag, the join reply's homebrew count, the operator's `HEXTABLE_CONTACT` and pack delete | server | DM; operator | `tables.js`, `index.js`, `ops` script, `packages/server/README.md`, `client` About | no (the `enabled` flag is in `table.packs`, not the state) |

## Tasks

Ordered so each stage is useful alone. Models and lanes as in
`portable-characters.md`. Every task runs `npm test`, `npm run content` and
`npm run build`.

| # | Task | Lane | Model | Touches | Done when |
|---|---|---|---|---|---|
| B1 | **Budget, strict mode, `lintEntry`.** H1. Export the per-kind linters, add the iterative budget, the key lists, the `hb-` prefix rule, the `checked: false` rule. | engine | Opus | `content/schema.js`, `packages/rules/test/homebrew-lint.test.js` | `lintPack` on the SRD pack is unchanged and passes strict mode; a pack with a 10,000-deep nested `onHit` is refused in bounded time with no stack overflow; an entry with an extra key, a function, a `__proto__` key, an SRD id, or an id without its pack prefix is refused with a plain sentence; every limit has a test at, and one past, its value; `HOMEBREW_CARRY` (Decision 4) holds the file, bundle, entry-count, problem-count and guest-store numbers, each tested at and one past its value (amended 20 November). |
| B2 | **Shapes and the schema export.** H2, with `hb schema <kind>` in the CLI as the first user. | engine | Opus | `content/shapes.js`, `scripts/hb.mjs` (new), `tests` | Every SRD entry of every kind validates against its `schemaOf`; a mutated SRD entry (a bad enum, a missing required field) fails the schema or the linter; the schema's `$comment` says it is structural; `node scripts/hb.mjs schema spell` prints valid JSON Schema. |
| B3 | **The reader, spells.** H3 for spells, golden sentences for every step, area, hook and duration; the "does not" lines for `manual`; the numbers list; the author's text beside it. | engine | Opus | `content/reader.js`, `tests` | For every one of the 45 auto SRD spells the reading is non-empty and its numbers equal the entry's; a golden reading for an invented example matches the one in Decision 6 (written for this project); a changed template changes a golden file; the reader never prints a publisher or product name; for a manual spell it prints the `manual` text in quotes and says "the DM does this". |
| B4 | **The registry.** H4: `overlayOf`, `using`, cached profiles. | engine | Opus | `content/registry.js`, `content/index.js`, `tests` | A homebrew spell cast in a test game runs its steps; two overlays called in turn never leak ids; a throw inside `using` restores the lookups; an overlay with an SRD id is refused; `CONTENT` and `SPELLS` are the same objects as before when no overlay is installed. |
| B5 | **Packs on a table, state and server.** H5 and H6: `state.packs`, migration, `setPacks`, the `pack` message, storage, limits, the export, and the filtered `packs` message. | engine, server | Opus | `engine/dm.js`, `migrate.js`, `tables.js`, `index.js`, `limits.js`, `view.js` (only if the filter lives there), `packages/server/README.md`, `tests` | A DM adds a lint-clean pack and members get the filtered `packs`; a player cannot send `pack`, and a guest piece is added only by the DM's Allow, into the guest store (its own ceiling, not one of the four packs; a companion is marked with its master, is not offered as a table monster and cannot be spawned); a pack that fails strict lint changes nothing and the sentences are returned; removing a pack in use is refused with what blocks it; a restart keeps the packs; the export has them; a player's messages hold no homebrew monster text (the hidden-information test). State migrates 23 to 24. |
| B6 | **The dry run.** H7. | engine | Opus | `content/dryrun.js`, `tests` | A seeded dry run of an invented spell twice gives byte-identical output; it touches no state outside its own game; a monster entry fights a pregenerated character for one round and returns the events. |
| B7 | **Pack manager, client.** For the DM only: upload a file, the review (every entry's reading and tier, counts by tier, the licence text), add, update, remove; the player's side receiving packs. | client | Sonnet | `index.html`, `style.css`, `packmanager.js` (new), `tablecontrols.js`, `transport.js` (message pass-through), `app.js` (install the filtered overlay), `tests` | At both sizes a DM uploads a pack file and sees a reading for each entry; a bad file shows the linter's sentences; a player at the table sees a homebrew spell on a sheet and in the spell list, and no monster. |
| B8 | **Compatibility, homebrew kinds.** H8 and the review rows; needs B1, B3 and B5. | engine, client | Opus then Sonnet | `compat.js`, `reviewchar.js` | A character file naming a homebrew spell the table lacks shows "not in this table's rules" with its reading and Deny pre-selected; with Deny the character is accepted without it, stands in or is refused, and nothing is added to the table; with Allow the piece enters as a guest pack and plays; a bundle entry that fails the gate (depth bomb, function, unknown key, bad hash, SRD id) has no reading and no Allow; the same id with another hash shows the table's reading and says the table's version plays; a matching id and hash shows nothing; a bundle of 49 entries or over 96 KB is refused; a `monsters`, `objects`, `rules` or `packs` key in a bundle is refused with "that belongs in a table pack"; an entry nothing of the character names is refused with "not part of this character"; a `companions` entry the sheet or a carried spell names is read and may be allowed; the review lists each piece with its own Deny (default) or Allow, links a piece to the one it needs, and "Allow all of this character's pieces" only sets the screen; a declined piece is removed from the playing copy, the character plays without it, the player's file keeps its bundle and the name in `parked`, and no `manual` stub is made (amended 20 November). |
| B15 | **Operator controls and the lobby line.** H9: take-down contact in About, the operator's pack delete, the pack `enabled` flag, the table's Homebrew setting, and "This table uses homebrew: N packs" before approval. | server, client | Opus then Sonnet | `tables.js`, `index.js`, `ops` script, `packages/server/README.md`, `index.html`, `lobby` screens, `tests` | A pending member's join reply holds the pack count and no name; the operator's delete removes the packs and the table is told; a disabled pack is absent to the engine; About shows the contact or says there is none. |
| B9 | **Builder, spells, slice one.** Basics, target, effect cards for save, attack, damage, heal, condition, the "by hand" card, the live reading and lint, the tier banner; Save to a pack of the table (a new one is offered). | client | Sonnet | `homebrew.js` (new), `style.css`, `index.html`, `tests` | At 390 x 844 a person builds "Ember Burst" without typing JSON, sees the reading of Decision 6, sees the banner "The engine plays all of this", and saves; a deliberate error (dice "x") shows the linter's sentence under the field and blocks Save. |
| B10 | **Builder, spells, slice two.** Areas, higher levels, zones and terrain, choices, modifiers; Try it (dry run). | client | Sonnet | `homebrew.js`, `tests` | Every step and field `shapes.js` lists for spells has a control; Try it shows the cast and the average of 200 seeded casts. |
| B11 | **Paste from an AI.** The Copy instructions button, the paste box, lint, reading and the approval of one `hash`; the brief. | client | Sonnet | `homebrew.js`, `aibrief.js` (new), `tests` | A pasted valid entry shows its reading and Approve; changing one character voids the approval; an invalid one lists the linter's sentences; the raw data is behind a fold. |
| B12 | **CLI.** `lint`, `read`, `dryrun`, `schema`. | engine | Sonnet | `scripts/hb.mjs`, `tests` | Each prints plain output and exits nonzero on problems; no dependency. |
| B13 | **Monsters, items, feats, objects: reader and builder.** One kind per pull request. | engine, client | Opus then Sonnet | as above | As B3 and B9 for each kind. |
| B14 | **Stretch: the tool server.** | engine | Sonnet | `scripts/hb-mcp.mjs`, `tests` | A scripted client lists the four tools, calls `lintEntry` and `readEntry`, and gets the CLI's answers. |

B1 to B4 are independent of the client and the server and can run in parallel
after B1's key lists are agreed with B2; B5 needs B1 and B4; B7 needs B5 and
B3; B9 needs B2 and B3; B10 needs B6; B11 needs B3 and B9.

## Security and hidden-information review points

1. **A pack is untrusted input.** Budget first (iterative, bounded), then
   strict lint; a client-side lint is advice. A DM's pack is as untrusted as a
   player's: the DM is trusted with the table, not with the server.
2. **Recursion.** `lintSteps`, `walkSteps` and `effects.js` `walk` recurse.
   The budget's depth limit protects them; a test feeds a depth-bomb to
   `lintPack`, the reader, `schemaOf` validation, `dryRun` and the overlay builder.
3. **Unknown fields.** Strict mode refuses them; without it a field could be
   copied into every creature (`runtimeAction`) and sent to players. A test
   asserts strict mode's key lists cover every SRD entry's keys.
4. **Prototype pollution.** No `__proto__`, `constructor` or `prototype` key in
   any pack; the overlay builder copies into objects made with
   `Object.create(null)` or `Object.hasOwn`-guarded maps.
5. **Shadowing.** The `hb-<pack>-` prefix and the overlay's refusal of an SRD
   id; a test tries to add a pack whose id is `fire-bolt`.
6. **The scoped registry is a hidden global.** Every entry point that reads
   content for a table is wrapped; a test calls the server's `act`, `sync`,
   `history` and `export` paths for two tables with different packs in an
   interleaved order. Anything that reads content *outside* a wrapper sees only
   the SRD, and the failure is a missing id, not another table's entry.
7. **Players and monsters.** Homebrew monsters are never in a message to a
   player: not in `packs`, not in `history`, not in `export` for a player (there
   is none), not in an error sentence. The test greps every message a player
   receives across a fight.
8. **Text is data.** `text`, names and `manual` step text are shown with `esc`
   in the app; none is ever inserted as HTML, a link or an image; control
   characters are refused; the budget caps lengths. A name with `<script>`
   shows as text.
9. **Abuse of hosting.** The public server stores user text. Limits (4 packs
   per table, 256 KB each) bound it; there is no public lint or dry-run
   endpoint (a CPU target); `pack` uploads are in the per-connection message
   bucket and a new per-address limit beside `allowUpload` in `limits.js`.
   The owner wants a take-down contact in About and a way for the operator to
   delete a table's packs (Decision 3, Operator controls).
10. **Licence and attribution.** The author's `license` and `attribution` are
    shown, never checked; the repo never receives a pack. A homebrew entry's
    `source` says `homebrew:`, so no part of the app claims it is SRD content.
11. **The AI route.** A model is not trusted: its output goes through the same
    gate; the user approves a reading generated by our code for one `hash`. The
    brief tells a model never to claim an entry is checked. No key, no
    network call and no user text leaves the device from the in-app route.
12. **Dry run isolation.** It runs a throw-away game, with a seed, on a copy; a
    test asserts it does not read or write `hextable.solo` or any table.
13. **Undo.** Adding or removing a pack is not undoable by the DM's undo (it is
    not game state); it is its own message and the DM is told so in the pack
    manager. The state keeps `packs` ids, and an undo that would remove a pack's
    id from the state while the table still has the pack is refused by
    `setPacks` being outside the undo set (`undoable` in `history.js`).
14. **Characters and homebrew (amended 15 November, rewritten 20 November).** A character file may carry a
    `homebrew.bundle` of at most 48 entries and 96 KB inside a 192 KB file, and it is hostile input. Each entry goes
    through the budget, strict lint, the hash check, the kind test and the own-ness test before anything is read;
    failing entries are absent, with a sentence for the DM. A test offers files with a depth bomb, a function, a
    `__proto__` key, an SRD id, a wrong hash, a `monsters` key, an `objects` key, a monster under `companions` that
    nothing of the character names, 49 entries and 97 KB, and asserts each is refused in bounded time and that nothing
    of any of them enters a pack, the guest store, the state, the overlay or any message to another player. A `pack`
    message from a player is refused.
15. **The DM's reading is generated from linted data.** `readEntry` is called only
    on an entry the gate passed, and its sentences and numbers come from the
    data, never from free text in the file; free text appears only beside the
    reading, labelled, escaped and capped. A test gives an entry whose `text` says
    "harmless" and whose damage is 10d10, and asserts the reading says 10d10 and
    does not say "harmless" in its own sentences. Allow is a DM action on one
    piece (the "Allow all" button only fills the screen); with no DM answer the
    default is Deny and the character plays without it. Denied pieces and bundles never reach another player, and an
    allowed piece reaches players as any pack's entries do, a companion only its master.
16. **The join reply.** A pending member is told the number of packs and
    nothing of their content; a test asserts no entry id, name or text is in
    anything sent to a member who is not yet approved.
17. **Kinds and ownership (added 20 November).** The kind of a carried piece is the bundle key and the linter's finding,
    never the file's claim; a piece must be named by the character's sheet or by another passed piece. A test carries
    a table monster as a "companion" the sheet does not name, an object, a condition-like entry and a step the schema
    marks table-wide (when one exists) and asserts each is refused. A guest companion cannot be spawned by the DM's
    tools, is not in the monster lists, and is sent to its master only; a test greps every other player's messages
    for its text. A declined piece leaves nothing in the table's state, the guest store or the log beyond one DM-only
    line, and the player's file keeps its bundle.

## Build notes: B4, the registry (#379)

What was settled while building `content/registry.js`:

- **In place, as `docs/PATH-TO-0.2.md` recommends.** `using(overlay, fn)` adds the overlay's ids into the same
  objects every read site uses and deletes them in a `finally`. Which objects, and how each value is made from an
  entry, is one list in `content/index.js`, `HOMEBREW_LOOKUPS` (spells: `CONTENT.spells`, `SPELLS`; monsters:
  `CONTENT.monsters`, `MONSTERS`, `MONSTER_ACTIONS`; items, feats, objects, weapons, armour: `CONTENT.<kind>`).
  A test fails on an export of `index.js` keyed by a kind's ids that the list misses.
- **`loadPack(data)`** takes the JSON text or object of Decision 1 (`format: 'hextable-pack'`, `v: 1`, the seven
  kinds and nothing else), bounds it, copies it (`structuredClone`, so no getter or function survives), lints the
  copy, checks every id is `hb-<pack id>-<kebab>` and no entry claims `checked: true`, freezes it and builds its
  lookups once (spell profiles included). It returns `{ ok, pack }` or `{ ok: false, problems }`. The caller keeps
  the loaded pack (one per pack and hash), so lint and profiles are not redone per call. B1's budget and strict lint
  plug into one marked seam.
- **`overlayOf(packs)`** sorts packs by id (two callers holding the same packs in another order build the same key
  order, so replays agree) and throws `PackError` on a pack twice or an id already in the lookups.
- **Nesting:** the same overlay again is a no-op; a different overlay while one is installed is refused.
  **Async:** an async or generator `fn` is refused before it runs; a returned promise is refused after the ids are
  taken out. A key written into a lookup during the call is reported.
- **Caches.** Every module-level cache in the rules package was read. Keyed by state or map objects and holding
  nothing from content: `space.js` `regionIndex`, `grid.js` `offsets`, `world.js` `ROUTES`, vision.js `sets`. Built
  from content once at load, SRD only for ever (an overlay is never installed while a module loads, since `using` is
  synchronous and module evaluation is not): the six name maps of `import-fgxml.js`. **Poisonable:** `walls.js`
  `barriers` and the caches keyed on its signature (DEBT P31): an answer from outside the overlay is given back
  inside it. A test pins it.
- **Load-time reads:** `content-reads.test.js` scans the rules, client and server code and fails on a new line that
  reads `CONTENT`, `SPELLS`, `MONSTERS`, `MONSTER_ACTIONS` or `PREGENS` outside any function; the eight known lines
  are listed.

## Build notes: B3, the reader for spells (#382)

What was settled while building `content/reader.js`:

- **The reading is read from the engine, not from the linter.** Each sentence was written against what
  `effects.js` `run`, `engine/casting.js` (the cast handler), `rolls.js` (`condition`, `modifier`, `boundEffect`),
  `durations.js` and `zones.js` do with a field, and the reading says so where that is not what the field seems to
  promise. Found that way, and said in the reading (and in `docs/DEBT.md`, T32): a spell area's `types` is applied to
  no one; `fall: "surface"` deals no damage; with `half` and failure steps, success steps never run and a success runs
  the failure steps at half (damage halved, nothing else); a modifier in a spell that does not last is the DM's; a
  condition's ending is kept only if the spell makes a lasting effect (an instant one makes one only for a step that
  ends on a turn or a save, so `ends: { on: "damaged" }` alone is dropped); `set`, `reveal` of an object, `resource`
  and a `counter` outside a reaction to a cast go to the DM; a step `when` tag the judge has no test for
  (`long.range`; `target.seesSource` is judged since #1566) asks the DM each time, and a modifier that needs one never applies.
- **Shape of the answer.** `{ kind, title, tier, lines, doesNot, numbers, text, problems, hash }`. Decision 6 named
  the first six and `hash`; `text` is the author's description, capped and on its own; `problems` is what the reader
  could not read (wrong types, unknown keys, too big). It is empty for every SRD spell. Nested steps are indented two
  spaces a level in `lines`. Ember Burst reads with Decision 6's six sentences in order, with lines for components,
  spell lists, sorting, placement, the shared roll and the DC between them.
- **`numbers`** is `{ at, value, unit }`, `at` a path into the entry (`effects.0.onFail.0.damage`); the character
  levels that key `higher.level` and `higher.targets` are `higher.level.5:key`. A test finds every number in each SRD
  spell without the reader and requires the two lists equal, and each number (but a 1 or a cantrip's level 0) to be
  said in the lines.
- **Bounded.** The input is first copied once inside a `try`: own string keys only, no `__proto__`, `constructor` or
  `prototype`, no function, depth 24, 5,000 nodes, strings 4,000 characters; past the depth or node limit the
  answer is one line and `hash: null`. Author text is cleaned of control characters and capped (title 80, a quoted
  manual step 600, `text` 2,000), and `lines` stop at 400. `hash` is SHA-256 of the copy's canonical JSON (keys
  sorted), done in the module (the rules package runs in the browser, so no `crypto` import).
- **Words for every list.** The reader exports one table of words per closed list (`STEP_SENTENCES`, `AREA_WORDS`,
  `HOOK_WORDS`, `OP_WORDS`, `TAG_WORDS`, ...); a test holds each equal to its list in `schema.js`, so a new step,
  branch, shape, hook, op, tag, trigger or casting time fails until it has words. `ends.on` and `zone.on` are written
  inline in `schema.js`; the test reads the source for them. Golden text for 32 invented spells, which together use
  every step, branch, shape, hook, op, tag, ending, zone trigger and casting time, is in
  `packages/rules/test/reader-golden.txt` (`READER_GOLDEN=update` regenerates it).
- **Not read:** the `source` string (a homebrew one is the author's), so no publisher or product name can come from
  the reader's own words. Only spells: `readEntry` answers other kinds with one line saying so (B13).

### Fixes after the reader found them (#416, DEBT T32 and T33)

Four shapes that the linter passes and the engine did less with, each closed or handed to the DM in words; the reader's
readings were changed with them (golden text regenerated).

- **A spell area's `types`** is applied in `aimArea` (`engine/world.js`), for a spell's cast and a monster action alike:
  of the creatures the area catches, only those of the listed types are affected (nobody, if none). A zone (a lasting
  area) is not filtered when a creature enters it or starts or ends a turn there: the reading says so and hands that to
  the DM. A homebrew pack cannot carry `area.types` today: the budget in `content/schema.js` sets no length for the list
  (no SRD spell uses it either), so the tests install the spell as `effects.test.js` does.
- **A summon on spaces keeps its bond's `range`** (also on a reform): Animate Objects' command beyond 500 ft is refused.
  An object the DM adds by hand has no range, and Animate Objects' text says the DM keeps to 500 ft for those.
- **`fall: "surface"`** means what `maps-and-objects.md` says of `fall` ("the target drops ... to the next surface, and
  takes falling damage"): the creature goes down to the surface under it and takes 1d6 for each 10 ft of the drop (up
  to 20d6), Prone if hurt; a creature already on a surface does not fall (a `note`); one riding or ridden, or with no
  surface under it, is the DM's (a `manual` event).
- **Endings in an instant spell.** `ends: { on: "damaged" }` now makes the effect that holds it (`boundEffect`). Once an
  instant spell has such an effect, a condition or modifier that names no `ends` is kept off it, as it always was in a
  spell with no effect: the condition stays with the usual "Nothing ends it yet: the DM removes it", and the modifier is
  handed to the DM to apply and end. A modifier with `uses` still ends by use. The SRD pack has no such spell; Charm
  Person and Charm Monster (`ends: { on: "damaged", by: "source" }`) last an hour, so they were never instant and work
  as before.

## Build notes: B1, the budget, strict mode and `lintEntry` (#380)

What was settled while building it (`content/schema.js`, the end of the file; tests in
`packages/rules/test/homebrew-lint.test.js`):

- **`budget(doc, limits?)`** is one walk with its own stack. It counts the UTF-8 bytes of the document as
  `JSON.stringify` would write them (exact: a test holds it to `JSON.stringify` for all 836 SRD entries of the seven
  kinds), stops descending at the first container past the depth limit, and stops walking once the pack is over its
  bytes, so its time is bounded by the limits whatever the input (a 10,000-deep `onHit`, 100,000 nested lists, a cycle,
  a list of a million strings). It also refuses what is not plain data (a function, a bigint, a `Date`, an object with
  another prototype, a number JSON cannot hold), the keys `__proto__`, `constructor` and `prototype`, and control
  characters (C0 but tab and new line, DEL, C1) in any string or key. Which limit a string has goes by its key: `name`
  60 letters, `text` and a `manual` step's text 1,500, every other string and every key 200. Letters are code points.
  Step depth counts the lists under `effects` and the seven branches; steps per entry count every step in them.
  The depth of the whole document counts the document as level 1, a kind's list 2, an entry 3.
- **`HOMEBREW_LIMITS`** holds the owner's numbers. `budgetTable(packs)` checks the 4 packs a table may have (for B5);
  `budgetEntry(kind, entry)` measures one entry as it sits in a pack (for `lintEntry` and B8's bundles). "Numbers: whole
  numbers in the ranges the linter already uses" stays the linter's: the budget adds no number limit of its own.
  The SRD's largest entry is 4,648 bytes (the vampire), its longest text 1,361 letters, its longest name 41 letters,
  its longest other string 82, its most steps in one entry 14, its deepest steps 3 and its deepest entry 12 levels.
- **Strict mode** is `lintPack(doc, { strict: true, srd? })` and `lintEntry(kind, entry, { pack, srd? })` (strict by
  default). It runs the budget first and returns only its sentences if it fails; then the kind's own linter; then the
  closed key lists (`SHAPES` and `STEP_KEYS`: every object of an entry, each step by its kind, a step's branches, the
  modifiers, targets and steps found inside grants); then the homebrew rules: an id `hb-<pack id>-<kebab>` (an id that
  is an SRD id is named as one when `srd` is given), `source: "homebrew:<pack id>"` (Decision 1; the issue did not
  list it, the spec does), `checked: false`; and the pack document's own keys and header. A few fields the SRD linter
  leaves unchecked because the SRD's are known good get a value check in strict mode only: a save's `half`, a move's
  `largest`, an area's `height`, a monster's `hover`, equipment's `weight`, `cost`, `ammo` and
  `twoHandedUnlessMounted`. `lintPack(doc, { keys: true })` is the key lists alone: the SRD pack passes it, and a test
  runs every SRD entry of the seven kinds through it, so the lists are never stricter than the vocabulary. B2's
  `shapes.js` should take these lists over (Decision 6) rather than write new ones.
- **`lintEntry`** checks one entry only; what `lintPack` checks across a pack (duplicate ids, what a summon step names,
  a class's spells) is not done for one entry. For items, `ctx.weapons`, `ctx.armour` and `ctx.spells` give the ids it
  may name; left out, any id is taken (as `lintPack` does today for an item linted with no pack). The other kinds
  (classes, summons, conditions) can be linted with `strict: false`; strict, they are refused as not homebrew.
- **The registry's seam** (part C of #380) now calls `budget` and `lintPack(..., { strict: true, srd })`, with the SRD
  ids read from `HOMEBREW_LOOKUPS`; the interim guard is gone. A pack sent as JSON text is parsed before the budget
  sees it (V8's `JSON.parse` takes 50,000-deep text without overflowing; a test feeds it); its length is bounded by
  the server's message limit, which B5 must keep at or under `HOMEBREW_LIMITS.packBytes` plus a margin.
- **The cache of `barriers(map)`** (part B, DEBT P31): its signature now holds a number for each def object (none
  outside an overlay), so no cached answer crosses an overlay or outlives a changed def. B5 and B7 no longer need to
  avoid reading a map outside its overlay for the caches' sake.

### Fix round 1 of #389 (the independent review)

- **Numbers (B1).** `HOMEBREW_RANGES` (beside `HOMEBREW_LIMITS` in `content/schema.js`) gives every numeric field a
  whole-number range, found by the name of the object that holds the number and its key (`area.size`, `step.times`,
  `speed.*`); a number with no range is refused. Ceilings are about twice the SRD's largest (`area.size` 1,000, `range`
  10,560,000, `step.times` 10, hit points 1,400); `HOMEBREW_DICE` (50 dice, 100 sides, 140 flat), `HOMEBREW_DURATIONS`
  and `HOMEBREW_COST` bound the strings. A test computes the SRD's maxima and holds every SRD entry inside, and fails
  for a numeric field of `HOMEBREW_TYPES` with no range. Only `cr` (eighths) and weights (sixteenths) may be fractions.
  A pack at every ceiling loads, and a cast of its worst spell takes about 0.1 s. The engine itself still trusts the
  numbers it is handed (DEBT T35).
- **Types (M2).** `HOMEBREW_TYPES` gives every field of every shape its type; a wrong type is a plain sentence and the
  kind's own linter is not run on it. A feature's `grants` are typed only at their top (the grants linter does the
  rest, with a fallback range of -100 to 100 for its numbers).
- **Never throws (L2).** `lintEntry` and strict `lintPack` return sentences for any input; the structure pass runs
  before the kind's linter, and a last `try` turns anything left into a sentence.
- **Lists and text (L1, L3).** A list is measured (two bytes an element) before it is walked and a list with gaps is
  refused. Control characters (a line break only in `text` and `dmNotes`), bidirectional, zero-width, tag and separator
  characters and lone surrogates are refused in every string and key. A name equal to an SRD name of the same kind,
  after NFKC, case folding, collapsed spaces and a small table of Cyrillic and Greek look-alikes, is refused. Other
  look-alike scripts are not caught.
- **The registry (M1, L4, L5).** `overlayOf` refuses an entry id held by two packs, a pack id that is a dash-prefix of
  another's, and more than 4 packs. `using` takes out any key `fn` added to a lookup (it still throws) and does not
  mind an overlay entry `fn` deleted. `useSrdReference` (called by `registry.js`) lets strict `lintPack` and `lintEntry`
  refuse the SRD pack id, ids and names with nothing passed; without the registry loaded only the pack id `srd52` is
  refused. Nine SRD entries still do not convert to homebrew, as before (the eight mounts and Contact Other Plane).
- **`barriers()`**: 5,000 warm calls with 300 objects took about 44 us each against 39 us on main (about 15 % more).

### Fix round 2 of #389

- **The ceilings add up (work).** `HOMEBREW_LENGTHS` gives every list a length ceiling (steps in a list 20, actions 10,
  traits 20, reactions 4, Multiattack entries 6, ...), found like the number ranges; a list with none is refused, and a test
  walks the SRD and the type table. `workOf(kind, entry)` counts the worst-case steps of one use (every branch, a damage
  step `times` over, a cast's or action's steps once for each creature it reaches: its chosen creatures or count, or the
  table's 30 for an area; a monster's worst action or Multiattack, entries times counts); `HOMEBREW_WORK` limits it to 600
  steps (an area spell may hold 20 steps of work; #398 raised it from 240, which refused an ordinary save, half-damage and
  condition spell) and a Multiattack to 14 attacks. SRD maxima: 120 steps (Hypnotic Pattern on 30 creatures; the planetar's
  Multiattack), 7 attacks (the marilith), 1 reaction, 5 actions (behir), 10 traits (the vampire); the attack, reaction, action
  and trait ceilings are about twice those, but the steps ceiling is a measured one: a test builds the heaviest accepted cast
  and monster turn at a table of 30 and holds each under a second and 1 MB.
  At 600 steps the heaviest accepted cast at a table of 30 took about 0.09 s and 728 KB added to the state (123 events,
  730 KB); the heaviest accepted monster turn (14 attacks of 42 steps) about 15 ms and 205 KB (#398; before, about 0.1 s and
  276 KB of events, and 12 ms and 79 KB). The test asserts work and bytes (under 1 MB) and time only loosely (under 5 s).
- **Names.** In strict mode a `name` and a pack name are Latin-script only (see DEBT T39); `text` and `dmNotes` may hold
  any visible script but no control, bidi, zero-width, tag, filler (U+3164, U+115F, U+1160, U+FFA0, U+2800, U+FFFC) or
  variation-selector character. SRD look-alikes are compared after NFKD, with marks removed, case folded and only letters
  and digits kept ("Fire-ball", "Fire_ball", "Fireball" are one name).
- **`using`** compares each lookup with the snapshot taken on entry and puts back every key and value in the original
  order, so a delete plus an add leaves nothing behind (it still throws).
- **Prices** are converted to gold pieces (CP 1/100, SP 1/10, EP 1/2, GP 1, PP 10) and capped at 3,000 GP, twice the
  SRD's dearest (plate armour, 1,500 GP); a price written with a thousands comma is now read (plate armour converts).

## Build notes: B5 first half, `state.packs`, `setPacks` and the hash (#390)

What was settled while building the rules side (`content/packs.js`, `migrate.js`, `engine/dm.js`; tests in
`packages/rules/test/packs-state.test.js`):

- **`state.packs`** is `[{ id, version, hash }]`, ids, versions and hashes only. State version 24; the migration gives a
  state saved before `packs: []`, keeps a whole list (as a copy) and drops one that is not whole. A state that is already
  at version 24 and has no `packs` at all is left alone, as a state saved by a build between the bump and `newGame` setting
  the field cannot exist; `newGame` now gives `packs: []`, so the allowance only keeps `migrate` idempotent on a hand-built state.
- **`setPacks { packs }`**: DM only; the whole list is checked by `packsProblem` before anything is written and the state
  gets a clean copy. A pack is exactly `id` (the pack id pattern, at most 60 letters), `version` (whole, 1 or more) and
  `hash` (64 lowercase hex); no other key, so no pack data can be stored; at most `HOMEBREW_LIMITS.packs`; no id twice. The
  order given is kept. It leaves no event; it is one undo step like any DM action, labelled "The table's homebrew packs were set" for the DM and not shown to players (`shown: null`).
- **`hashOf(pack)`** is SHA-256 of `canonical(pack)` (keys sorted by code unit at every depth, no whitespace, lists in order,
  an undefined value left out as JSON leaves it; a function, NaN or a non-plain object is refused). The SHA-256 is pure
  JavaScript (`sha256`), tested against the FIPS vectors, including the million "a", and against `node:crypto` in the test
  file only. What the server hashes is the pack document as stored; `canonical` is recursive, for a document that passed the budget.
- **`packsMatch(statePacks, installed)`**: both are lists of `{ id, version, hash }` (the installed ones with data left
  out; `overlayOf` returns only ids, so the server builds this list from what it holds). True, or one sentence naming the first
  difference (a pack missing, its version, its hash, then an installed pack the game does not name). Order does not matter.
- **What a player is sent.** `playerView` builds its answer field by field and has no `packs`, so a player's view holds none
  (a test pins it, with a pack id and a hash that must not appear anywhere in it); the DM's `view` is the whole state and has
  them. The members' pack id, name and version of Decision 5 are the server's filtered `packs` message (second half of B5),
  not part of the state view. `view.js` was not changed.
## Build notes: B6 and the first half of B12, the dry run, the CLI and the sample pack (#388)

What was settled while building `content/dryrun.js`, `scripts/hb.mjs` and `packages/rules/test/fixtures/sample-pack.json`:

- **`dryRun(kind, entry, { seed, pack, slot, level, runs })`**, spells only (`kind` `"spell"` or `"spells"`; another kind is
  refused with a sentence until B13). It returns `{ ok: false, problems }` for anything the registry's `loadPack` refuses (the budget,
  strict lint, ids, the work ceiling) and for bad options (seed 0 to 2^31 - 1, level 1 to 20, slot 1 to 9, runs 1 to 200); nothing
  runs then and there is no `events`. Otherwise `{ ok: true, ran, id, name, tier, seed, level, slot, events, truncated?, summary, repeated }`.
  `events` are the raw events of the first cast in table order (at most `DRYRUN_LIMITS.shown`, 400); the client words them. `summary` is
  `{ text, lines, targets, handedToDM, ... }`, a plain account in this module's own words. `dryRunPack(pack, opts)` does every spell of a
  pack. A lone entry is tried in a one-entry pack named from its `source`; pass the whole pack as `pack` for a spell that names the
  pack's monsters.
- **The game.** `newGame(seed)`, foes removed, the ground within 12 hexes made plain grass, `autoEngage` off, the pregenerated wizard
  at the middle with slots 1 to 9, a fight started and the wizard's turn reached. Creature spells get goblin warrior dummies (25 Hit
  Points) at a range that fits, or, for a healing or other kind spell, the three other starter characters at half health. Area spells get
  a spread of dummies for each shape (two friends and up to eight foes, some outside the area). A self spell gets nobody; a teleport gets
  a place to go. One foe always stands far off so the fight goes on. Direct writes to that game (tiles, slots, level, Hit Points, a
  dummy's Hit Points) are the setup of a game that is thrown away; everything the spell does goes through `apply()`.
- **Pure and isolated.** The whole run, summary included, is one synchronous `using(overlayOf([pack]), ...)`; after it the lookups
  have their keys as before and `installed()` is null. A test keeps a second game alive beside it and compares its JSON before and
  after. Same seed, byte-identical output (a test runs all the sample spells twice).
- **The repeats.** The first cast uses `seed`, the next `seed + 1` and so on, up to `runs` (200). Two ceilings, both in
  `DRYRUN_LIMITS`: `work` (10,000; a cast counts 5 for building the game plus the larger of its `workOf` steps and the events of the
  first cast) and `events` (20,000 in all). When either stops the repeats, `repeated.stopped` is a sentence and the summary says it.
  There is no clock: the ceilings count work, so the result is the same on any machine. Average damage, damage to friends, healing,
  how often saves held and attacks hit, and in how many casts something went to the DM are counted.
- **What it does not do** is in DEBT T42: zones over time, Reaction spells (it says "did not run"), summon placement, growth of targets
  by slot, and other kinds. A cast the engine refuses comes back `ran: false` with the engine's sentence.
- **The CLI.** `node scripts/hb.mjs lint|read|dryrun <file> [--seed n] [--level n] [--slot n] [--runs n] [--events]` (`npm run hb -- ...`). It
  reads the one file it is given, `stat`s it first and refuses one over `HOMEBREW_LIMITS.packBytes` without opening it, then gives the
  text to `loadPack` (so the registry's checks, not copies of them, decide), then to `readEntry` or `dryRun`. Problems go to stderr as
  `problem: ...`; exit 0 well, 1 problems, 2 wrong use. `schema` is B2. A market document (`format: "hextable-market"`,
  `docs/specs/shops.md`) is not a pack: `lint` gives it to `lintMarket` with the table's content lookups instead, and `read` and `dryrun` refuse it (#937).
- **The sample pack** holds 17 invented spells (16 in #388; #398 added Ashen Pulse, the ordinary area, save, half-damage and condition shape that the old work ceiling refused), one small idea each, that between them use all 20 step kinds, all six area shapes,
  five of the seven branch lists (`onHit`, `onFail`, `blocked`, `onZero`, `onKill`; `onMiss` and `onSuccess` are not used), a
  save for half, an attack roll, a condition with a repeated save, a zone, a push, healing, growth by slot, a cantrip that grows by
  level and one manual step. A test fails if a step kind or shape stops being covered. A DM, or an AI helping one, can copy from it.
- **For the client job (B10).** `dryRun` returns raw events; the builder words them with the client's `describe` (or shows
  `summary.text`) and may show `repeated` as "average of N casts". It must call `dryRun` outside any other `using`.

## Build notes: the engine's own ceilings (#395)

The gate (`content/schema.js`) refuses heavy entries, but the engine trusts the content it is handed (DEBT T35, T40). This task
puts ceilings in the engine itself. The first step measured what the SRD pack does today; the ceilings are set from these numbers.

### What the SRD pack does today (measured before any change)

Measured with temporary counters in a copy of the rules (nothing in the repo changed): 300 seeded fights on the valley with 3 to 8
extra SRD monsters, a wizard and a cleric that know every SRD spell with 4 slots of every level and cast one each turn, and the
monsters and the rest of the party played by `aiStep`; then a static sweep that casts every SRD spell at a 9th-level slot, and uses
every non-Multiattack monster action once, at a table of about 30 creatures (the heaviest case: everything in reach).

| What one action does | SRD maximum | Where |
|---|---|---|
| effect steps run (every step, every `times` repeat of a damage step) | 106 | Sunburst, 30 creatures (monster actions: 101, Rakshasa's Baleful Command; fights: 40) |
| events written | 113 | Sunburst, 30 creatures (fights: 42) |
| dice faces rolled for damage and healing | 40 | Meteor Swarm (a spell's `higher.slot.times` is the only way to repeat a damage step; the SRD's largest `times` is 1) |
| attacks in one Multiattack | 7 | Marilith |
| cells listed for one area, before the map clips it | 30,301 | the Sphinx of Valor's 500-ft emanation (a spell's largest is 469, a 60-ft sphere; the valley holds 631 cells) |
| area layouts the AI makes for one monster step | 8 | one per foe it could aim at |
| moves the AI scores for one monster step | 1,251 | `moveOptions` of the fastest SRD monster |

### Ceilings

| Ceiling | Value | Against the SRD maximum |
|---|---|---|
| steps per action | 1,000 | 9 times |
| events per action | 1,500 | 13 times |
| dice faces per action | 1,200 | 30 times |
| attacks in one Multiattack | 20 | 2.9 times |

The rule (round 2 of #401): the engine's ceilings sit above everything the gate admits, so a pack the gate accepts is never refused at cast time. Steps 1,000 against the gate's 600 (a quarter above and more), attacks 20 against 14, dice 1,200 against the 950 of the gate's worst spell, events 1,500 against the 688 the busiest gate-sized spell writes at 30 creatures. A test builds the heaviest of each and casts or uses it at a table of 30. The gate itself does not cap the dice of a spell whose rolls are made for each target (a damage step has up to 500 dice, an attack rolls its own for each target), so a gate-legal entry can still pass 1,200 dice; closing that is the gate's (a dice estimate beside `HOMEBREW_WORK`).

### How they work

- **Areas** (`engine/world.js`, `layout`): an area over 20 cells is cut to the map's reach before its cells are listed (the map's
  bounding box, once per call), so the cost follows the map. The cells dropped were off the map, which every caller drops anyway:
  checked equal against main for 3,072 shape, size, fill, grid and aim combinations. A cube over 1,000 ft (the gate's most) is not placed by the engine: it is handed to the DM (`aimable`), as it cannot be cut to the map.
- **Work** (`effects.js`, `WORK`, `startWork`): `apply()` counts steps (each step run and each `times` repeat), dice faces rolled for
  damage and healing, and events written. Past a ceiling the action is refused with a sentence and **changes nothing**, the dice seed
  included. A refusal needs the copy of the game apply() keeps for reactions; `mayBeHeavy` (`engine/world.js`) makes apply() keep one
  for a cast or a monster action whose worst case (every branch, every creature at the table) passes a quarter of a ceiling.  Where no copy was taken (an end of turn running a zone, an object's trigger, a reaction) the
  action is stopped with a `manual` event naming what was not applied, and what it did so far stays done: it cannot be undone, and the
  engine says so instead of pretending. `engine.js` is touched only for this (`apply`).
- **Multiattack** (`engine/attacks.js`): more than 20 attacks from one Multiattack is refused before anything is spent.
- **AI** (`ai.js`, `AI_LOOK`): nothing is capped. The first version capped places and foes, and the review of #401 showed it changed what SRD monsters choose (a Ghost's cone at 40+ foes, a Solar's flight 28 hexes). What bounds the AI is the clipping of areas to the map (a round of 30 monsters with a 1,000-ft emanation: 0.5 s against 9.3 s). The worst `aiStep` measured over 50 fights of 40 to 100 creatures was 854 ms (a far-flying monster's `moveOptions`, as on main).
- A resumed action (the answer to a reaction question) that meets the ceiling closes the question and is not applied at all, with a `manual` event, so the table is never left waiting.
- The worst round built under these ceilings (30 monsters, Multiattack of 20, 560-dice hits (a crit rolls 1,120, under the ceiling), a 1,000-ft bonus emanation, 50 foes): 598 actions, 2,650 events, state +7.9 MB, 1.8 s CPU, slowest `apply` 10 ms, slowest `aiStep` 9 ms (the review's version under the first ceilings: +33.9 MB).
- Round 3: an item `use`, a feature `use` and an object `use` always take the copy (a few ms for a rare action) and are refused clean; a Multiattack made of an attack that alone is over the ceiling is refused as a whole before the action is spent. A stopped zone tick says where the turn stands ("passed to X" or "did not end") and whose part was left out, and is noted once per round per zone (the first stop; later ones this round write nothing more).
- Not done: trimming the timeline, and a ceiling per round (DEBT T35b).
- The gate's dice (#408, `HOMEBREW_WORK.dice`, `HOMEBREW_DICE`): the estimate of `workOf` also counts the dice one use can roll, as the engine counts them (damage dice for each repeat, an attack's doubled for a critical hit, a heal for each creature, damage shared by an area once, a spell at a 9th-level slot and level 20, a zone for one creature at a time: 30 when it can go off on entering, two ticks otherwise), with a ceiling of 900, three quarters of the engine's 1,200. One roll is 50 dice, 24 sides and a flat 140 (the SRD's largest are 26, 12 and 70; the sides were 100). The SRD's heaviest use by the estimate is 300 (a zone) and 54 for a cast; the engine counted 48 and 40 (Mass Healing Word, Meteor Swarm) at a table of 30. `homebrew-dice.test.js` holds the gate's steps, dice and attacks to three quarters of the engine's and uses the heaviest accepted entry of each kind at a table of 30. Zones of several spells in one action cannot be bounded by one entry.

## Build notes: B5 second half, packs on a table, the server (#391)

What was settled while building the server side (`tables.js`, `index.js`, `limits.js`; tests in `packages/server/test/packs.test.js`):

- **One wrapper.** `tables.js` imports the engine, the views, `describeStep` and `migrate` under `raw` names and calls them only in the
  `scoped engine` block, as `engine.<name>(table, ...)`, which runs `using(cacheOf(table).overlay, ...)`. Every handler except `pack` also
  runs inside `scoped`, so the nested calls are the no-op re-entry. A test reads the source and fails on a call outside the block, a raw name used outside it, an
  `engine.` call without a table, or another server file importing the rules (one known exception, DEBT T44).
- **`pack` runs outside the overlay.** It changes the packs, and `using` refuses a different overlay while one is installed. It checks
  `installed() === null`, applies `setPacks`, and only then changes `table.packs`; the cache is keyed on id, version and hash, so the next call builds the new overlay.
- **Order differs from the issue in one place:** `setPacks` is applied before the record is stored (the record is changed only if the engine accepted it), so a failure leaves both as they were.
- **The server composes `setPacks`.** An `act` of type `setPacks` is refused. After undo, redo and rewind the server sets `state.packs` back from the record, outside the undo history.
- **In use** is a walk over the state's keys and strings (not the timeline) for ids of the pack's `hb-<id>-` prefix; an update is refused if it drops an id that is in use.
- **Saved tables** are vetted at start-up with `vetPacks` (the registry's `loadPack`, the claimed id, version and hash, then `overlayOf`); a table that fails is played without its packs and the DM's `packs` message carries `problems`.
- **Fix round 1 (review of #400).** Saved packs are sanitised at load (`sanitizePacks`): any bad record or set is dropped with a reason, never
  sent, told to the DM (`dropped`) and `state.packs` is reconciled; a throwing handler is caught per message in `index.js`. A pack whose
  spell summons a homebrew creature was refused until the owner ruled (DEBT T47; allowed by #457, see its build notes). The pack budget is the table's and only its seated DM spends it.
  `packs` is only a list; the data is `packData`, once on add or update and on request. The raw frame is bounded by the DM's frame limit (1 MiB + 4 KB), the
  text of a pack at 512 KB, the pack at 256 KB by the rules' budget. An update may not drop entries (undo could bring back a creature of a dropped template).
- **Ruled by the lead (L3):** the action names of a creature a player has seen appear in events as any creature's do; this is accepted.
- **Not done:** guest packs (B8), the operator's delete and the lobby count (B15), the client (B7), an import (there is none on the server).
- **Found:** DEBT T44, T45, T46. A homebrew creature's default name and its `tpl` reach players in the state view.

## Build notes: B2, the shapes and the schema export (#2166)

`content/shapes.js` gives `shapesOf(kind)` (every shape that may nest in a kind, each field with its type, what nests
under it, its closed list, its range and whether it is required) and `schemaOf(kind)`; `schemaOf()` or `'pack'` is the
whole pack. `node scripts/hb.mjs schema <kind|pack>` prints it.

- **Keys, nesting and types are not written twice.** `shapes.js` reads them out of the linter's walk (`lintKeys`, probed
  with every known key) and `HOMEBREW_TYPES`, so a key added to `schema.js` shows up by itself.
- **Not done from Decision 6:** the strict key lists are still the ones in `schema.js`; they are not derived from
  `shapes.js` (the issue did not allow editing `schema.js`). The dependency runs the other way.
- **Written by hand in `shapes.js`** because the linter keeps them inside its functions: the required fields, the closed
  lists, and whose range a number takes. The tests hold every SRD entry to them.
- **The schema is looser than the linter** where it must be: free-form `grants` parts, the parametric tags, numbers whose
  range depends on the entry (a modifier's value), a class feature's amounts (any object), and every cross-field rule.

## Build notes: B9, the spell builder, slice one (#2172)

`packages/client/homebrew.js`, opened by **Make a spell** under Homebrew packs in the DM's tools (tests: `packages/client/test/homebrew.test.js`; its
smoke run is in the pass `homebrew-choice`, since a pass of its own needs a job in `smoke.yml`).

- **The draft is the entry.** Each control changes one field of it. A step or a field the form has no control for (a push, a modifier, a zone, a target's
  other keys: B10) is named and kept, so any spell of the table's packs can be opened, changed and saved with nothing lost.
- **The tier is worked out**, never asked: only by-hand steps is `manual`; a by-hand step anywhere, or anything `readEntry` lists for the DM, is `assist`;
  else `auto`. A spell its author called `assist` stays so while its steps earn the tier they did.
- **Problems.** The linter's sentence goes under its field by the path (or the words) the sentence carries; one with no field is shown above Save. The linter
  stops at its first kind of problem, so a copy with the named fields filled is linted again and all of them are said at once. A field left empty is marked
  only once Save is tried; Save stays pressable and goes to the first problem, saving nothing.
- **Saving** sends the whole pack: a new one (`add`), or the next version of the pack the spell is in (`update`). A new pack's licence line is "Private, for
  this table". A saved spell stays in its pack, and one spell cannot be deleted (an update may not drop entries).
- **Higher levels** came with this slice for damage, healing and targets, as Ember Burst's reading needs them. **Left for B10:** the other steps, zones and
  terrain, choices, a cylinder's height and a line's width, and Try it in the form (the pack manager has it for a saved spell).
- **Nothing is replaced unasked.** A new pack may not take the name of a pack a solo game keeps but could not load (`held`: adding its id would discard it).
  A draft whose spell was changed in the pack since it was opened cannot be saved until the DM says which to keep.
- **Drafts** are kept while the table is open and are lost with the page: nothing is saved on the device.

## Build notes: B10, the spell builder, slice two (#2193)

`packages/client/homebrewcards.js` (tests: `packages/rules/test/homebrew-builder.test.js`; the smoke run is the last step of `builder`).

- **The controls come from the shapes.** Every step and field `shapesOf('spells')` lists has one, so a new field has a control the day the linter takes it; `id`,
  `source`, `checked` and `tier` are the builder's own to set. What the draft has not got is under **More options**. Nothing is named "kept as it is" any more.
- **Objects the shapes do not open** (`noCast`, `objects`, `maxHp`, `abilityDrop`, a weapon attack's `extra`) are listed in the form; any other (a save's `types`,
  a heal that drains) is a list of names and values. Text fields suggest what the SRD's spells write there.
- **Saved unchanged is unchanged**: a draft equal to the spell it was opened from is saved as it is, its tier included.
- **Try it** casts the draft in its pack: one cast, then the average, asking `dryRun` a seed at a time so the screen stays usable (`trySpell`). It shows `dryRun`'s own sentences: the client's `describe` names creatures from the table
  in play, not the throw-away game (DEBT). A spell that is heavy to run stops short of 200 casts at `DRYRUN_LIMITS`, and the heading says how many were run.
- Plain spots left: the fields from the shapes are labelled with their key in words, and a linter sentence about one of them may be listed above Save, not under it.

## Build notes: B11, paste from an AI (#2190)

**Paste from an AI**, beside **Make a spell** in the DM's tools: `packages/client/homebrew.js` (the screen, `judgePaste`) and `packages/client/aibrief.js` (the brief,
`readPaste`). Tests: `packages/rules/test/aibrief.test.js`; the smoke run is `paster`, in the pass `homebrew-choice`.

- **The brief is `aibrief.js`**, not the `docs/homebrew-ai.md` of Decision 8's "Cost". It holds one line for each effect step and each way to aim, and reads the closed
  lists of names from `schemaOf('spell')`; the test fails for a step or a target with no line, or a line with no step. The whole schema goes at the end of the text,
  with the DM's request and an invented example the test lints. Where the browser will not copy (a table served without https), the text is shown to copy by hand.
- **A reply is read leniently**: the object is taken out of a code block and the words round it. One spell; a whole pack is sent to Manage packs.
- **The screen sets the address** (`id`, `source`, `checked: false`), since the DM chooses the pack there, and lowers a claim of `auto` that the reading does not bear
  out. Everything else is judged as pasted: `lintEntry`'s sentences are listed, and there is nothing to approve.
- **The approval is the save.** It is for the hash of the pasted entry (not of the text: white space changes nothing). Any change to the entry shows the new reading,
  says that the approval was for the spell as it was, and keeps nothing until it is approved. A spell of the same name in the pack is replaced only by a button that says so, whatever id it has (one renamed in the builder keeps its old one). A name whose id another spell holds gets a numbered id (`pastedId`).
- **The data** is the pasted text itself: it folds under "Advanced: show data" once it reads.
- Spells only. Nothing is kept on the device until Approve.

## Build notes: zone spells (#2201)

- **The Zone card** asks when the area works with ticks in plain words (`zone.on`, and `zone.atCast`), shown at once; a new zone starts with entering, ending a turn there, `once: "turn"` and `atCast`. The
  words for the closed values and the labels and lines of explanation are `PLAIN` and `WORDS` in `homebrewcards.js`. `zone.on`, `once`, `with` and `anchor` are closed lists in the schema (`shapes.js`).
- **The reading** of a zone with its own `effects` and no `atCast` does not print the spell's own list: the engine casts it on nobody. Only the steps done once for a cast (a note for the DM, the ground, a wall) are printed.
- **Try it** plays the zone once after the cast (`playZone`, `dryrun.js`): the first of the zone's `on` words, by a fresh foe, or by a hurt friend for a zone that only heals. Its events are counted with the cast's, and the
  average says so. It goes through `apply()` (the DM sets the creature down, then it walks, or turns are ended), inside `DRYRUN_LIMITS`.
- **The brief** (`aibrief.js`) explains zones and attack rolls, with an example of each that the test lints and dry-runs.

## Build notes: B13, the item builder (#2205)

**Make a magic item**, beside **Make a spell** in the DM's tools: `packages/client/homebrewitem.js` (tests: `packages/rules/test/homebrew-item-builder.test.js`; the smoke run is
`itemMaker`, in the pass `homebrew-choice`).

- **One screen, two kinds.** The builder screen of `homebrew.js` (drafts, pack, reading, problems under their fields, step cards, Save) takes a description of a kind; the spell
  builder is its own, and `homebrewitem.js` describes an item. A third kind passes a third description.
- **Makes in a tap**: +1, +2 and +3 of a weapon, armor and a Shield and the healing potion copy the SRD pack's own entries; "Charged item that casts" is a starting point with 3
  charges and no spell chosen. A make keeps the name and a description the DM wrote, and asks for a second tap before it throws other work away. A saved item offers none.
- **The controls come from the shapes** (`shapesOf('items')`). The common changes are a menu in plain words; every other `grants` key an item may hold, and every other field,
  is under More options. The keys an item cannot grant (`ITEM_NO_GRANTS`) are not offered.
- **The tier is worked out** from `lintEntry` (an `auto` item that gives nothing is `manual`) and `readEntry` (a step by hand, or anything listed for the DM, is `assist`). A worn
  item has no by-hand step in the vocabulary, so a tick, "the description says more than the form does", makes it `assist`.
- **Reaching a hero** uses what there was: DM tools, **Creatures**, **Give item** (the item is found by name; a weapon or armor made from any one asks which), then **Item** on the
  hero to wear or hold it and use it; one that needs attunement is asked for there (**Attune**) and done at the next Short Rest.
- **A draft's reading** says what is not chosen or filled in yet (a spell, an effect, a list of classes or weapons, an amount); the form takes it out of the copy `readEntry` is given.
- **Not built:** Try it (the dry run plays spells only), pasting an item from an AI, and builders for feats and objects (monsters, feats and objects: below).

## Build notes: B13, the monster builder (#2221)

**Make a monster**, beside the other two in the DM's tools: `packages/client/homebrewmonster.js` (tests: `packages/rules/test/homebrew-monster-builder.test.js`; the smoke run
is `monsterMaker`, in the pass `homebrew-choice`). It is the third description the builder screen of `homebrew.js` takes; `creature: true` on it gives the step cards a
weapon attack's bonus, a save's DC and no spellcaster's modifier.

- **Start from a copy** of any SRD monster: every field but the name (an SRD name may not be taken), a description the DM wrote, and `mount` (the eight SRD mounts' alone).
  A second tap is asked before other work is thrown away. A challenge rating fills in the XP and Proficiency Bonus the SRD's monsters of that rating most often have.
- **Actions** are made from a menu: a melee attack, a ranged one, an area with a save, Multiattack, by hand, or anything else; each then takes the step cards. An action's id
  is made from its name while it is new, and Multiattack and legendary options follow it; one that came with a copy keeps its id (the engine knows some).
- **The tier is worked out** as an item's is: `manual` where every action is only by hand; `assist` for a step by hand or anything `readEntry` lists for the DM (a trait that
  is only words among them); else `auto`. The tick "the description says more than the form does" keeps a copy of an `assist` SRD monster `assist`.
- **Traits, legendary actions, spellcasting and the rest** have their controls from `shapesOf('monsters')`.
- **Placing** uses what there was: DM tools, **Add monsters**, search the name, tap it, tap the map. Players are sent no number of it (the engine's views, unchanged).
- **Not built:** Try it, pasting a monster from an AI, and a picker for a casting trait's spells (their ids are typed).

## Build notes: B13, the feat and map object builders (#2225)

**Make a feat** and **Make a map object**, beside the other builders in the DM's tools: `packages/client/homebrewfeat.js` and `homebrewobject.js` (tests:
`packages/rules/test/homebrew-feat-builder.test.js` and `homebrew-object-builder.test.js`; the smoke runs are `featMaker` and `objectMaker`, in the pass `homebrew-choice`).
They are the fourth and fifth descriptions the builder screen of `homebrew.js` takes; the copy picker and the folding cards are shared (`homebrewcards.js`).

- **Every builder's clean form is also checked as its pack** (`loadPack`) before Save, so what the whole pack refuses is named on the form and not only when Save is pressed.
- **Feat copies** leave out Magic Initiate (spell picks, below) and Savage Attacker and Grappler (the engine plays them, or part of them, by id). The tier is `manual` for a
  feat that gives nothing, `assist` where `readEntry` lists something for the DM or the DM ticks that the description says more, else `auto`.
- **A saved feat reaches a hero** through the sheet: **Edit sheet**, **Feats**, in a free place of its category.
- **Object copies** leave out the trapdoor, glyph, portal and teleportation circle (the engine plays them by id). A state or use added in the form has a stand-in id
  until Save, when its id is made from its name; what points to it follows.
- **A saved object is placed** with the map editor, **Doors & things**; the editor's list is made again when the table's packs change (`refreshObjectList`).
- **Links, keys, where a ladder leads and a placement's own DCs** belong to the placed object, so the builder has none.
- **Not built:** Try it, pasting a feat or an object from an AI, and a feat that picks spells; DEBT T467.

## Build notes: B15, operator controls and the lobby line (#2206)

- **The flags** are `enabled: false` on a record of `table.packs` and `homebrew: false` on the table; only `false` means off, so nothing saved
  before them changes. No state shape change: `state.packs` names the packs in use.
- **The messages** are `{t:'pack', op:'switch', id, on}` and `{t:'pack', op:'homebrew', on}`. The checks of a new or updated pack count the
  switched-off ones too, so switching on never fails.
- **"In use"** is the removal's walk of the state. Switching off clears the undo history, as removal does. An adventure module that carries
  homebrew is refused while what it needs is off.
- **The waiting count** is `packCount` on the join reply, and `{t:'packCount'}` when it changes.
- **The operator's delete** is `scripts/ops.mjs` (not `packages/server/ops.js` as Decision 3 proposed): it writes a request beside the save
  and the server does it, so a running server never overwrites it. `state.packs` is written at once, not when the DM next connects. A player
  is told only of packs they had, and never of a monster; one who joins later is told nothing.
- **What is gone and still named.** Opening a saved table keeps an encounter row that names a `hb-` monster the file has no pack for (the
  engine refuses to place it) and leaves a map object of such a kind off; the opener is told both.
- **The contact** is `GET /api/about`, read by the page when About is first shown.
- **Not built:** switches in a solo game, and what else DEBT T439 says.

## Risks

- **The scoped registry is a workaround, not a design.** It is the cheapest way
  to give a table its own content without rewriting 200 read sites, and it
  must be removed when content is threaded through `ctx` (Option A of Decision 3).
  Until then every new read of content must sit inside a wrapper.
- **Most homebrew will be `manual` in places.** An author who wants summons
  gets a text for the DM. The tier banner and the reading say so before they
  save; the cure is vocabulary growth, not the builder.
- **`shapes.js` can drift from the linter.** The conformance test against all
  SRD entries and the mutation test catch the common drift; a change to
  `schema.js` that does not touch `shapes.js` fails it.
- **Readings can mislead by omission.** The reader must show every step and
  every number; a golden test per template and the "numbers" list keep it from
  summarising.
- **Reopening "never from a file" widens what a stranger's file can ask of the
  server.** The bundle is a new place for hostile data to enter. The gate is the
  same as for a pack plus the kind and own-ness tests, the size guard is
  generous (192 KB file, 48 entries) because the DM approves every piece, nothing
  is stored before the DM's Allow, and the default is Deny; the cost is the review's reading work (B3) and
  the guest-pack path (B5, B8). Until the gate and the reader exist, every piece
  is denied.
- **The line between "the character's own" and "the table's" is a judgement.** The tests are mechanical (a key and a
  name on the sheet), so a clever file may carry something that affects others the way a spell does. The reading says
  so and the DM allows or declines; the vocabulary cannot change a table rule, and the day it can, that step is marked
  table-wide and refused in a bundle (Decision 4).
- **A reading is only as honest as its templates.** The DM may allow something
  because of a sentence we wrote. The numbers list and golden tests are the
  guard, as for the builder.
- **A pack removes the DM's surprise.** Players are sent spells and items; a DM
  who wants a secret item should not put it in a pack until it is found. The pack
  manager says so.
- **AI briefs go stale.** The test tying the brief's vocabulary list to the
  schema export is the guard.

## Questions for the owner

Questions 1 to 3 were settled by the owner's answers of 14 November (#237);
the second half of question 1 was reopened on 15 November. Questions 4 to 9 were
answered on 15 November (the comment "Beej (lead 4), 15 November, 09:45 ET").

1. *Who adds homebrew.* **Strictly the DM.** Players cannot upload homebrew to a
   table. (14 November.)
   *Answered 15 November 2026, second half:* "not confirmed". A homebrew piece a
   travelling character names is **denied by default, but the DM is shown a
   generated plain-language description of the piece and may allow it.**
   *What changed:* the rule "homebrew is never taken from a file" (Rules that
   bind this design, Decisions 3 and 4) is replaced. A file may carry a
   `homebrew.bundle` of the entries its sheet names; the server gates it as it
   gates a pack; the DM reads each piece and chooses Deny (the default) or Allow;
   Allow adds a guest pack. The caps (12 entries, 24 KB), the kinds allowed (no
   monsters), the guest pack and the reading's rules are **the lead's
   proposal**, for the owner to confirm. The security review points are
   Decision 4 and review points 14 and 15; `portable-characters.md` is amended
   to match. **Amended 20 November 2026 (#592):** the caps (12 entries, 24 KB) and
   "no monsters" are replaced; see "Owner's answer, 20 November" and questions 10
   to 13 below.
2. *Homebrew monsters hidden from players.* **Yes, never sent**, but to the player who runs a creature made from one (#457). (Decision 5.)
3. *An in-app model call.* **No. AI help stays outside the game for now:** the
   app gives instructions to copy into any AI the user already has, the result is
   pasted back, the app lints it and shows the plain-language reading. A built-in
   assistant remains a possible later offering of the official server.
   (Decision 8.)
4. **Which vocabulary growth comes first.** *Answered 15 November 2026: the
   default stands.* Homebrew subclasses of SRD classes first, then an "on weapon
   hit" trigger, then an Armor Class formula, then `summon`. His note: "how do
   we get more of this going in parallel?" *What changed:* nothing in the order.
   **The lead's proposal on parallel work:** the four are independent engine
   jobs in different modules, so they can run as four lanes at once if each has
   its own spec amendment first. Subclasses touch `derive`, `validate`,
   `lintClass` and the build screen; the weapon-hit trigger touches `effects.js`
   hooks and `attacks.js`; the AC formula touches `modifiers.js` and `derive`;
   `summon` touches `effects.js` and `world.js`. They collide in `schema.js`
   (each adds to a closed list) and in `shapes.js`, so each lane adds only its
   own entries and a fifth, small job owns the merge order of those two files. The
   builder and reader jobs (B1 to B4, B9 to B11) already run in parallel to all
   four. None is scheduled by this spec.
5. **The limits.** *Answered 15 November 2026: the default stands.* 4 packs per
   table, 200 entries and 256 KB per pack, 8 KB per entry, 1,500 letters of text.
   *What changed:* nothing for a DM's packs. (Amended 20 November: allowed pieces from a character file live in a guest store with its own ceiling, not in the four; Decision 4.)
6. **Hosting user text on the public server.** *Answered 15 November 2026:
   allowed within the limits, plus a take-down contact in About and a way for the
   operator to delete a table's packs.* *What changed:* Decision 3 gains
   "Operator controls", H9 and B15, and review point 9. The setting name and the
   delete command are the lead's proposal.
7. **A device library of homebrew.** *Answered 15 November 2026: no device
   library.* His note: "This could be a setting. If not by device, rather by
   session, then a way to group homebrew rules would be nice." *What changed:*
   Decision 7 and B9: nothing is saved on the device; what the builder makes goes
   into a pack of the table. **The lead's reading, for the owner to confirm:**
   homebrew belongs to a table (to the saved game in solo); a pack is the group;
   a pack can be switched off for a table; a table setting turns homebrew on or
   off; a pack is carried to another table as a downloaded file. If he meant
   otherwise, only the grouping and setting parts change.
8. **Does a table that uses homebrew say so in the lobby?** *Answered 15 November
   2026: yes.* A joining player sees that the table uses homebrew before
   approval. *What changed:* Decision 5 and B15. "This table uses homebrew: N
   packs", a count only, is the lead's proposal.
9. **Schedule.** *Answered 15 November 2026: the default stands.* Build B1 to B6
   (the pure functions and the registry) in Next after milestone 2, the pack
   manager and the spell builder next, the paste route with them, the tool server
   and monsters' builder later. *What changed:* nothing. B8 (compatibility) now
   needs B1, B3 and B5 because of the reading, and B15 sits with B7.

### Owner's answer, 20 November 2026 (#592; issue #349, proposal 1)

Isaac, on a character carrying homebrew to another table: "why the limitation. The DM has to approve any homebrew.
Agreed, no monsters unless it's a companion or something specific to the character. A homebrew rule that affects the
table shouldn't be in a character sheet, it should be in a table package. can we separate those. The character should
have equipment and special spells, etc."

*What changed in this spec:* Decision 4 is rewritten around two kinds of homebrew. **A character file may carry** its
own spells, items and equipment, feats, subclass and species, and a companion; **only a table pack may carry** monsters
that are not a companion, objects, rules and anything table-wide. The server tells the two apart by a kind test and an
own-ness test (is it named by this character?), never by what the file says. The 12-entry, 24 KB cap is replaced by a
size guard that only protects the server (192 KB file, 96 KB and 48 entries of bundle, a 1 MB guest store per table). Each
carried piece is checked, read to the DM and allowed or declined **one by one**; a declined piece is **removed** and the
character plays without it. *Also touched:* the rules that bind this design, Decision 5 (carried pieces and a companion's
block), H8, H9, B1, B5, B8, review points 14 to 17 and the risks; `portable-characters.md` (the file shape and limit,
the missing-content row, A8, P2, P5, P6, P8 and a new P11); the one-line summary in `README.md`. *Contradictions with
older text:* "no monsters in a bundle" (15 November) now has the companion exception; "a guest pack counts against the
four" is replaced by the guest store; "no Allow all" is replaced by a button that only fills the screen. *Not touched:*
`species.md` and `homebrew-subclasses.md` still say that carrying their entries in a file "waits for the owner's word";
that wait is now over, and a one-line pointer to Decision 4 belongs in each when they are next edited.

**Build-plan rows affected.** `homebrew.md`: H8, H9, B1, B5, B8, B15 (the guest store is outside its Homebrew setting's
count of packs; a table's Homebrew setting off also turns off allowed pieces) and B7 (the pack manager lists the guest
store apart from the packs). `portable-characters.md`: A2, A8, P2, P5, P6, P8 and the new P11.

**Questions for the owner (20 November), each with the default the lead will build unless he says otherwise**

10. **When the DM says no to one of a character's pieces, what happens to it?** The character still plays. *Default:*
    the piece is taken off the character at that table (the spell is not on the list, the item is not in the pack),
    one private note tells the DM what is missing, and the player's file keeps it so another table can say yes. The
    other way is to leave the piece on the sheet as a note for the DM to run by hand. That puts text the DM said no
    to into the game, so the lead does not recommend it.
11. **Must the DM click each piece, or may there be an "Allow all of this character's pieces" button?** *Default:* the
    button exists. It only ticks every piece on the screen; the DM sees what each one does and can untick any before
    confirming. Nothing is ever allowed without the DM's confirm. If he wants a click on every piece, the button goes.
12. **When a character with allowed pieces leaves the table, do its pieces leave too?** *Default:* yes, they go with the
    character, and a companion is gone with its owner. If the DM wants to keep a piece for the table, he adds it to his
    own table pack, which is the only place table homebrew lives.
13. **Are the size limits generous enough?** *Default:* a character file may be 192 KB, with up to 96 KB and 48 pieces
    of homebrew (four times the old limit), and one table may hold 1 MB of allowed pieces. These exist only so a broken or
    hostile file cannot slow or fill the server; the DM still approves everything. If a real character is stopped by
    them, one number changes.

## Adventure modules

A DM may also add their own pack inside their adventure module, through the same gate and limits: see [adventure-module.md](adventure-module.md) (Decision 3).

## Build notes: a homebrew monster as a form and a summon, and who is sent its block (#402, then #457)

**#402 (interim).** Until the owner ruled on #193, a homebrew monster could not be chosen as a form (`isHomebrew(entry)` in `summons.js` and the sentence `HOMEBREW_FORM`), and, under #400, a pack whose homebrew spell summoned a homebrew creature was refused by the server (`summonsHomebrew`, `HOMEBREW_SUMMON_SENTENCE`; DEBT T47 and T48).

**#457 (the owner's ruling: allow).** What was done:

- **The refusals are gone.** `summonsHomebrew`, `HOMEBREW_SUMMON_SENTENCE` and the `'summon'` form of `vetAdd` / `vetUpdate` are removed from `content/packs.js`, `tables.js` and the pack-manager transport (nothing else needed them). `HOMEBREW_FORM` and the two refusals in `engine/casting.js` (`summonFor`, a summon with `forms`) and `engine/features.js` (`shapeShift`, Wild Shape) are removed. `isHomebrew` stays: the view uses it. A table file whose pack a summoning spell had made drop at load is no longer dropped. A type-and-rating filter (`forms: { type, cr }`) and a feature's `freeCast.forms` may now pick a homebrew monster of the table's packs, under the same limits as an SRD one.
- **What a player is sent (`view.js`).** The party sees as one, so `playerView` sends every creature of the party whole to every player: right for the SRD, wrong for a homebrew block. A new step, `forViewer(base, state, viewer)`, is applied after the shared `playerView` (and inside `view` for a player). A party creature that `homebrewBlock(e)` (its `tpl`, or its form's `block`, begins `hb-`, which the strict linter requires of every pack entry) and is not `controlledBy(state, e, userId)` (`controllerOf`: the viewer's own by `ownerOf`, or a companion of a creature that is, up the bond) is sent as follows. A summon or a familiar made from a homebrew monster: its `seenRecord`, with `side` kept (name, `tpl`, size, place, a word for its health). A character in a homebrew Wild Shape form: the character itself as it is out of the form (the fields the form replaced are put back from `form.kept`, `form` is left out, the size stays the form's): its Hit Points, conditions and place are its own (SRD 5.2 Wild Shape keeps the Hit Points), and nothing the form gave it is sent. For both: its entry in its master's `pocket` is dropped; its place in the order of a fight loses `init`, `dex` and `after`/`before` (a character keeps its `init`), and when it is the active creature the budget is zero (`budget.move` is its Speed); the effect that keeps a form, named for it, is left out of the effects. The DM's view is the state; with no such creature `forViewer` returns the shared base itself.
- **Events are stamped when they happen.** At the end of `apply()` (`record`, `engine.js`) every event that names a creature that carries a homebrew block, of either side, in any field at any depth (the creature on the map, or in a pocket dimension, as the action left the game and as it found it, so one that goes down or whose form ends in that action is still named), gets `hb: { [id]: the user who ran it | null }` (null: the DM's, which every foe is, so that what a homebrew foe did stays a foe's if the DM later bonds it to a party master). An event too large to be read through (the scan stops at 2000 nodes) is stamped with every such creature there is. `viewEvents` tells a stamped id from the stamp alone: its runner as the party's own; every other player no more than a foe they can see (`cls()` returns `seen`, or `hidden` where it was unseen then; no dice, DC, check or hand-applied action text, no `speed`, `deathSave`, `form` or `reformed` of it, no effect that only names it), the DM as always. Whether a `save` event carries its DC is decided by `src`, the id of the creature whose DC it is, which every emitter sets when that creature carries a homebrew block (`srcOf`, `homebrew.js`: the cast and act saves in `effects.js`, which a zone's saves also go through, the repeated saves in `durations.js`, Relentless and the strike options in `engine/resolve.js`; none when there is no such source, a trap or the DM, and none in a game without a homebrew creature, which keeps SRD-only games byte-identical): `viewEvents` sends `dc` to the runner of `src` and to no other player, `src` is stamped like any id, and a player copy has it only if the creature is not hidden from them. A save without `src` is decided as before by the `cast`/`act`/`attack`/`strikeOption` event that began it (`casterOpen`, carried over the events that follow, damage among them). The target's class does not decide the DC: a party creature that is the target is sent its save whole except `dc`, which follows `src`. A lasting effect whose source is another player's homebrew creature is sent without `dc` and `ends.dc` (`forViewer`, `viewEffects`). A lasting effect or zone made by a creature that carries a homebrew block remembers it: `hbSrc: { id, by }` (`startEffect`, `durations.js`; `by` is the user who ran the creature when the action that made it ended, null for the DM, put there by `stampHomebrew` because `durations.js` may not import the rules of who runs a creature; optional, no state bump, and an old effect has none because it could not have been made by one). `srcOf` uses it when the creature no longer carries the block (its form ended) or is not on the map, so every save of that effect still names its source, and the stamp for that save alone is taken from `hbSrc.by` (`homebrewSources`, `engine/shared.js`, read before and after the action as the creatures are); `forViewer` decides an effect's `dc` the same way. `hbSrc` is never sent to a player (`viewEffects` builds the copy field by field). The engine ends what a creature made when it is removed or sent to a pocket dimension (`settleSeen`), so in play the cases are a creature whose form has ended and a table that kept an effect anyway; both are covered. It does not look at the creature as it is later, when it may be gone, dismissed, dead or out of its form, so the record (`recall`, `history`, the recent log, a fight's history, a reconnect) stays as it was. `hb` is never sent to a player. There is no state version bump: the stamp is optional, and an event without one names no such creature, because a game could not have one before #457 (such a summon or form was refused). `describeStep` (`history.js`) counts a step as heard if any player, or the runner of a stamped creature, would be told something of it.
- **The server (`tables.js`).** The shared player view is still built once per change; `stateFor` applies `forViewer` per player, and `snapFor` takes a snapshot of what that player was actually sent when `forViewer` changed anything (otherwise the shared one), so a patch is computed against what the player holds and never carries the open record. A creature that becomes someone's (claimed, bonded) or stops being goes to them as a whole record in the patch.
- **The client** needed no change: the tracker, sheet and action panel already draw a party record with no `abil` (a test in `tracker.test.js` pins the tracker and the turn line). The client's form list for Wild Shape and `classes.js` offers SRD monsters only (it holds no homebrew monsters), so a player cannot pick a homebrew form from the list; a raw `feature` or `cast` action naming one works, and the DM's client lists its own packs.
- **Not changed.** The monster entries are still not in a player's copy of a pack (`PLAYER_PACK_KINDS`). A homebrew creature's `name` and `tpl` id are sent to the players who see it, as any creature's are. 

## Build notes: B7, the pack manager and members receiving packs (#404)

What was settled while building `client/packmanager.js` (tests: `packages/client/test/packmanager.test.js`, `packages/rules/test/registry.test.js`, the smoke pass `homebrew`):

- **`install(overlay)` and `uninstall(overlay)`** (`content/registry.js`) keep one overlay in the lookups for as long as a page shows a table. A second `install` is refused (the same overlay or another); `uninstall` refuses an overlay that is not the one installed, and puts every lookup back as `using` does (same objects, keys, key order and values; a stray key is reported). While one is installed, `using` of the same overlay is the existing no-op re-entry and `using` of any other is refused ("overlays do not nest"), so the DM's Try it (a dry run builds its own overlay) takes the page's overlay out, runs, and puts it back (`store.outside`).
- **What the page holds.** Pack data by hash (`packData`), the list from `packs`; a hash is asked for once, by id, only when no data is held for it; data is kept only if `hashOf(data)` equals the hash it was sent under. A member's page builds a document from the six lists a player is sent (a `monsters` list in it is left out, kept nowhere, built never); the DM's page loads the whole document. The overlay is rebuilt (uninstall, install) whenever the set of loaded packs changes, and everything is let go when a pack leaves the list or the table is left.
- **Updates wait for data.** The transport holds `update` frames (in order, at most 4 seconds) while a listed pack's data is on its way, so a state never names a spell the page lacks. After a `welcome`, an `update` with no `packs` before it means the table has none, and the list is emptied then (not on `welcome`, so a reconnect does not drop the overlay while the old state is still drawn).
- **The pack message** is one at a time (`transport.packOp`), answered by the table's `packs` with `changed` or by its error frame, shown as `error`, then any `problems` it did not already say, then `blockers`. `dropped` (packs the table could not load at start-up) is shown at the top of the manager.
- **The review** runs before anything is sent: the file's size (a file over twice the pack limit, 512 KB, is not read: the table reads a pack sent as text up to that), `loadPack`, then each spell's reading from `readEntry` with its tier, counts by tier, the licence and attribution (the author's words, as text) and what the table would do (add, update, nothing). Every string from a file or the table is put on the page with `textContent`. Other kinds are listed by name as not read yet (B13).
- **Solo** is left (DEBT T51). **The player's reading** opens from the sheet's spell table (`Reading`).

## Build notes: monster readings in the pack manager (#424, part 1)

The DM's manager shows the reader's answer for monsters as it does for spells (`packages/client/packmanager.js`; the smoke pass `homebrew`). Homebrew in solo is the other part of #424 and is not built here.

- **Where.** In the review of a chosen file and on each pack's card in the list: a "Monsters (N)" section, one closed row for each monster (name and tier), and `readEntry('monster', ...)`'s lines when a row is opened. The reading is built when the row is first opened (a monster's is long). The reader's `doesNot` lines are set apart under "The DM does these by hand" (spells too), `problems` under their own heading. Tier counts are given for spells and for monsters ("Monsters by tier: ...").
- **The DM's page only.** A card builds a monster section only when `isDM()` is true; a player's page keeps and builds nothing of a monster (what it is sent and what the store keeps are unchanged), and its reading view still opens one homebrew spell.
- **Kinds not read yet.** `isRead(kind)` asks the reader's own `READ_KINDS` through `KIND_NAMES`; nothing in the client lists the kinds. Each such entry is listed by name under its kind with "The game cannot read this kind back yet; you are adding it unread." (once under the kind's heading in the review, once in its closed list on the card). Items and feats are read since #419: they get the same closed rows with their tier as monsters do (items and feats are sent to players, so nothing about them is DM-only; only the monster section is built on the DM's page alone).
- **DEBT T52.** A refusal whose `blockers` start with `conclusion` gets a plain line: close the last fight's summary first (publish it or skip the rewards), then remove again. The server's own words are still shown below it.

## Build notes: B13, the reader for monsters (#419)

First part of B13 (one kind per pull request). `readEntry("monster", entry)` returns the same answer as for a spell. Items, feats,
weapons, armour and objects are still answered with one line saying they are not read (`READ_KINDS` in `content/reader.js` names the
kinds that are). What was settled:

- **Built from what `makeEntity` and the action code make of an entry,** not from the linter: `legacyMonster` (what a creature is
  made from), `MONSTER_ACTIONS`, `modifiers.js` (`sources`: a trait's modifiers), `reactions.js` (a trait's `reaction`),
  `engine/attacks.js` (`act`, `takeAction`, Multiattack, recharge, daily uses), `effects.js` (`actionProfile`) and `ai.js`. The reading
  has: the title line (size, type, challenge rating, XP); Armor Class, Hit Points (one number: the entry has no Hit Dice), Proficiency
  Bonus; speeds (swim and burrow are said not to be moved by); the six scores with modifiers; Initiative, saves, skills and passive
  Perception, senses; resistances, vulnerabilities, immunities, condition immunities; languages (shown only); each trait as run by
  the engine (its modifiers in the spell reader's words, its Reaction) or text only; each action with its time, recharge or daily
  uses, its aim (reach, range band, count, area), its steps, and the average damage the dice come to; Multiattack as the engine runs
  it; whether the monster AI will use the action; the tier and why.
- **One vocabulary, one set of words.** A creature's action runs the same steps as a spell, so its steps are read by the spell reader's
  own sentences (`STEP_SENTENCES`, `modPhrase`, `modExtras`, the area words). A reading says "the creature" where a spell's says "the
  caster", and "the action" where it says "the spell", outside quoted author text. The few steps that differ for a creature are
  said in the step sentences themselves (a spell attack, `addMod`, a repeated save).
- **What the reader found the engine does less with (DEBT T54).** Items 1 to 5 are closed by #422: a repeated save that ends a creature's
  condition is rolled against the ending's own `ends.dc`, else the DC of the save that put it on (`runAction` writes it on the action's copy
  of its steps; with none the DM is told); the linter refuses a spell attack, `addMod` on a heal or `tempHp`, and a creature target with neither
  `reach` nor `range` in a creature's action, and the engine makes no roll and applies no amount that is not a number, refuses an action it
  cannot aim with a sentence (the AI skips it); an area's `choose` is applied (a player picks only among creatures the party is told of; the
  AI picks the nearest foes). Nine SRD entries whose SRD text repeats the save once and then makes a second failure lasting carry no automatic
  repeat and a `manual` step instead. Still open, and said in the reading: `swim` and `burrow` speeds, and trait modifiers at `hp.max` and
  `carry`, are read by nothing; a trait id `nimble-escape` is magic (T54 6 to 8). Each is a `problem` where it breaks something (the DM
  should not approve the entry). `reader-kinds.test.js` runs the engine to check each claim, so a fix in the engine fails the test until
  the sentence is changed.
- **Coverage.** The tables of words (`MONSTER_FIELDS`, `TRAIT_FIELDS`, `ACTION_FIELDS`, `CREATURE_FIELDS`, `AREA_FIELDS`, `SIZE_WORDS`,
  `MOVE_WORDS`, `SENSE_WORDS`, `TRAIT_ID_WORDS`) are held equal to the key lists of `HOMEBREW_TYPES` and to the lists in the sources, so
  a new monster field, trait or action key, size, speed, sense or trait id the engine learns fails a test until it has words. Golden
  text (`reader-kinds-golden.txt`) is for three invented monsters in `fixtures/reader-kinds-pack.json` (which loads in strict mode)
  and one the strict mode would refuse (an area's `types`), plus the SRD's trained mount; a test requires the invented monsters to
  use every monster, trait, action and target key, every step but `summon` and `counter` (which a creature's action may not
  hold), every branch, hook, op and area shape. `mount` cannot be homebrew, so it is covered through the SRD warhorse.
- **Over the SRD:** all 329 monsters read without a problem and their `numbers` equal the entry's numbers (found without the reader),
  each said in the reading. `scripts/hb.mjs read` prints spells and monsters.
- **Not in this part:** items, feats, weapons, armour and objects (items and feats: the next note; weapons, armour and objects: the note after it).

## Build notes: B13, the reader for items and feats (#419, part two)

`readEntry('item' | 'feat', entry)` in `content/reader.js` reads an item and a feat from what the engine does with them, not from the
author's text. `scripts/hb.mjs read` prints them.

- **An item** is read as: its kind, rarity and how it is worn (items have no price or weight; the reading says so), attunement and by
  whom, what it changes while it is active (each modifier in words), each use (time, cost, charges, the steps in the spell reader's
  sentences with "the user" for "the caster"), charges and how they regain, what happens at 0, and what it lets the holder cast.
- **A feat** is read as: its category and prerequisites, the points and proficiencies it gives, each `grants` key in words (58 keys,
  `GRANT_WORDS`), and each `freeCast` (spells, how often, cost, keys). A grant only a class feature reads is said to change nothing.
- **Where the engine does less**, the reading says the DM does it and `doesNot` lists it (Reaction uses, a save with no DC, a spell
  attack, the last charge, a "once a dawn" use). Found gaps are DEBT T56.
- **Tests:** `reader-items.test.js` ties every word table to the linter's lists (a new item or feat key, grant, category or freeCast key
  fails until it has words), reads a sample of every grants key, and requires the golden entries (`reader-items-golden.txt`, built from
  `fixtures/reader-kinds-pack.json` and a few entries strict mode would refuse) to use every field. Over the SRD all 75 items and 17 feats read
  without a problem and their `numbers` equal the entry's. Engine runs check each claim about use, attunement, charges and freeCast.

## Build notes: B13, the reader for weapons, armour and objects (#419, part three)

`readEntry('weapon' | 'armour' | 'object', entry)` in `content/reader.js` finishes the reader: no kind answers "not read yet" now, and
`scripts/hb.mjs read` prints all of them (a weapon and armour have no tier, and the title line says `[no tier]`).

- **A weapon** is read as: its category and kind, the damage (the dice, or a fixed number that rolls none), the ability its attack and damage
  use (Finesse: the better of Strength and Dexterity, Strength on a tie; a ranged weapon: Dexterity), the Proficiency Bonus for a trained holder,
  reach (5 feet, 10 with Reach) or range (normal and long: Disadvantage in between, a refusal beyond), each property (Thrown and Versatile make a
  second attack; Light, Finesse and Martial Arts as the engine reads them), Ranged-weapon bonuses (Archery), and who the engine refuses it for.
- **Armour** is read as: the Armor Class it sets, how Dexterity adds (whole, up to a cap, or not), the Strength it asks (10 feet less Speed
  below it, nothing else), the training it needs, and that it ends a formula for a creature with no armor. A Shield is a mark on the sheet.
- **An object** is read as: its kind, each state (what it blocks, whether it is hidden, the light it gives), the use verbs (from which states, how
  long, key, tool, check and DC), the triggers (when, for whom, the area, the steps), how it is found (Search and passing), its save DC and find
  DC, and what the DM can add where it is placed. Use and trigger steps are read with the spell reader's sentences ("the user", "the creature"), and
  where a thing on the map cannot do what a spell step does (a lasting effect, `addMod`, a spell attack, teleport, summon) the reading says the DM does it.
- **Where the engine does less**, the reading says so and `doesNot` lists it: Mastery, Heavy, Loading, Two-handed, ammunition, weight and cost on a
  weapon; Stealth Disadvantage on armour; the Armor Class number of a Shield entry; a thing's sight block (only a door blocks sight). Found gaps are DEBT T58.
- **Tests:** `reader-gear.test.js` ties every word table to the linters' lists, requires the invented entries (`fixtures/reader-kinds-pack.json`,
  `reader-gear-golden.txt`) to use every field, and reads every SRD weapon, armour and object with numbers equal to the entry's.
  `reader-gear-truth.test.js` plays the entries (derive, apply, a map) against each claim, with a variant of the entry where a claim says a field does
  nothing. `reader-gear-hostile.test.js` holds hostile input, purity, the hash, refusals and the no-publisher rule.

## Build notes: pack vetting moves into the rules package (#428)

The pure checks that decide whether a pack may join, change or leave a table moved from `packages/server/src/tables.js` into
`packages/rules/src/content/packs.js`, with no change in what anyone is told (the server's tests are unchanged). `tables.js` still
re-exports the old names, so no import moved.

- **Moved:** `forPlayers(pack)` (`{ data, hash }`, with `packForPlayer` and `PLAYER_PACK_KINDS`), `summonsHomebrew` and
  `HOMEBREW_SUMMON_SENTENCE` (both removed again by #457), `vetPacks(records)`, `vetAdd(tablePacks, pack, opts?)` and `vetUpdate(...)`, `usesIn` and
  `inUse(state, packId)` (the reasons the server sends as `blockers`), and `cleanPacks(records)` (was `sanitizePacks`).
- **`vetAdd` / `vetUpdate`** run the server's checks in its order: `loadPack`; a homebrew summon; the id (add: new; update: held) and the
  version (update: higher); no dropped entries on an update; `overlayOf` on the set the table would then have; the hash. They return
  `{ ok: true, pack, hash, record, problems: [] }` or `{ ok: false, problems, form }`. `form` is how the server words a refusal, so no sentence
  changes: `error` (the one sentence is the message), `summon` (that sentence alone) or `refuse` (the list under "The homebrew was refused").
  `opts.loaded` lets a caller that keeps its loaded packs (the server's per-table cache) pass them; otherwise the table's records are vetted
  with `vetPacks`, and a set that does not pass counts as holding none, as it always has.
- **Stays in the server:** who may send; the size of a pack sent as text (`Buffer.byteLength`) and its JSON parse; frames and the rate
  limits; how a refusal is sent (the list cut at 20 problems of 300 characters, `PackError`'s message, the "in use" sentence and `blockers`);
  the `installed()` guard; `setPacks` through the engine with `putBack`; storing the record; clearing the undo history after a removal;
  what each member is sent and when. `packs.js` now imports `registry.js` (`loadPack`, `overlayOf`, `PackError`); no import cycle results.
- **For the solo job (DEBT T51).** A solo client holds the records `[{ id, version, hash, data }]` itself and does, in this order:
  - **Add or update:** parse text and bound its size itself; `vetAdd(records, pack, { loaded })` or `vetUpdate(...)`, with `loaded` from the last
    `vetPacks(records).loaded`; on `!ok` show `problems` and stop; else build `next` (add: `[...records, v.record]`; update: replace the record
    with the same id), apply `{ type: "setPacks", packs: next.map(({ id, version, hash }) => ({ id, version, hash })) }` through the engine as the DM
    (this changes nothing if it fails), and only then keep `next`, rebuild the overlay (`vetPacks(next)`, then `uninstall` and `install`) and save.
  - **Remove:** `inUse(state, id)`; if it returns reasons, refuse with them; else `setPacks` without the record, keep, rebuild the overlay, clear
    the undo history (an undo step could bring back a creature of the removed pack).
  - **Load:** `cleanPacks(saved)`, keep `.packs`, tell the DM `.dropped`; `vetPacks(packs)` for the overlay; `install` it; then make `state.packs` say
    what is installed (`packsMatch`, and `setPacks` if they differ). Nothing dropped is ever shown to a player.
  - **Showing a pack to a player view:** `forPlayers(data)`; its hash, never the whole pack's.
- **Found, not changed:** a pack object whose own getter throws makes `loadPack` (the registry's budget) throw rather than refuse; the server's
  `receive` is guarded per message, but a solo caller should wrap its calls in try/catch. And `inUse(state, "ember")` also matches ids of a pack
  `ember-folk` (the prefix is `hb-ember-`); the two cannot be on one table together, so this never shows today.

## Build notes: the readers made true (#430)

- A reading says only what the engine does, and a play test is its proof: `reader-when.test.js` plays every `when` tag at every hook and checks it against the `JUDGED_*` tables; `reader-truth.test.js` plays the other claims (higher slots, remains, conditions already held, Evasion, a Reaction's default, a repeated save with no DC, the monster AI, passive Perception).
- A tag nothing judges is not "left to the DM": a step carrying one goes to the DM as a `manual` event, a modifier carrying one never applies. The reading says which.
- Every string from the entry (names, ids, tags) is shown inside double quotes it cannot break out of (the reader turns `"` into `'`), so an author cannot write the reader's own sentences.
- `readEntry` flags an entry the strict linter refuses: `refused` and `refusals`, with a first line starting `REFUSED:`. The refusal is derived from `source` and `id`; `ctx.pack` can be passed to say it outright. The pack manager still shows `lines` as text.
- An area's creature types are a list with a ceiling (`area.types` 14 in `HOMEBREW_LENGTHS`).
- `attack.weapon` is true of an attack made with a weapon and false of an Unarmed Strike (a punch is "instead of using a weapon", SRD); `attack.weaponOrUnarmed` is true of both, for a rider the SRD gives to "a weapon or an Unarmed Strike" (Radiant Strikes). A creature's own stat-block attack, which names no weapon and is not an Unarmed Strike, counts as a weapon for both, as it always did (#445).
- Monster readings add the AI's choice for each action and the passive Perception worked out as the engine does. Engine faults found are in DEBT T57.

## Build notes: homebrew in a solo game (#424, DEBT T51)

- **Kept in the browser.** `hextable.solo.packs` holds `[{ id, version, hash, data }]` (`transport.js`: `readSoloPacks`, `writeSoloPacks`). The packs belong to the browser, not to one saved game: a new game opens with them too, and "erase the saved game" leaves them.
- **Never trusted from storage.** The key is measured before it is parsed (`SOLO_PACKS_MAX`, four packs at their limit); then `cleanPacks`, then `vetPacks`; what fails is dropped, with a sentence, and told to the player (a toast once, then the manager and the DM tab's summary until the packs are next changed). The pins kept for rewind are let go when their trees name other packs than the browser holds.
- **A pack message in solo** mirrors the table's order: size of the text and its parse, `vetAdd` / `vetUpdate` (with `loaded` from the last `vetPacks`), `inUse` for a removal, `setPacks` through the engine as the DM, then the write to storage; if the browser will not keep it, the game is put back with `setPacks` and the player is told, so a refusal of any kind changes nothing (storage, overlay, game). A removal clears the undo history and the saved rewind copies. `setPacks` as an action is refused, as at a table.
- **The overlay is the page's store's**, as at a table: the transport hands it the same `packs` and `packData` messages (`start()` after a load, and after each change) and `packOp(msg)` resolves with the `packs` answer or rejects with `{ error, problems?, blockers? }`. The transport installs nothing itself. After an undo, a redo, a rewind, a load and a new game, `state.packs` is made to say what the browser holds (`packsMatch`, `setPacks`), outside the undo history. A saved game that names a pack the browser no longer has opens without it, says so (the pack, and what in the game still names it), and its `state.packs` matches. The solo export carries the packs.
- **The player is the DM:** monster readings show; the words say "game" where the hosted page says "table". A storage that is full or switched off refuses the add with a sentence.
- Found in passing: the manager's summary did not redraw when only the list of dropped packs changed (no overlay change); it does now, at tables too.
- Checked by `packages/client/test/solopacks.test.js` and the `homebrew` smoke pass (solo at 390x844 with touch and at 1280x800, then the hosted pair).
- **A pack dropped at load is not erased** (review of #443): a record shaped like a stored pack that fails the checks is dropped (never installed) and also held: later adds, updates and removals write it back untouched, inside the same size limit (a change that would pass the limit with them is refused in words, nothing written). The manager lists it with its reason and one control, Remove (`{ op: 'discard', id }`, solo only), which deletes it from the browser; adding the same pack again from a file replaces it. Nonsense, a value that is not a list, and records beyond the first eight are only told, and not kept.

## Build notes: B8, the rules half (#2258)

- **In `compat.js`.** A difference about a carried piece that passed the gate carries its `reading` (`readEntry`); a refused one carries none and offers no
  Allow. A "version" difference carries the reading of the table's own entry. `guestPacks(file, table, allow)` judges the bundle again and returns one pack
  document per pack id of the allowed pieces, with the companions' ids named apart. Deny is what `allow` does not tick: `playingCopy` then takes the piece off
  or stands in for it, and parks its name.
- **The rest** is in the next section.

## Build notes: B8, the guest store and Allow (#2258)

- **Where the store is.** In the table record's `packs` list, beside the table's own, each record marked `guest: { from, companions }` (`content/packs.js`): `from`
  is the characters' names (a label, never a seat or a person), `companions` is `{ monster id: [] }` (who the masters are is in the game state, below). So it is saved,
  restored, exported, opened again and journalled as packs are. One record per pack id, however many characters brought pieces of it. Ceiling: `GUEST_LIMITS`
  (1 MB, 400 entries), apart from the four packs. `overlayOf` takes a table pack and a guest pack of one id; two entries of one id are still refused.
- **Not in `state.packs`** (a departure from Decision 4): it names the table's own packs only, so the state's shape is as it was.
- **Allow** is the accepting `offerResult` with `allow`. The server makes the report again, takes from the client only which rows are ticked, and builds the
  packs from the offered file (`guestPacks`, `addGuests`). The store changes before the character is admitted and is put back if the admit is refused. With
  Homebrew switched off, no piece can be let in.
- **An Accept lets in exactly what its own message ticks**; no `allow` means none, and the client always sends it. An `offerResult` with no `ok` keeps the ticks
  for the review; a refused Accept stores nothing.
- **Every pack is judged as if on.** An id a switched-off pack holds is offered no Allow (the DM's row says why), and `addGuests` refuses a set that could not
  all be switched on. At load, a set that cannot be on one table costs the guest record that does not fit, never the table's own packs (`cleanPacks`).
- **A table pack added afterwards** that holds an id of the store takes it (the table's version plays). A module whose pack shares an id with the store is refused.
- **A companion is made by its master only.** The table server, not the engine, holds this: after any action, a creature newly made of a guest monster (or newly
  in its form) that is neither a master nor bonded to one puts the whole action back (`madeByStranger`, homebrew.js; every apply at a table goes through it).
  So `spawn`, staging, another character's cast, Wild Shape and Polymorph are all covered. One already made may be released, re-bonded or moved. The DM's spawn
  list leaves guest monsters out. A second or returning character whose file carries that companion id is a master too, whatever the bytes of its copy: the
  table's version plays, for them as well.
- **Who the masters are is in the game state**, `state.brought` (`{ character's entity id: [monster ids] }`), written by `admit` from the `companions` the server
  puts on it. Undo, redo, rewind, a save and an export carry it, so an id the game gives out again takes no mark with it. It is withheld from players
  (`STATE_FIELDS`), and an optional field, so the state version is as it was. It is beside the creatures and not on the hero, for a creature made again from
  its sheet keeps only what `engine/sheets.js` lists.
- **When the character leaves, its pieces stay.** Nothing is removed by itself (a departure from the default of question 12): an undo could bring back a sheet
  that names them. The DM removes a characters' pack in Homebrew packs ("Brought by characters"), which is refused while anything in the game uses it. It is
  removed whole, not piece by piece.

## Build notes: B14, the tool server (#2376)

`scripts/hb-mcp.mjs` (tests: `packages/rules/test/hb-mcp.test.js`).

- **The tools** are `lintEntry`, `readEntry`, `dryRunSpell` and `schemaOf`. The first three take `pack` (a whole document; for `lintEntry` also a market document) or `entry` (one entry, with `kind` for `lintEntry` and `readEntry`);
  `dryRunSpell` also takes `seed`, `level`, `slot`, `runs` and `events`. A lone entry is put in a pack of its own, named for its `source`, so the registry checks it as it checks any pack. An entry that names another entry of its pack needs `pack`.
- **One copy of the logic.** `hb.mjs` exports `answer` (what `lint`, `read` and `dryrun` say of a document), `schemaText` and `listOf`; its own output is as before. A tool's result is what the command would print (standard output, then the
  problems), marked `isError` where the command would not exit 0. No tool takes a path, and the server reads and writes no file.
- **The protocol** is JSON-RPC 2.0, one message a line: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`. Batches (a list of messages) are refused as an invalid request. A line longer than
  `HOMEBREW_LIMITS.packBytes` (262144 bytes, the message around the pack included, so a pack very near the limit fits the command line and not a tool call) is refused while it is still arriving, and never parsed. A call runs to its
  end before the next is read. Logs go to stderr; the server ends with status 0 when stdin closes.
- **Not tried** with a real chat client: the tests use a scripted one.

### Help: the tools in your AI chat client

For a DM who has Node 22 and a copy of this repository, and a chat client that runs local tool servers (the Model Context Protocol over stdio). Add this to the client's settings for tool servers, with the full path to your copy,
and restart the client:

```json
{
  "mcpServers": {
    "hextable-homebrew": { "command": "node", "args": ["/full/path/to/hextable/scripts/hb-mcp.mjs"] }
  }
}
```

Then ask, for example: "Read the schema of a spell, write me a spell that does this, check it with lintEntry until it is ok, and show me what readEntry says." Approve the reading, not the data; save the entry in a pack and load
it at your table. Where the settings are kept and how they are written differs between clients. Clients that take a command and arguments need the same two: `node` and the path to `hb-mcp.mjs`. Use `node` itself, not `npm run`,
which prints lines of its own where the client expects messages.

