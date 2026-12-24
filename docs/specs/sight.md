# Spec: sight

Status: proposed. Built so far: S1 (line of sight by centre and corners), S2 (cover), S4 (light), S5 (`canSee`), S6 (hiding) and S7 (views by sight). Owner of the design: Claude (Fable).

Covers line of sight, cover, light and darkness, special senses, hiding and
finding hidden creatures, and what players are sent as a result. It builds on
`maps-and-objects.md`: walls, floors, regions and objects are defined there.

Rule details marked **(check)** are from memory of the SRD 5.2.1 and must be
confirmed against its text before coding.

## Where we are

- A wall has a kind that says whether it blocks sight. Nothing uses that yet
  except room reveal, which looks one hex.
- Whether an attack or spell can reach its target is `clear()`: a straight line
  between two hex centres, blocked by a wall that stops everything or by a
  floor. There is no cover: a target is fully exposed or untargetable.
- Players are sent whole regions once revealed. Inside a revealed room they see
  everything not hidden, around pillars and in the dark.
- `hidden` on a creature is a switch the DM sets. It lifts when the creature
  joins a fight or a party member comes within 10 feet. No roll is involved.
- There is no light. The conditions Blinded and Invisible exist as data, and
  the tag `attacker.unseen` exists but is never true.

## Goals

1. An attack through a doorway or past a pillar gets the cover the rules give.
2. The DM can run a dark cave: torches and Darkvision matter.
3. A creature can hide and be found by the rules, both ways: monsters from the
   party and the party from monsters.
4. Players are sent what their characters can see now, plus what they remember
   of places they have seen. Nothing else.
5. All of it is optional per table. A table that turns it all off plays as it
   does today.
6. It stays cheap: a phone must cope, and the server must not recompute the
   world for every message.

Not in this spec: illusions, scrying, sound, and spells that create light or
darkness as areas (those arrive as content once zones exist).

## The six decisions

### Decision 1: sight is worked out on hexes, from the centre and the corners

A hex-and-segment map has no need of exact visibility polygons. One question
is asked in three strengths:

- **Line of sight** from hex A to hex B exists if a straight line from the
  centre of A to the centre *or any corner* of B crosses nothing that blocks
  sight. Seven lines at most.
- **Cover** from A against a target in B counts how many of B's six corners
  can be reached by a line from the centre of A (decision 2).
- **Height**: a floor between the two blocks, as now. A sight-blocking wall
  blocks unless the line passes above its top. The line's height at the wall
  is interpolated between the two ends, which replaces today's rule that a
  wall counts only if neither creature is above it.

For big creatures the question is asked for each hex of the footprint and the
best answer is used.

What blocks sight: walls and curtains, shut doors, floors, objects whose
current state blocks sight, and solid hexes (rock). Creatures do not block
sight. Windows and rails never do.

**Why corners.** Centre to centre alone makes a creature in a doorway
invisible to anyone not exactly opposite, and it cannot express cover. Centre
to corners is the smallest rule that gets doorways, pillars and corners right,
and it is symmetric enough in practice: where A sees B but B does not see A,
the engine treats them as seeing each other.

**Cost.** Results are kept per map in a table keyed by the two hexes and
level, built on demand and thrown away when a wall or an object changes, as
the table of blocked steps already is. A creature's view out to 12 hexes is a
few hundred lookups.

### Decision 2: cover comes from walls and from creatures

| Corners of the target hex reached | Cover | Effect |
|---|---|---|
| 5 or 6 | none | |
| 3 or 4 | half | +2 to AC and Dexterity saves **(check)** |
| 1 or 2 | three-quarters | +5 to AC and Dexterity saves **(check)** |
| 0 | total | cannot be targeted directly |

- Lines are blocked for cover by anything that blocks *movement and sight*
  (a wall, a shut door, rock), by rails and low walls for half cover only, and
  by a window not at all.
- A creature standing in a hex the centre-to-centre line passes through gives
  half cover **(check)**. That is a table rule, on by default.
- Cover is a modifier, so it goes through the existing hooks: `ac` and
  `save.dex` with a new situation the modifier system is given by the attack
  or save in progress. Two new tags join the closed list: `target.halfCover`
  and `target.threeQuartersCover`. Content that ignores cover (Sharpshooter,
  Spell Sniper, when licensed content arrives) is then just data.
- An area's point of origin applies cover and total cover the same way, from
  the origin instead of an attacker. This replaces the centre-line shelter
  rule for areas.
- Total cover replaces `clear()`. Its message stays: "There is a wall between".

### Decision 3: light is a number per hex, worked out from sources

Each hex is **bright**, **dim** or **dark**.

- A map level has an ambient light: `bright` (daylight, a lit hall), `dim`
  (dusk, moonlight) or `dark` (a cave). A region may override its level.
  Either may instead say `daylight: true` (outdoors): its light is then the hour's, from the world clock
  ([travel.md](travel.md), Decision 14, built as W6b; `packages/rules/src/daylight.js`).
- A **light source** is an object on the map or an item a creature carries,
  with a bright radius and a dim radius in feet (a torch: 20 and 20 more,
  confirmed in the SRD's Adventuring Gear). Carried lights are a field on the
  creature record; the DM's `setLight` action (not `give`, see the build notes)
  is the interim way to hand someone a torch, and equipment states (R10) make
  it proper.
- A source lights a hex if it has line of sight to it (decision 1). Light does
  not pass walls.
- The light at a hex is the best of ambient and every source that reaches it.
- Light is recomputed when a source moves, a door opens or the map changes.
  For a creature carrying a torch that is every step, but only for hexes
  within its radius.

What light does, by the rules **(check all three)**:

- Dim light is Lightly Obscured: Disadvantage on Wisdom (Perception) checks
  that rely on sight.
- Darkness is Heavily Obscured: a creature trying to see something there has
  the Blinded condition for that purpose.
- So attacking a target you cannot see has Disadvantage, and attacking when
  the target cannot see you has Advantage. These are the existing
  `attacker.unseen` tag and a new `target.unseen` tag, now given real answers.

### Decision 4: senses are data on the creature

`senses: { darkvision: 60, blindsight: 10, tremorsense: 0, truesight: 0 }`,
in feet, on the record. Monsters already list them in the SRD.

- **Darkvision**: within its range, dim counts as bright and dark as dim.
- **Blindsight**: within its range, sees without light and sees the Invisible,
  but not through total cover.
- **Truesight**: sees in darkness and sees the Invisible within range.
- **Tremorsense**: knows where creatures touching the ground are within range,
  without seeing them. The SRD says it is not sight, so a creature known only
  by it is still unseen (Disadvantage to attack it); it tells the monster AI
  where a hidden creature is, and does not end the hiding.

One function answers everything else in this spec: `canSee(state, viewer,
target)` returns `yes`, `dim` (seen, but Lightly Obscured) or `no`, from line
of sight, the light at the target's hex, the viewer's senses, and the target's
conditions (Invisible) and hidden state (decision 5).

### Decision 5: hiding is a roll, and finding is a roll or a passive score

The DM's `hidden` switch stays, for setting an ambush by fiat. Beside it:

- **Hide** is an action (checked against the SRD: DC 15, and it requires
  being Heavily Obscured or behind three-quarters or total cover, and out of
  any enemy's line of sight). It rolls Dexterity (Stealth). On 15 or more it
  is hidden, and the total is kept on the creature as the DC to find it.
- A hidden creature has the Invisible condition's benefits against its
  enemies. Its allies see it as before: hidden is per observer, by side. The
  SRD ends hiding as soon as *an* enemy finds it, so no list of finders is
  kept: a found creature is simply no longer hidden (see the S6 build notes).
- **Finding.** The Search action (already built for objects) also finds hidden
  creatures within range whose DC the roll meets. If the table rule for
  passive noticing is on, each enemy's passive Perception is compared with the
  DC when the hider comes into its line of sight.
- **Hiding ends** when the creature makes an attack roll, casts a spell with
  a Verbal component, makes a sound louder than a whisper (the DM's call, by
  the existing reveal action), or an enemy finds it (checked: the SRD's list).
  Being found by one enemy ends it for all, as the SRD says.
- Monsters hide and seek by the same rules. The monster AI gains two
  behaviours only: it does not act on creatures it has not found, and one
  whose stat block has a Stealth bonus may open by hiding.

### Decision 6: players are sent what the party sees now and what it remembers

Three layers, each a table rule so a table can stop at any of them:

1. **Rooms** (built). Regions reveal as the party reaches them. Inside a
   revealed room everything is visible.
2. **Line of sight** (`sight: 'los'`). A creature or object is sent only if
   some party member has line of sight to it. Map tiles and walls stay as
   sent once revealed: that is the party's memory of the place. Creatures that
   leave view vanish from the player's map; the client may show a last-seen
   marker, which is the client's business.
3. **Light** (`sight: 'light'`). As layer 2, and what is seen depends on
   light and senses through `canSee`. Tiles that have never been lit for the
   party are not sent even in a revealed region, so a dark cave is discovered
   by torchlight.

Design points:

- **The party sees as one.** A table shares one view: the union of what its
  members can see. Per-player views ("only you see the goblin") are possible
  later because `view()` already takes a viewer, but they multiply the
  server's work and split the table's attention, so they are not proposed.
- **Region reveal by sight.** With layer 2 or 3 on, a region is revealed when
  a party member has line of sight into it, instead of standing beside it.
  Looking down from a gallery then works.
- **Memory is state.** Which tiles the party has seen is kept per level as a
  set in the game state (`map.seen`), so that it survives a reload and is the
  same for everyone. It only grows, except by the DM.
- **The server stays the authority.** Sight is worked out in the rules
  package, in `view.js` and its helpers. The client never decides what it is
  allowed to know. The tests are the same in kind as for hidden creatures: a
  creature out of sight is in no message to a player until it comes into
  view, and a guessed id answers as if it did not exist.
- **Targeting.** A player cannot target what the party cannot see. A creature
  seen by a companion but not by the attacker can be targeted, with the
  unseen-target penalty, which is what the rules give when you know where
  something is.
- **Cost.** The party's view changes only when a party member moves, a light
  moves, or a door or the map changes. The server keeps the last view per
  table and updates it then, not per message. This also removes most of the
  cost noted in the hidden-information spec, where a full view is built per
  player per update.

## Table rules

| Setting | Values | Default |
|---|---|---|
| `cover` | `on`, `off` | `on` |
| `creatureCover` | `on`, `off` | `on` |
| `sight` | `rooms`, `los`, `light` | `rooms` |
| `passiveFind` (exists) | `off`, `traps`, `all` | `off` |
| `unseenTurns` (after S7) | `say`, `quiet` | `say` |

`sight: 'rooms'` with `cover: 'off'` is today's game, except that total cover
is judged by corners instead of one line.

## What changes for content

- Monsters: `senses` on the record (the content agents entering monsters can
  add it now; the linter accepts it once S4 lands).
- Objects: an optional `light: { bright, dim }` per state, so a brazier can be
  lit or out.
- Conditions: Blinded and Invisible already exist as data. Invisible's
  modifiers move from "always" to "when the attacker cannot see the target"
  and the reverse, using the two unseen tags. Blinded's stay "always", as
  the SRD words them (see the S5 build notes).
- New tags in the closed list: `target.halfCover`,
  `target.threeQuartersCover`, `target.unseen`. `attacker.unseen` exists.

## Known costs and risks

- **Corner tests are an approximation.** A sliver of wall can flip a corner
  count. The DM can always override by setting cover off for a moment or by
  the existing manual tools. Real tables argue about cover too.
- **Light is the expensive layer.** Many torches on a big map mean many
  recomputations. Radii are short, and results are cached per source.
- **Layer 3 changes how a map is drawn.** The renderer needs to dim and hide
  tiles, which is cheap, but it is a visible change the renderer plan must own.
- **Asymmetric sight** is resolved in favour of seeing. The reverse would let
  a creature attack without being attackable, which feels worse.
- **Per-observer hiding** adds a list to every hidden creature and a check in
  every view. It is bounded by the number of creatures in a fight.

## Tasks

| # | Task | Who | Touches | Done when |
|---|---|---|---|---|
| S1 | Line of sight by centre and corners, with height; cached; replaces `clear()` for total cover | Fable | new `sight.js`, `engine.js` | An attack through a doorway works from the side; a pillar blocks; every existing wall test still passes |
| S2 | Cover as modifiers: half and three-quarters from walls and creatures, the two cover tags, table rules | Fable | `sight.js`, `modifiers.js`, `schema.js`, `engine.js` | A goblin behind a low wall has +2 AC and the log says why |
| S3 | Senses on records, in the linter and the monster bridge | any agent | `schema.js`, `content/index.js`, monster data | Darkvision 60 on a monster reaches the engine |
| S4 | Light: ambient per level and region, sources on objects and creatures, light per hex | Fable | `sight.js`, `map.js`, `engine.js` | A torch lights 20 feet bright and 20 more dim, and not past a wall |
| S5 | `canSee`, the unseen tags, Blinded and Invisible through them | Fable | `sight.js`, `modifiers.js`, conditions data | Attacking into darkness has Disadvantage; Darkvision removes it |
| S6 | Hide action, per-observer found lists, Search and passive finding of creatures, AI respects it | Fable | `engine.js`, `ai.js`, `view.js` | A rogue hides behind a pillar and attacks with Advantage; a search finds a hidden goblin |
| S7 | Views by line of sight and by light; seen-tile memory; region reveal by sight; the party's view cached on the server | Fable | `view.js`, `space.js`, `tables.js` | A goblin that walks behind a wall leaves the player's messages; a dark cave is sent as it is lit |
| S8 | Renderer: remembered but unseen tiles dimmed, light shown, last-seen markers | any agent, after the renderer plan | `render.js` | A player can tell what is in view from what is remembered |
| S9 | UI: Hide button, cover and light shown when aiming, the table rules in the DM panel, ambient light in the map editor | any agent | `app.js`, editor | A player sees "half cover" before attacking |

S1 and S2 are worth having on their own and change nothing a table must opt
into. S4 to S7 are the dark-cave work and depend on each other in that order.

## Build notes

- **Corners sit a little inside the hex** (S1), at nine tenths of the way out, so
  a wall on a hex's own far edge is not counted as in front of it. A corner
  counts only if it is on the target's own side of any wall that cuts through
  its hex, which matters for traced walls that do not follow hex edges.
- **Lines run at mid-body height** (S1), 2.5 ft above each creature's feet. A
  wall stops a line if the line is below the wall's top, 10 ft, where they meet.
- **Solid hexes (rock) do not block sight yet** (S1). Only walls, shut doors and
  floors do.
- **Cover is added directly** (S2) to Armor Class in the attack roll and to a
  Dexterity save, and the attack or save event carries `cover` so the log can
  say why. The two cover tags are in the vocabulary and judged, for content that
  will later ignore cover.
- **A trap's own attack ignores cover** (S2): it has no place to be judged from
  that would be fair.
- **Creature cover** (S2) is given by a creature whose hex centre lies within
  1.5 ft of the line between attacker and target, and not by one next to the
  attacker's own hex end or the target's.
- **Light** (S4). A level and a region may carry `light`: `bright`, `dim` or `dark`; a region's
  wins over its level's, and with neither a place is bright, so every existing map is lit as
  before. The DM sets them with the `level` and `region` map edits (`light: null` restores the
  default). A thing on the map gives light in a state that has `light: { bright, dim }` (the
  brazier and the campfire: 20 and 20, as a torch). A creature carries `light: { bright, dim }`,
  set by the DM action `setLight` with an item from `content/lights.js` (SRD gear: Candle 5 + 5,
  Torch 20 + 20, Lamp 15 + 30, Hooded Lantern 30 + 30, or 0 + 5 with the hood lowered) or with
  radii; `item: null` puts it out. The map editor sets ambient light with the same edits (Levels: a Light selector for the level; Rooms: one for the room, "Same as the level" by default), and Properties has a lit/unlit button for a thing that gives light. The Bullseye Lantern's cone is not supported. Distance to a
  light counts height by the `vertical` table rule.
  **A player lights his own** (#2010, KT47 finding 3). The one who plays a creature may send `setLight` with an
  `item` (never radii) for it when its gear carries that light: a name of Torch, Candle, Lamp or Hooded Lantern,
  or a pack that holds one (Explorer's, Dungeoneer's: Torches; Burglar's: Candles and a Hooded Lantern; Priest's,
  Scholar's, Diplomat's: a Lamp). `item: null` puts out a light that came from an item. Priced by the SRD: out of a
  fight nothing; in one, lighting takes a Bonus Action ("Tinderbox": lighting a Candle, Lamp, Lantern or Torch),
  the hood of a lit Hooded Lantern a Bonus Action ("Lantern, Hooded"), and putting out burning Oil in a Lamp or
  Lantern the Utilize action ("Fuel"). A Torch or Candle put out costs nothing: the SRD names no price. No Tinderbox
  is asked for (the SRD does not say a flame cannot be had otherwise). A light of radii, or one the DM set, is the
  DM's to put out; he keeps every power, free of cost, and the desk's override box has "Give a torch" beside Condition.
  Not modelled: a Torch burns for 1 hour and Oil for 6 hours, and a lit torch takes no hand.
- **Seeing is not reaching** (S4). Light, and from S5 sight, go by `inView`: the S1 lines stopped by
  anything that blocks sight (walls, curtains, shut doors, floors), where cover and total cover go
  by what blocks movement and sight. So light passes a window or a rail, and a curtain stops it.
  Light is kept per source and position and thrown away when a wall, door or the map changes; a
  carried light that moves is a new source, worked out only for the places asked about.
- **`canSee`** (S5) is `sees(state, viewer, target)` → `{ see, why }`, with `see` one of `yes`,
  `dim`, `no` and `why` one of `blinded`, `out of sight`, `invisible`, `dark`, `dim` (S6 adds
  `hidden`). In order: Blindsight in range and no total cover sees; Blinded sees nothing; no
  `inView` line from any part to any part sees nothing; Invisible is unseen except by Truesight in
  range; Truesight in range sees whatever the light; otherwise the best light over the target's
  hexes, raised one step by Darkvision in range. The viewer's own light does not matter.
  Tremorsense plays no part: the SRD says it is not sight (resolving the audit's point on decision 4).
- **Unseen Attackers and Targets** (S5) are worked out in `rollMode` for any attack: Disadvantage
  when the attacker cannot see the target, Advantage when the target cannot see the attacker, with
  reasons such as `target in darkness`, `attacker out of sight`. When the cause is Blinded or
  Invisible the condition's own data gives the reason instead, so it is said once. A trap has no
  eyes: it never sees its target and is never unseen.
- **Blinded and Invisible** (S5), checked against the SRD. Invisible's attack effects carry the SRD's
  "if a creature can somehow see you, you don't gain this benefit", so they now hold only `when` the
  tags say so: `attacker.unseen` on its attacks, the new `target.unseen` on attacks against it.
  Blinded's attack effects carry no such clause in the SRD, so they stay unconditional, even for a
  Blinded creature with Blindsight; its "can't see" is `canSee`'s. Decision 3's "(check all three)"
  and the "what changes for content" note are corrected accordingly.
- **"Can see" elsewhere** (S5): Dodge's Disadvantage holds only against an attacker the dodger can
  see, and neither benefit holds while it is Incapacitated or its Speed is 0 (engine-only tags
  `attacker.seen` and `self.canDodge`, not in the content vocabulary). Ranged attacks in close combat
  count only an enemy that can see the archer. An Opportunity Attack is made only at a creature the
  attacker can see.
- **Hiding** (S6) is `hiding: { dc }` on the creature, set by the action `hide`. It is judged
  against the enemies the hider can see itself ("if you can see a creature, you can discern whether
  it can see you"): each must be unable to see it (by `canSee`, ignoring its hiding) because it is
  dark there for them or something blocks sight, or must have three-quarters or total cover against
  it. An enemy the hider could not see, but that sees it with less cover, finds it at once. So a
  player is never told about a watcher they could not know of by being refused. In a fight Hide
  takes the action, or the Bonus Action with Nimble Escape (the goblin's).
- **Per observer collapses** (S6). The spec proposed a list of who has found a hidden creature. The
  SRD ends hiding when any enemy finds it, so the list would never hold anyone: hidden is by side
  (`hiddenFrom`: hiding, and on another side), and a found creature stops hiding.
- **Finding** (S6). Search finds every hiding enemy the searcher could see but for its hiding, at
  any distance, whose DC its Wisdom (Perception) total meets; one seen only in Dim Light is judged
  with Disadvantage from the same dice. After every action, an enemy that can see a hider anyway
  (Blindsight or Truesight in range) finds it, and with the table rule `passiveFind: 'all'` so does
  an enemy whose passive Perception (5 less in Dim Light) meets the DC while it has the hider in
  view; `traps` and `off` do not look for creatures. A party member walking onto a hidden creature's
  hex stops beside it and finds it, in a fight too.
- **What else hiding does** (S6). It gives Advantage on Initiative (it is the Invisible condition),
  keeps a creature out of the table's engage distance (neither a hidden walker nor a hidden enemy
  starts a fight by being near), and is kept through the start of a fight. To players a hiding
  monster is concealed exactly as one the DM hid: absent from views and events, and refused as
  "No such creature." The `hidden` switch stays the DM's.
- **The monster AI** (S6) leaves out of its choices any enemy hiding from it, unless Tremorsense
  pinpoints it (both on the ground, within range). A monster whose stat block gives a Stealth bonus
  opens by hiding in round 1 if it may hide where it stands (with Nimble Escape, as a Bonus Action).
  In the valley in daylight nothing can hide, so it plays as before.
- **The record knows what was unseen** (S6). Each timeline entry carries `unseen`, the creatures it
  names that players did not know of when it happened; `viewEvents` treats them as unknown in that
  entry whatever is known of them later, and never sends `unseen`. So a goblin found later does not
  bring its hidden movements into a player's history. (Hidden-information's "known limit" about
  earlier entries no longer holds for new entries.)
- **Views by sight** (S7) are the table rule `sight`: `rooms` (the default, and exactly what was
  built before: `vision.js` is not consulted), `los` or `light`. The party's view is worked out in
  `packages/rules/src/vision.js` as `partyView(state)`: the creatures some party member who is up
  can see (`los`: a sight-only line from any part to any part; `light`: `canSee`), and the tiles in
  someone's line of sight, found by spreading out across tiles from each member (40 hexes at most)
  and testing each; a tile is looked past only if it is itself in view. Under `light` a tile counts as
  made out only if it is lit for that member (Darkvision, Truesight and Blindsight in range count).
  It is kept beside the state and rebuilt only when something it depends on changes: a creature's
  position, size, conditions, senses, light or hiding; a wall, door or object state; the map,
  levels, regions or their light.
- **Memory** (S7) is `map.seen = { tiles: { [level]: [cols] }, objects: { [id]: state } }`, written
  by the engine after every action under `los` and `light` (never under `rooms`). It only grows; the
  DM's map edit `{ op: 'forget', level? }` clears it. Under `light` the tiles sent are the revealed
  ones the party has made out; under `los` tiles are sent by region, as under `rooms`. A thing on the
  map is sent as it is while a tile it touches is made out, and as it was when last seen otherwise;
  one never seen is not sent. A door counts as seen once a tile beside it is sent, so a revealed
  room shows its doors. Events about a thing (opened, set off, noticed) are sent only while it is in
  view. A region's outline is sent, under `light`, only where its tiles are.
- **Region reveal by sight** (S7). Under `los` and `light` a region is revealed when a party member
  has a line of sight into it, from any distance, in the walk as it happens and after every action;
  it replaces standing beside it. Under `light` a region revealed in the dark sends nothing until lit.
- **What players are told** (S7). A creature the party cannot see is concealed exactly like one the
  DM hid: absent from views, events and the record, out of the fight order players see (how its
  turn is shown is under "Unseen turns" below), and a guessed id is answered "No such creature." A creature walking into
  view is sent with the part of its path the party could see; an area's hexes only where tiles are
  sent. The record notes with each entry the creatures players did not know of then (S6), so its
  entries stay as they were seen. A player's view under `los` and `light` carries
  `sight: { rule, now, light? }`: the tiles in view now and, under `light`, which of them are dim or
  dark, for the renderer to dim remembered tiles and darken dark ones.
- **Targeting** (S7) follows from the above: what the party cannot see cannot be named; what a
  companion sees can be, and the rules give the attacker the unseen-target Disadvantage if it
  cannot see it itself. A party member stepping onto a creature the party cannot see stops beside
  it, as with a hidden one. Under `los`, Invisible creatures in a line of sight are sent (layer 2 is
  line of sight only); under `light` they are not.
- **The server** (S7) builds the players' view once per change of a table and gives it to every
  player, each copy adding only that player's handouts, and diffs from one shared snapshot.
- **Unseen turns** (after S7). When a creature players cannot see takes its turn, they are told what
  a DM at a table would say, and no more: the order they are sent shows one slot `{ someone: true }`,
  placed after the last creature they can see that comes before it, and points the turn at it; the
  `turn` event is `{ type: 'turn', round, someone: true }`. A run of such turns one after another is
  one slot and one event (an unseen turn is told only if the turn before it, as the record has it, was
  one players saw), so how many unseen creatures there are is not told. Budget and flags are zeros
  while it lasts. The table rule `unseenTurns` is `say` (the default) or `quiet`: nothing is said and
  the order shows no one's turn. What still shows is in DEBT P15.
- **Several levels** (after S7). The property tests also play a hall of three levels: a gallery
  10 ft up reached by a stair of rising tiles, a cellar 10 ft down reached by a ladder through a hole
  in the floor, and a door. The cellar floor is seen down the hole, which reveals the cellar; a
  creature under the floor beside the hole is not seen from above.
- **Not built from S7**: last-seen markers (the client's, per the spec); ambient light in the map
  editor's level form (the DM panel sets it on the selected creature's level); the renderer shows
  remembered and dark tiles by colour only (S8 owns the rest).

## Build notes: S8 light sources (design)

Design note for #1983, the part of S8 / renderer R13 still open (remembered tiles and last-seen markers are built, #1961). No code yet. Read for it: `vision.js` (`partyView`), `sight.js` (`lightSources`, `lightAt`, `shine`), `view-map.js` (`shownMap`: what `sight` carries), `view-seen.js` (`seenRecord`, the creature's `light`), `content/lights.js`, `content/srd52/objects.js` (brazier, campfire: states `lit`/`out` with `light`), and on the client `three-build.js` (`buildTerrain`: `seenShade`, `tintOf`, `sightSig`) and `render-three.js` (the terrain shader at the top, `u.light`, `shadowLevels`, `modelCap`, `isPhone`).

**What is built.** A player under `sight: 'light'` is sent `sight: { rule, now, light }`: the tiles in view and which are `dim` or `dark` (bright is the absence of an entry). `seenShade` multiplies a tile's colour by 1 / 0.7 / 0.38 and by 0.5 if remembered. Nothing is drawn where a light is, and the three steps show as steps.

**Decisions.**
1. **What counts as a source a player is shown.** Only one the view already sends: a creature in `entities` whose `light` is sent (a creature the party sees, or its own), and a map object in `map.objects` whose sent `state` has a `light` in the content table, drawn while it is in `sight.now` and, if only remembered, not as a light at all (a remembered brazier keeps its flame mesh, as last seen, but lights nothing). Never a source the view does not send: no source is placed from `sight.light` alone, and a hidden creature's torch, a Daylight sphere (`terrain.light` is withheld, `view-fields.js`) and a zone's `glow` (not sent) light tiles by the baked term only, never as a point.
2. **No new wire field.** The server already works out, by `lightAt` over `lightSources(state, { party: true })`, which tiles in view are dim or dark; the client trusts that and only adds look. So no `twin()` test is needed beyond S7's; if a later stage wants a field, it needs one.
3. **Two parts, the baked term and a few real lights.** A phone with many torches cannot afford a light each. The *baked term* is per-tile-corner colour in the ground mesh built by `buildTerrain`, which costs nothing per frame (the mesh is rebuilt only when `sightSig` changes). The *real lights* are at most `LIGHT_CAP` warm points in the terrain shader: 4 on a desktop or tablet, 2 on a phone (`isPhone`), 0 at the governor's last step (`half`, with the model cap) and when the player turns them off. They are a fixed uniform array (`uPts[4]`, position and radius, one colour), not three.js `PointLight`s, so the shader is one loop with no new passes. The nearest to the camera's focus win, with a short fade (about 0.25 s) in and out so a source does not pop when the focus moves.
4. **How bright and dim read.** Per source, by hex distance to the tile (5 ft a hex, through `gridOf` so squares work): full warmth to the bright radius, falling to half at its edge and to nothing at bright + dim (a torch: 20 ft, then 20 more). Warmth only tints; the brightness stays the server's three steps, and the tint applies only where the sent light is above the ambient the map carries for that level or region (`level.light`, `region.light` are in the map document), so a tile in a lit hall is not warmed by a torch that is not why it is lit. The baked term averages the shade over the corners of in-view neighbours only; a remembered neighbour does not smooth a tile, so the edge of what the party sees stays sharp.
5. **Darkvision.** A tile in `now` whose sent light is `dark` can be in view only through Darkvision, Truesight or Blindsight, so it is drawn grey (desaturated about 60 %), as renderer.md Decision 6 says. No new data.
6. **The hour.** The real lights add on top of the hour's grade (`u.grade`, `u.sky`), so a torch outdoors at night shows; the baked term multiplies as now.
7. **The DM's screen.** The DM is sent the whole state and no `sight` (`view()` returns `state` for the DM), so nothing is dimmed by default. The DM sees every source and the real lights apply to the same cap. Under the rule `light` the DM gets lit and dark ground by computing it on the client with the shared `lightSources` and `lightAt` (`./shared/sight.js`, which `app.js` already imports), over the visible tiles only, cached by the map's signature. The "see as the party" toggle (R13) feeds `buildTerrain` that party-shaped `sight` instead; it is the stage-2 follow-up if the first stage leaves it out.
8. **Phone.** A touch device never gets more than 2 real lights, and the governor drops them before any pixel ratio; the baked term has no per-frame cost. The tile shader gains one 4-iteration loop only when the page is on `light` and a source is near; otherwise a `#define` leaves it out.

**Stages** (each render-M; each lands with `npm test`, `npm run build` and the passes named).
- **S8a. The baked term.** `buildTerrain` takes smooth per-corner shade, warm tint within each sent source's radius, grey for Darkvision tiles. Pure, so tested in Node in `packages/client/test/render-three.test.js` (a torch in a dark cave: bright ring warm, dim ring half, past it dark; a wall hides a remembered tile's neighbour; a source not sent adds no tint; square grid). The pass that pins it: `SMOKE_ONLY=three-parity` (the golden must not change under `rooms`) and `SMOKE_ONLY=three` with a `light` game from a script in its own step (swiftshader screenshots at 1280x800 and 390x844, no page errors).
- **S8b. Real lights and flames.** The `uPts` loop, the cap and its governor and phone rules, the fade, a flame mesh on a lit object, and the DM's client-side lighting. Test: pure chooser of the nearest N (`chooseLights`, like `chooseModelled`) in `render-three.test.js`, the cap per device, none when a source is not in view; smoke `three` again, and the `shadowLevels` cases in `render-three.test.js` extended for the light cap.

**Build notes: S8b (#2005).**
- **Why the torch did not warm the floor (KT45 finding 2).** `litLook` warms a tile only where the sent light is above the map's ambient there, and read the ambient with `ambientAt(map, ...)`. A player's map is sent with no `light` on its levels or regions (`view-map.js`), so on the client every level read as `bright` and no sent light was ever above it: the lit tiles got the brightness step but no cast. S8a's test passed because it used the raw map with `level.light = 'dark'`. Fixed in `three-build.js` without a new wire field (Decision 2): where the map does carry an ambient (the DM's, a test's) it is used; otherwise the ambient of a level is the brightest sent light of a tile in view that no sent source reaches. A tile lit by a source that is not sent can only raise that guess, so the cast is withheld, never wrongly added. A level with a lit hall and a dark cellar under the same `levels` entry is not told apart on the player's side; sending `light` on levels and regions would, and is a `view-map.js` change for a later stage.
- **Built.** `uPts[4]` and `uPf` in the terrain shader and in the pawns' shader, behind `#define LIGHTS`, which a program has only while some point is lit (so a table not on `light` runs the programs it always did: the three-parity golden is unchanged under `rooms`). `LIGHT_CAP` 4 on a desktop or tablet and 2 on a phone, 0 at the governor's last step and when turned off (`lightCap`, `?lights=off` or the device preference `hextable.lights`, or the page event `hextable-lights`); `chooseLights` (the nearest to the camera's focus, the 15 % lean of `chooseModelled`); `fadeStep` (0.25 s in and out); a 2 % slow flicker off with reduced motion, redrawn about eight times a second only while a light is lit; `th.torch` read for the colour (default `WARM`). A carried light follows its bearer's drawn place, and lights the pawns through the same loop. A flame (a bowl and two cones) on each lit map object, as last seen. For the DM, who has no `sight`, a point for every source on the map when the table is on `light`.
- **The DM's desk shows the lights (#2013).** On the desk of a table on the rule `light` (the view carries no `sight`), every creature that carries a light is drawn with two faint rings on the floor in the torch's warm colour (the bright radius, and the dim ring at bright plus dim, fainter) and a small flame over its head; the pieces follow the bearer's drawn place. The DM's floor stays fully lit. Under any other rule, and for a player, nothing changes. Renderer only (`deskLights`, `buildDeskLight` in `three-build.js`; `#syncDesk` in `render-three.js`); map objects that give light keep their own flame and are not ringed. The party's dimmed ground for the DM and the "see as the party" toggle are still left (below).
- **Left for a follow-up.** The DM's lit and dark ground computed on the client (Decision 7, second half: `lightAt` over the visible tiles, cached by the map's signature, and the "see as the party" toggle): the DM sees the real lights but not the dimmed ground. The Settings control for `hextable.lights` (`settings.js`). Models drawn from a pack are not lit by the points (they have their own materials); pawns are. A point of light is not stopped by a wall: it glows on a floor through one, but the ground there is only drawn as the party sees it, so the glow is as dim as that ground.

**Open questions, with the default taken.**
- Warm tint colour and flicker: a theme field (`th.torch`), default a warm orange `[1.0, 0.62, 0.3]` and a 2 % slow flicker, off under reduced motion.
- Should a remembered tile keep its last warm tint? Default no: remembered is grey-dim only, as it is today.
- Do carried lights light the creature's own pawn? Default yes, through the same loop, since pawns share the shader.
- A Bullseye Lantern cone or a zone's light as a point: not drawn as a point (not sent); baked term only.

## Build notes: a closed keep and what is not yet explored (#2032, renderer only)

No state and no engine change: the renderer reads what the view already says (regions revealed, `map.seen` for the light rule) and the map's own levels. Code: `floors.js` (`buildings`, `covered`, `insideOf`, `riseOf`, `markBuildings`), `three-build.js` (`keepOf`, `shutIn`, `exploredAt`, `cutSetFor`'s `opened`, `buildTerrain`/`buildWalls`/`buildFlames` `mist`), `render-three.js` (`#keep`). Test: `packages/client/test/closedkeep.test.js`; pass `SMOKE_ONLY=three`.

- **A building** is a run of hex columns that have a roof over a floor: a surface more than 5 ft above another in the same column (an upper storey, a roof tile, the ground over a cellar), joined across hex sides. **A creature is inside** when the surface it stands on has one over it. A room with no tile over it (a yard, a hall the map gives no roof) is open to the sky and is no part of a building: the map has to say it has a roof.
- **Closed.** While no creature of the party, and not the one the app has selected, is inside a building, the renderer draws every level (the app's ceiling is not applied), no wall is lowered by the camera, and each wall stands up to the floor above it (`riseOf`) so a storey has no gap. A creature inside a closed building is not drawn, named or picked.
- **Open.** When one is inside, the app's ceiling applies as before (floors above whoever is looked at lift away) and the camera's cut-away lowers the walls between the camera and a room. One ceiling serves the map, so one creature inside opens every building on it.
- **Unexplored.** For a viewer drawing a player's eyes (a player's seat, `barRule.dm === false`; the DM's desk is sent everything and draws it: it can ask for the same look with `?look=players` on the address or `hextable.look` = `players` in the browser's storage), a tile of an open building whose region is not revealed (under the light rule: not in `map.seen`) is drawn as one even grey block (`MIST`, the height of a wall) with no floor; the walls, doors, flames and objects inside it and the creatures on it are left out. A wall on the edge of an explored room stays. A player's map holds only the tiles they were sent, so for them the mist is only ever a tile the view did send but the party has not made out.
- **Not done.** The DM's in-app toggle for the players' look needs `app.js` and `renderer.js`. (The first note here, that a player's seat could not be drawn a whole closed keep, is #2034, below.)

## Build notes: the shell of a building, so a player sees the keep closed (#2034)

A player is sent no tile of a region that is not revealed, so before this the unexplored rooms and the roof of a keep were absent from a player's map and only walls beside what they were sent could be drawn. The view now adds one field to the map a player is sent, `map.shell` (the DM's own map has none). View only: no state change, no state version, no migration. Code: `view-map.js` (`shellOf`), `view-fields.js` (`SHELL_FIELDS`), `render-three.js` (`#buildShell`, `shellTop`). Tests: `packages/rules/test/view-shell.test.js`, and the twin `packages/server/test/twin-building-shell.test.js`.

- **What it is.** The shell is what can be seen from outside a building: a footprint, one ground height, one top height, and the outer wall line with its doors. `shell = { tiles: [{ k, base, top, b }], walls: [{ a, b, z0, z1, kind, bld }] }`. A building is what the renderer calls one (floors.js `buildings`): hex columns with a surface more than 5 ft above another, joined across hex sides. `tiles` is every column of its footprint; `base` (the ground it stands on) and `top` (its height) are the same for every column of one building. `walls` is every piece of wall (kinds wall, window, curtain; not a rail) with the footprint on one side and none of it on the other, each from `base` to `top`; over a door that is sent as an object the wall stands from a door's height (10 ft) to `top`. Only a door counts of the objects (a chest or lever on an edge is no wall).
- **What it is not.** It carries no tile type, lift, region, room or level name, no wall inside the footprint, no object, no creature. It is built from the shape of the map alone (levels, tile heights, walls), so what is inside does not change a byte of it; the twin varies a creature (alive, dead), an object and the names of rooms and levels, and every player is sent the same bytes. It fails when a tile carries its room's name (tried).
- **Derived so that nothing strictly inside or below it can change it (second review of #2034).** Things are dropped, never moved to the nearest value that would hide them.
  - *Sent is decided per column.* A column of which any tile is sent (any level) is no part of the footprint, gives no roof and no height; the footprint is the columns nothing was sent of. A building of which every column has a tile sent has no shell (a floor not sent over ground all seen is a balcony), and a keep with all its ground sent and a tower of unsent columns beside it is told of as the tower alone.
  - *Ground.* The ground of a column is the lowest ground sent of the nearest columns that have one (ring by ring; how a sent column gives its ground is under "Ground, again" below). Every surface of the map below it is dropped, not raised to it: a cellar, a vault or a pit is not a floor of the building, a column with one is the column without it, and a column with only a roof is not roofed by a floor under the ground. A column is roofed when the surfaces left span more than 5 ft. `base` is that ground (the lowest of the building's), never the building's own floor, so a keep raised over the lawn tells nothing of what is under it.
  - *Top.* The top of a building is the highest surface of its outer columns (those with a neighbour that is not of the building): its silhouette, which is seen from outside, such as a tower on the wall line. A surface over an inner column, or a floor between the roof and the ground, is not told.
  - *Walls.* They come only from the building's ground floor, the level of lowest own height that has a surface of the building at or above the ground, and each is drawn from `base` to `top`. A wall of an upper storey or an attic is never one of the shell (its kind or ends cannot show an attic, its height or its windows), and a hidden pit or cellar level has none either. The wall over a door that is sent as an object is a lintel from 10 ft to `top`.
  - The twin varies a level at -20, -6 and -2.5 under the lawn and under a keep whose floor is 3 ft over the lawn, a pit tile in a column, a column of only a roof with a floor at -3, an attic with window walls on other ends, a keep with all its ground sent with floors of other heights and a tower beside it, the walls inside, and a chest and a door on an outer edge.
  - *Ground, again (review 3).* The ground a sent column gives is the surface of the level most of the sent tiles are of among those it has a tile in (on a tie the lower), not its lowest tile: a cellar the party has explored beside the keep is no ground, so a hidden level at -6 or -3 under a keep or yard column is dropped as any level under the ground, and its walls with it. The nearest ground of each column is found in one pass outward from the sent columns (at most 40 rings; the lowest of the nearest), so a hidden block of 60 by 60 columns of three levels costs tens of milliseconds, not seconds (a test pins it under 1.5 s). A cellar the party was sent with no sent ground above it in its columns is ground to the shell (it cannot be told from low ground).
  - *Limits.* The highest surface of a column is its roof, so a hidden floor that is the only one over a ground floor makes the building (it cannot be told from a roof). A hidden floor above the known ground but lower than the keep's own floor (a shallow cellar not under the ground) is a floor of the keep, and a second level at the height of the ground floor is part of it. A fully explored keep has no shell: once every column of it has a tile sent the map's own tiles and walls are all the player is sent, and a keep part explored is told of by the columns not yet explored. A hero standing in an explored room of it is not inside by the shell (that room is not in it): the unexplored columns stay closed. A building whose own floor lies lower than every tile sent beside it (a keep dug into a slope) is drawn from the sent ground. A keep part explored gets the `top` of its unexplored columns from the outer ones: it may rise when a column beside a sent one is explored (the outer columns are then others), and a building's `base` and `top` are of the columns nothing was sent of, so they can move as the party explores. A roofless courtyard (columns with a floor and nothing above it) is a hole in the footprint, not part of it.
- **A door in an outer wall** is a piece of wall in the shell (its state is not told) until it is sent as an object, which happens as for any door once a tile beside it is sent; the shell then leaves its doorway. A door hidden as a wall is a wall already.
- **When it is sent.** For a building once a tile of it, or beside it, is sent (under the light rule: made out). A keep nobody is by is not told of. A map's maker cannot keep a building secret once the party stands beside it: that is what standing beside it shows.
- **Limits.** An outer wall is found by sampling 1.5 ft to each side of the line, so it has to run along the footprint's edge (as the stock maps and traced keeps do); a wall through the middle of an edge hex is not found and leaves a gap. A column with a roof but no floor above the ground under it is the footprint's only kind of hole: a roofless court shows as a hole in the roof, as it would from above.
- **Drawing it** (renderer only). While no creature of the party (or the one the app looks at) is inside, the shell's roof is drawn over each column the map sent no surface that high in, and the walls stand to the top: the keep is closed whole. A creature is inside by the shell when its column is the shell's and its floor is more than 5 ft under the roof, since a player's map holds no roof over a room it was not sent: the building then opens as in #2032 (the app's ceiling applies, every building is open) and a column of the shell that nothing at all was sent of is drawn as the grey mist block, with no wall of its own.
