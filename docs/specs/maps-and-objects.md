# Spec: maps and objects

Status: agreed. Built so far: M1 (map document, levels, height in positions), M2 (walls and doors), M3 (regions and reveal), M4 (objects, triggers, hidden things), M5 (checks and finding), M6 (height in play), M7 (size and footprints), M8 (the editor), M9 (assets, handouts, private notes, level pictures), M10 (trace), M12 (Universal VTT import) and M13 (objects). M11 beyond private notes (scenes) and M14 are open. Owner of the design: Claude (Fable).

Covers what a map is, buildings and caves, walls and doors, floors and
height, creature size, objects with states (doors, levers, chests, traps),
finding hidden things, revealing a place room by room, handouts, and scenes
for conversation. It also covers how maps get into the game.

It replaces decision 5 ("one model of space") and task R9 of
`rules-expansion.md`, which described height and size on their own. They
are designed here together with walls and floors because all three change
what a position is.

Rule details marked **(check)** are from memory of the SRD 5.2.1 and must be
confirmed against its text before coding.

## Where we are

A map today is one flat sheet of hexes: `map.tiles["q,r"] = { t, h }`, where
`t` is a terrain type and `h` a height used only for looks. A creature's
position is `{ q, r }`. There are no walls, no doors, no floors, no objects,
and every creature fills one hex. Players are sent the whole map.

The questions this spec answers came from play:

- How does a party check for a secret door, or fall into a pit trap?
- How do we show a puzzle, or run an interview with an NPC?
- How do we run a building or a cave, and how does one get into the game?

## Goals

1. A DM can run a multi-floor building or a cave with rooms that are
   revealed as the party explores.
2. Doors, levers, chests and traps are things on the map with states, and
   the engine runs them from data in the same step vocabulary as spells.
3. Hidden things stay hidden from players' browsers until found, by a
   search, by passing close, or by the DM.
4. A map made elsewhere can be brought in, and a map made here can be saved,
   shared and reused.
5. Conversation, puzzles and private notes have a place at the table that
   does not pretend to be combat.
6. Everything already true stays true: one `apply()`, pure and replayable,
   and views decide what players are sent.

Not in this spec: line of sight, light and cover (the sight spec, which
builds on the walls defined here), mounts and vehicles, weather, and
generating maps with AI beyond naming where it would plug in.

## The seven decisions

### Decision 1: a map is a document, separate from the game

A map is one self-contained JSON document:

```js
{
  format: 1, id: "old-watchtower", name: "The old watchtower",
  hexFeet: 5,
  levels:  [ { id: "ground", name: "Ground floor", z: 0,  tiles: { "0,0": { t: "stone" }, ... }, image: null },
             { id: "upper",  name: "Upper floor",  z: 10, tiles: { ... } },
             { id: "cellar", name: "Cellar",       z: -10, tiles: { ... } } ],
  walls:   [ { id: "w1", level: "ground", a: [x1, y1], b: [x2, y2], kind: "wall" }, ... ],
  objects: [ { id: "o1", def: "door-wooden", level: "ground", at: { q: 2, r: 0 }, edge: 3, state: "closed" }, ... ],
  regions: [ { id: "hall", name: "Entrance hall", level: "ground", hexes: ["0,0", "1,0", ...] }, ... ],
  starts:  [ { level: "ground", q: 0, r: 0 } ],
  assets:  { "bg-ground": { kind: "image", bytes: 184213 } },
}
```

- A table's game state holds its own copy of the map it is playing on, plus
  what has changed in play (which doors are open, which regions are
  revealed). Editing the copy never changes the saved original.
- A map can be exported to a file, imported, kept in a library on the
  server, and shipped inside a content pack as part of a scenario.
- The current generated valley becomes a map document with one level. Its
  generator stays as one way of making a map.
- `format` is the document's own version, with its own `migrate`.

### Decision 2: position has height, and floors are levels

A creature's position becomes `{ q, r, z }`, with `z` in feet.

- A **level** is a sheet of hexes at a base height `z`. A tile may add its
  own offset (`h`, in feet) for slopes, steps and rubble. Standing on a tile
  puts a creature at `level.z + tile.h`.
- A creature is either **standing** (its `z` matches a tile under it, on
  some level) or **in the air**. Nothing else is stored: which level it is
  on is worked out from `z`.
- Moving between neighbouring hexes on foot is allowed when the height
  difference is small. Proposed: up to 2.5 feet is free, up to 5 feet is
  Difficult Terrain, and more needs climbing **(the thresholds are a design
  choice, not SRD text)**.
- **Stairs and ramps** are simply tiles whose offsets rise from one level to
  the next. **Ladders, ropes and trapdoors** are objects that connect two
  positions (decision 4).
- **Water can change** (#849, E3). A tile may carry `dry`, the tile it was before water covered it (`tides.js`; the linter checks it as a tile): a tile's height is
  still `level.z + tile.h`, but a `water` tile's can rise and fall, and the `water` action rewrites it. Nothing else about the format changed.
- **Movement modes.** A record has a speed per mode: walk, climb, swim, fly,
  burrow, plus `hover`. Climbing a tree, a wall or a ladder and flying are
  the same mechanism moving through `z`, which is why fighting from a tree
  or a balcony needs no separate code. Swimming is the same again (#836,
  `docs/specs/fly-swim-control.md`, "Build notes (E1)"): a water tile has a
  `depth` (map format 3), a position between its bed and its surface is in the
  water, and a creature swims through it in 5 foot steps level, up and down
  (5 feet a step from a Swim Speed, 10 from the walking Speed without one).
  Under the surface it also holds its breath, fights as the SRD's "Underwater
  Combat" says, and has Resistance to Fire (#840, "Build notes (E2)").
  Burrowing has no rules yet.
- **Distance** uses all three axes. How vertical distance combines with
  horizontal is a table rule, since tables differ.
- **Falling.** A creature with nothing under it and no way to stay up falls
  to the next tile below and takes falling damage **(check amounts and
  limits)**. That covers a flyer knocked Prone, a floor that gives way, and
  a pit.
- A tree, a ledge or a bridge is a small level or a single raised tile: a
  place to stand at a height, with whatever is under it still usable.

### Decision 3: size is a footprint

Size (`tiny` to `gargantuan`) is data on the record. Each size has a
footprint: the set of hexes it fills, anchored on one hex, and a height in
feet.

- Proposed footprints: Tiny, Small and Medium fill one hex; Large three;
  Huge seven; Gargantuan twelve. The table lives in the content pack.
- Movement, reach, areas, opportunity attacks and "is this hex free" all
  work on footprints. Several Tiny creatures may share a hex.
- A creature fits through a gap only if its footprint does; squeezing
  follows the size rules **(check)**.
- One creature can be **attached to** another (grappled and dragged,
  swallowed, carried, later mounted): its position follows the other's.

### Decision 4: walls are line segments; the hex grid is derived from them

A wall is a line segment in map coordinates on one level, with a kind:

| Kind | Blocks movement | Blocks sight |
|---|---|---|
| `wall` | yes | yes |
| `window` | yes | no |
| `rail` (low wall, fence) | yes | no |
| `curtain` (also fog, foliage) | no | yes |
| `door` | when closed | when closed (a door is an object with a wall of its own) |

- Movement between two neighbouring hexes is blocked if a blocking segment
  crosses the line between their centres. The engine works that out once
  per level and keeps a table of blocked edges, rebuilt when a wall or door
  changes.
- **Why segments and not "walls on hex edges".** Painted walls can still
  snap to hex edges, and those are just segments that happen to lie on
  them. But maps traced from an image or imported from another tool have
  walls wherever the picture has them, and most published maps are drawn on
  squares. Segments hold both without loss, and they are what the sight
  calculation will need.
- **Solid hexes** remain: rock, deep water, a pillar. A cave is mostly solid
  hexes with open ones carved out, which is quicker to paint than walls.
- A square-grid map under a hex grid never lines up exactly. A corridor one
  square wide may be one hex wide in places and blocked in others. The
  editor shows blocked hexes while tracing so the DM can nudge a wall, and
  the DM can mark any hex open or closed by hand. This is a known cost of
  choosing hexes.

### Decision 5: objects are data with states, and they act through effect steps

An object is something on the map that is not a creature: a door, a lever,
a chest, a statue, a trap, a campfire, a ladder. Like spells and monsters,
objects are defined once in a content pack and placed on maps.

```js
// definition, in content/srd52/objects.js
{
  id: "pit-trap", name: "Pit trap", source: "SRD 5.2.1", tier: "auto", checked: false,
  states: ["hidden", "open"], initial: "hidden",
  find: { dc: 15 },                       // what it takes to notice it
  disarm: { dc: 15, tool: "thieves-tools", sets: "open" },
  triggers: [
    { on: "enter", when: { state: "hidden" }, sets: "open",
      effects: [{ save: "dex", dc: 15, onFail: [{ fall: 10 }] }] },
  ],
  text: "A covered pit. Anyone who steps on it must leap clear or fall in.",
}
```

- **States.** An object is always in exactly one of its named states.
  Players see the object as it is in its current state, or not at all if
  that state is hidden.
- **Interactions.** `use` lists what a creature can do to it and what that
  takes: an action or a free interaction, a check against a DC, a key. A
  door has open, close, lock, unlock, force. Each sets a new state and may
  run effect steps.
- **Triggers.** `on` is one of a closed list: a creature enters its hex,
  leaves it, comes within a distance, uses it, or another named object
  changes state. A trigger may be once only.
- **Effects** are the same steps spells use, so a trap that fires arrows is
  an attack step and one that fills a room with gas is a save in an area.
  Anything the steps cannot say is a `manual` step, shown to the DM.
- **Linking.** A lever names the object it works: pulling it sets the
  portcullis to `raised`. Chains of these make simple mechanical puzzles
  that the engine can run. A link marked `fires: true` sets the linked
  object off instead, for the creature that set the first one off
  ("Build notes: links that fire (#1530)").
- **Blocking.** An object says per state whether it blocks movement and
  sight (a closed door, a raised portcullis, a statue).
- **Connecting.** A ladder, rope or trapdoor connects two positions; using
  it moves the creature between them at a movement cost.

Three additions to the closed step vocabulary are needed, each an engine
change recorded here:

| New step | Meaning |
|---|---|
| `fall` | the target drops a number of feet, or to the next surface, and takes falling damage |
| `set` | put a named object into a named state |
| `reveal` | make a hidden object or creature known to the players |

`move` was already in the vocabulary and is implemented with this work.

### Decision 6: hidden things, and three ways to find them

Any object, and so any door, can be hidden. A hidden object is not sent to
players at all, exactly as hidden creatures already are not. A hidden door
is sent as plain wall.

It is found in one of three ways:

1. **Searching.** A creature takes the Search action. The engine rolls its
   Wisdom (Perception) check once and reveals every hidden thing within a
   stated distance whose `find.dc` the roll meets. What counts as "within"
   and whether a wall blocks it is refined by the sight spec; until then it
   is a distance on the same level inside revealed regions.
2. **Passing by.** As a table rule, when a creature moves, its passive
   Perception is compared with the DC of each hidden thing it comes near.
   Choices: off, on for everything, on for traps only.
3. **The DM** reveals it, whenever the story calls for it.

Stepping onto a hidden trap triggers it; the existing rule for walking onto
an unseen creature already stops movement there. A trap that is found is
shown to everyone and can be avoided or disarmed.

This needs **ability checks**, which the engine does not have yet: a d20
plus an ability modifier plus proficiency in a skill or tool, through the
`check` hook in the modifier system. Records gain skill and tool
proficiencies, entered by hand in quick entry and derived for built sheets.
The check action is general: `{ type: "check", actor, skill | ability, dc? }`.
Only the DM may set or see a DC.

### Decision 7: regions reveal a place room by room

A region is a named set of hexes on one level: a room, a corridor, a cave
chamber, the outside. Each is either revealed or not.

- Players are sent only what lies in revealed regions: their tiles, the
  walls around them, the objects and creatures in them. An unrevealed room
  is simply absent from their browser.
- A region is revealed when a party member enters it, when a door into it
  is opened, or when the DM taps it. Once revealed it stays revealed.
- A creature in an unrevealed region is not sent, which also covers the
  monsters waiting in the next room without the DM marking each one hidden.
- Hexes in no region are always sent. A map with no regions behaves as maps
  do today.

This is not line of sight. Inside a revealed room everything not hidden is
visible, even around a pillar, and a room is revealed all at once. It is
how most virtual tabletops ran for years, it needs no geometry, and it is
what makes a dungeon playable soon. The sight spec later narrows what is
seen *within* revealed space and adds light and darkness. It replaces
nothing here.

## Putting a place into the game

Four routes, all producing the same map document. They are listed in the
order they should be built.

1. **Paint it in the game.** A DM-only editor on the same 3D view: pick a
   terrain and paint hexes, set heights, add a level, drag walls (snapping
   to hex edges or free), drop doors and other objects from the pack, draw
   regions. It must work on a tablet. This is enough for small sites,
   improvised scenes and caves.
2. **Trace an image.** Upload a picture as the floor of a level, set its
   scale by marking a known distance, then draw walls, doors and regions
   over it. This is how most people will bring in maps they already have.
3. **Import a file.** The Universal VTT format is the one to read first. It
   is a JSON file that carries the map image together with walls, doors and
   windows as line segments, and lights. Several map-making tools export
   it and several tabletops read it, under the extensions `.dd2vtt`,
   `.df2vtt` and `.uvtt`. Because this spec stores walls as segments, an
   import is close to a direct copy. Tools differ in how they mark doors and
   windows, so an imported map opens in the editor for a check before play.
   Reading this format has not been tested against real files yet.
4. **Generate it.** "A five-room cave" made by rules or by an AI, then
   corrected in the editor. The generator's only job is to output a map
   document, so nothing else needs to know how it was made.

A map never arrives with secret doors or traps already hidden from the DM.
Those are added in the editor, where they show plainly.

### Images and other files

Background images and handouts are **assets**: files stored on the table
server and referred to by id.

- Only the DM of a table may upload. Accepted types are a short list of
  image formats; each file and each table has a size limit.
- An asset is served only to members of the table it belongs to.
- Solo play keeps assets in the browser's own storage, with a smaller limit.
- Assets a map refers to are exported with it.

This is the first time the server stores files people upload. It is a
security boundary and is reviewed as one.

## Sharing things that are not on the map

### Handouts

A handout is a picture or a piece of text the DM shows: a riddle, a rune
wall, a letter, a portrait, a map fragment.

- The DM prepares handouts ahead and shows one to everyone or to chosen
  players. Who has been shown what is part of the game state, so a player
  who rejoins still has it.
- Players can open any handout they have been shown, and point at it;
  everyone looking sees the pointer.
- A puzzle with moving parts (levers, plates pressed in order) is objects on
  the map and is run by the engine. A puzzle that is a picture and an
  answer is a handout and is judged by the DM.

### Notes to one player

The DM can send a note to one player ("only you notice the smell of
smoke"), and a player can send one to the DM. The view system already
decides who is sent what; a note is an event with a list of recipients.

### Scenes

Not everything happens on a grid. A **scene** is a mode of the table for
conversation, with no map and no turns:

- a title and a picture, and the people present: the party and one or more
  NPCs with a name, a portrait, and notes only the DM sees;
- a running transcript of what is said, in or out of character;
- **checks on request.** A player asks to make an Influence or Insight
  check, or the DM calls for one. The engine rolls it with the character's
  real numbers against a DC the DM sets and keeps private;
- what was learned is written to the chronicle with one tap.

The DM switches between the map and a scene; a fight can start from either.
The transcript and the chronicle are the record an AI DM, or an AI playing
an NPC, will read and speak from, so a scene is also where that plugs in
later.

## What players are sent

Additions to the view layer, all by allow list:

| Thing | A player is sent |
|---|---|
| Levels and tiles | those in revealed regions, and those in no region |
| Walls | those touching a revealed region; a hidden door as plain wall |
| Objects | those in revealed regions that are not in a hidden state, with their current state but not `find`, `disarm` DCs or untriggered triggers |
| Regions | their outline and name once revealed; nothing before |
| Creatures | as now, and additionally none in an unrevealed region |
| Handouts | those shown to them |
| Notes | those addressed to them |
| Scene | title, picture, people present, transcript; never the DM's notes or a DC |
| Assets | those referred to by something else they were sent |

The properties to test are the same in kind as for hidden creatures: a
hidden object's id, a DC, an unrevealed room's contents and the DM's NPC
notes reach no message to a player until the moment they are revealed, and
a guessed id gets the same answer as one that does not exist.

## How it looks

The renderer has to draw several levels, walls with height, doors, and
objects, and get out of the way: floors above the party fade out, and so do
roofs when someone is inside. The current hand-written renderer can draw
walls and a level at a time. Anything richer (real interiors, models for
furniture, light) belongs to the renderer plan, which is the next spec
after this one and decides the move to Three.js. Nothing in this spec
depends on that move; the map document and the rules are the same either
way.

## Known costs and risks

- **Hexes against square maps.** Described under decision 4. It will
  annoy people who import a lot of published maps. A square-grid mode for
  the whole engine is a far larger change and is not proposed.
- **Regions are coarse.** A long L-shaped room is revealed at once. The DM
  can split it into two regions.
- **Uploads** make the server hold files, with all that implies for limits,
  abuse and backups.
- **Checks** are new engine ground and touch every character record.
- **The map in the state gets bigger.** Sending only changes already keeps
  updates small, but the first full view of a large building is large.
  Sending one level at a time is the remedy if it matters.
- **Footprints change most movement code.** Every "is this hex free" and
  every distance has to think about more than one hex.

## Tasks

Order matters down to M5. After that the editor, assets and scenes can run
in parallel.

| # | Task | Who | Touches | Done when |
|---|---|---|---|---|
| M1 | Map document: format, levels, `z` in positions, the valley as a one-level map, state migration. No change in play | Fable | `engine.js`, `hex.js`, `scenario.js`, `migrate.js`, `view.js` | Every existing test passes; a saved table loads; positions carry `z` |
| M2 | Walls and doors: segments, blocked edges, door object with open, close, lock, force; drawn simply | Fable, renderer part any agent | new `walls.js`, `engine.js`, `render.js` | A creature cannot walk through a wall; opening a door unblocks it for everyone |
| M3 | Regions and reveal | Fable | `view.js`, `engine.js` | Nothing in an unrevealed room reaches a player until a party member enters or a door opens |
| M4 | Objects: definitions, linter, instances, states, interactions, triggers, linking; `set`, `reveal`, `fall`, `move` steps | Fable | `content/schema.js`, new `objects.js`, `effects.js` | A lever raises a portcullis; a pit trap fires from data |
| M5 | Checks and finding: skills on records, the check action, Search, passive finding as a table rule | Fable | `engine.js`, `modifiers.js`, quick entry | A secret door is found by a search that meets its DC and not by one that does not |
| M6 | Height in play: standing and in the air, step limits, climb, fly, fall, distance in three axes | Fable | `engine.js`, `hex.js` | A character climbs to a ledge and shoots from it; a flyer knocked Prone falls |
| M7 | Size and footprints | Fable | `engine.js`, `hex.js`, `render.js` | A Large creature blocks three hexes and cannot enter a one-hex corridor |
| M8 | Map editor, paint mode | any agent, reviewed | `app.js`, `index.html`, `render.js` | A DM builds a three-room cellar with a door and a region on a tablet |
| M9 | Assets and handouts, with upload limits | any agent, security review by Fable | `packages/server`, `app.js` | The DM shows an image to one player and no one else can fetch it |
| M10 | Editor: trace an image | any agent | editor | A downloaded battle map becomes a playable level with walls and doors |
| M11 | Scenes, transcript, notes to one player | any agent, view review by Fable | `app.js`, `tables.js`, `view.js` | An interview with an NPC is run and its outcome lands in the chronicle |
| M12 | Import Universal VTT | any agent | importer | A file exported by a map tool opens in the editor with its walls and doors |
| M13 | Object content: doors, traps, levers, containers from the SRD | any agent | `content/srd52/objects.js` | Linter passes; tier set honestly |
| M14 | Generate a map | later | generator | Outputs a valid map document |

M1 to M3 give a playable dungeon with doors and rooms that reveal. M4 and
M5 add traps and secret doors. M6 and M7 are the height and size work that
`rules-expansion.md` called R9.

## Build notes

Where the build settled a detail the design left open, or changed it.

- **Object states are records, not a list** (M2). `states: { closed: { name, blocks: ["move", "sight"] }, ... }`.
  A state says what it blocks and, from M4, whether it is hidden. The example
  under decision 5 shows the earlier list form.
- **What a creature can do to an object is `use`** (M2): each entry has `from`
  states, a `to` state, a `time` (`free` or `action`), and optionally `key` or
  a `check`. In a fight the first object handled on a turn is free and anything
  more takes the action **(check against the SRD's rule on interacting with
  objects)**.
- **Reach** (M2). A door is used from within 5 ft of its line; a thing from its
  own hex or the next.
- **Keys** are items named in a creature's gear; the DM hands them out with the
  `give` action.
- **Walls stop attacks and spells now, not only movement** (M2). Until the sight
  spec, the engine draws a straight line between the two hex centres and refuses
  an attack or a targeted spell if a wall or shut door crosses it; areas do not
  reach creatures behind one; and walking up to a wall does not start a fight
  with what is behind it. Windows, rails and curtains do not stop attacks. This
  is cruder than cover and is replaced by the sight spec.
- **Editing in play** (M2). The DM action `mapEdit` takes a list of changes
  (tile, level, wall, object, starts), applies them to a copy and lints the
  copy, so a bad edit changes nothing. The editor (M8) is a UI over this action.
  The map's name is one of these changes (`name`, #2304): one cleaned line of at
  most 60 characters, set by the editor's Map name field (Map file) and taken by
  the exported file.
- **Checks on objects are handed to the DM until M5.** Picking or forcing a lock
  spends the action and tells the DM the check and DC; players are not told the DC.

- **A region is revealed by standing beside it, not only in it** (M3). A party
  member reveals the region they stand in and any region next to them with
  nothing blocking sight between. That is what makes an open archway work: a
  player cannot tap a hex they have not been sent. An opened door reveals the
  room behind it only if someone from the party is beside the door to look.
- **Unseen creatures stay out of fights** (M3). A creature in an unrevealed
  region does not join a fight or trigger one; it joins when its region is
  revealed. If it attacks or casts from there, its region is revealed.
  One case apart (#1749): when the DM calls for initiative and the arena holds
  no foe the party can know of, the creatures there on ground not shown are
  the fight, and are in its order unseen (`docs/specs/rules-expansion.md`,
  the build note of #1719, amended).
- **Walls are sent in pieces** (M3). Players get only the stretches of a wall
  that run beside hexes they have been shown, so a long wall does not draw the
  outline of rooms they have not seen. A level with nothing shown is not
  mentioned at all. Objects are sent without their DCs.
- **The DM can hide a region again** (M3), outside a fight and with no party
  member in it.

- **Triggers** (M4) are `{ on, from, to?, effects?, feet?, who?, area? }` with `on`
  one of enter, leave, near. Only a thing in a hex has them. A trigger with
  effects ends the walk of whoever set it off. Being placed by the DM or shoved
  sets nothing off.
- **Linking lives on the map, not in the definition** (M4). A placed object has
  `links: [{ object, when, sets }]`: when it enters state `when`, `object` is
  put into `sets`. A lever's definition therefore knows nothing about gates.
  The whole chain is worked out and checked before anything changes. Players
  are never sent links. The `set` and `reveal` steps remain for effects.
- **Hidden is a property of a state** (M4), and `find: { to }` names the state
  an object is found in. Finding a secret door moves it from `secret` to
  `closed`. An object in a hidden state is not sent; a hidden door that blocks
  is sent as a wall, and walls are sorted and renumbered in what players are
  sent so that nothing marks which one is not a wall.
- **Known traps and paths** (M4). No path runs across a trap its walker knows
  about. The party knows the traps it has spotted and may still step onto one on
  purpose; other creatures know all of them and never do.
- **`fall` in M4 is damage and Prone only**: 1d6 Bludgeoning per 10 feet, 20d6 at
  most, Prone if any damage was taken **(check)**. The creature's height does
  not change until M6. **`move`** shoves a creature away from or toward the
  source, hex by hex, stopping at walls, drops and other creatures.
- **A trap's attack has no creature behind it** (M4): its events carry
  `actor: null` and the trap's name.
- The objects in the pack (doors, portcullis, secret door, lever, pressure
  plate, pit trap, arrow trap) are Hextable's own generic definitions, marked
  as such, not SRD text. The SRD's sample traps are M13.

- **Checks** (M5). A creature record has `skills`, `expertise` and `tools`
  (lists) and, for monsters, `skillBonus` (listed totals). The `check` action
  rolls any skill or ability; with a DC from the DM, players are sent their roll
  but neither the DC nor whether it was met. Checks made on an object (picking a
  lock, disarming) do show their outcome, since the object shows it anyway, but
  never the DC. A tool check needs the tool in the creature's gear.
- **Search** (M5) is one Wisdom (Perception) roll against every hidden object
  within 15 feet that touches a hex the players have been shown, with nothing
  solid between. It takes the action in a fight. The 15 feet is a design choice.
- **Noticing in passing** (M5) is the table rule `passiveFind`: `off` (the
  default, as the 2024 rules lean), `traps` or `all`. It compares passive
  Perception with what is hidden within 10 feet before a walk starts and after
  each step, and a walk stops when something is noticed.
- **Disarming** (M5). The pit and arrow traps have a `disarm` use: a Dexterity
  check with Thieves' Tools once the trap has been spotted.
- Still to come from decision 6: hidden *creatures* found by a search. That
  needs Stealth against Perception and belongs with the sight spec.

- **Ways of moving** (M6). A creature has `speed` (walking) and `speeds`
  (`climb`, `swim`, `fly`, `burrow`), and may `hover`. In a fight the ways of
  moving share the turn: what is left of each is its Speed less everything moved
  so far, so `budget.move` (walking feet left) can go below zero after flying.
- **Climbing** (M6). A rise or drop of more than 5 ft between neighbouring hexes
  is a climb: 5 ft for the hex plus the height, doubled without a Climb Speed.
  The way must be open above the lower place, and only a wall at the top blocks
  it. The table rule `climbing` turns it off. No check is asked for.
- **Ladders** (M6). An object whose definition has `connects: true` joins its hex
  to the place named in its `to`. Going along it costs the height as a climb.
- **Flying** (M6). A flyer moves in 5 ft steps in any of the six directions,
  level, rising or dropping, or straight up or down, each costing 5 ft. It
  cannot pass through a floor, passes over rails, and is stopped by walls up to
  10 ft above their level's floor. Things on the floor do not notice it. The
  engine looks for routes up to 40 ft above the highest floor or the flyer.
- **Falling** (M6). After every action, whatever has nothing under it and cannot
  stay up drops to the surface below and takes falling damage. A flyer stays up
  with a Fly Speed above 0 unless it is Prone or Incapacitated and cannot hover
  **(check)**. This is also what happens when a floor is removed under someone.
- **Distance** (M6) counts height by the table rule `vertical`: `max` (the
  default: a diagonal counts once), `sum`, or `true` (straight line). Under 5 ft
  of height counts as none. Areas have height: a cone, sphere or emanation
  reaches as far up as across; a cylinder as high as its size unless its data
  gives a `height`.
- **Floors block** (M6). An attack or spell is refused if a floor lies between
  the two creatures. A wall blocks only if neither is above its top. Both are
  centre to centre and are replaced by the sight spec.
- Not built from decision 2: burrowing has a speed but no rules of its own yet
  (swimming is built, #836), and two creatures landing in one hex are left for the DM.

- **Footprints** (M7) are 1, 3, 7 and 12 hexes: the hex, a triangle, the hex and
  its six neighbours, the triangle and everything around it. Heights are 5, 10,
  15 and 20 ft. The table is `content/sizes.js`. Up to four Tiny creatures can
  share a hex.
- **A big creature moves as one** (M7): every hex of it needs a floor within a
  step of its own, no wall may run between two parts of it, and no part may
  cross a wall. Distance, reach, opportunity attacks, areas, traps and the
  line for attacks all use the nearest parts of the creatures involved, and a
  tall creature reaches up by its height.
- Not built from decision 3: **squeezing** through a space one size smaller, and
  moving through the space of a creature two sizes apart. The DM's `place` puts
  a creature anywhere, which covers a squeeze by hand. "Attached to" (grappled
  and dragged, carried, mounted) is not built either; it belongs with grappling.
- The DM's `setSize` action changes a creature's size where it stands, if there
  is room. Forms (R11) will use the same check.

- **Assets** (M9). Files live on the table server under `DATA_DIR/assets/<code>/`, with server-made
  random ids; only PNG, JPEG and WebP, decided from the bytes. A player may fetch a file only if their
  own view of the game names it (a handout shown to them, the background of a level they are sent);
  the server works this out from `view()` on each request, so nothing else has to keep a list of who
  may see what. Requests carry the session token in a header, never in a URL; the browser fetches
  the bytes and shows them from a `blob:` URL. Every refusal to read is one identical 404. Limits,
  routes and the threat model are in `packages/server/README.md`. Solo play keeps files in IndexedDB.
- **Handouts** (M9) are `state.handouts: [{ id, title, text?, asset?, shown: [userIds] | 'all' }]`,
  changed by the DM actions `handout`, `showHandout`, `hideHandout` and `removeHandout`
  (`packages/rules/src/handouts.js`). Players are sent the handouts shown to them without `shown`.
  "Point at it, and everyone sees the pointer" is not built.
- **Notes to one player** (M9, ahead of M11) are the action `note { to, text }`, DM to a player or a
  player to the DM. The event is `privateNote { from, to, text }`, not `note`: the engine already had
  a public `note` event. It goes on the timeline; players are sent it, live or from the record, only
  if it is from or to them. The server checks a DM's note is addressed to a player at the table.
- **A level's background** (M9) is `level.image: { asset, feet: [w, h], origin: [x, y] }`, in the
  feet that walls use, set or cleared (`image: null`) with the `level` edit. Players get it only with
  a level they are sent. The renderer draws it (PR #73) as a flat textured quad at the level's floor
  and draws that level's hexes as a faint outline once the picture has arrived.
- **Trace** (M10) is the editor's Trace tool over a level's picture. Walls are free segments: taps
  snap to the end of a wall already there (so corners meet) or round to a chosen step (default 1 ft).
  A traced door is an object with `seg`, its `at` the hex nearest its middle (a stone tile is added
  there if the level has none). Dragging a wall end moves every wall and door that meets there. Fill
  floor lays stone on every empty hex whose centre is inside the picture, in one edit (at most 2000
  hexes). The amber bars show each step between neighbouring tiles that `barriers(map).blocked`
  stops, so the DM can see where a square-grid picture and the hexes disagree and nudge a wall.
- **Scenes** (M11, rules and view; the screen is not built) are `state.scene: null | { id, title,
  image?, present: [{ id, name, portrait?, notes? }], said, open, opened }`, changed by the actions in
  `packages/rules/src/scenes.js`. Settled where the design was silent:
  - **One scene at a time**, and the DM can **prepare it ahead** (`open: false`) or **step out of it**
    back to the map and into it again. A scene not open is nothing to a player: no view, no events
    (they carry `prep: true` and are never let through, live or from the record), no files, no undo
    label. Its ids (`sc<n>`, `npc<n>`) are given when it is first opened, so a prepared scene thrown
    away or an NPC taken out before anyone saw them leaves no gap in the numbers players see.
  - **A fight ends an open scene** (however it starts) and leaves a prepared one; the table cannot
    open a scene during a fight.
  - **The transcript is not in the state**: it is the `say` events on the timeline, numbered by
    `line` within the scene (`said` counts them; undo frees a number). The timeline cap applies to
    it like anything else. A `say` with no open scene is table talk with no number.
  - **Who speaks as whom**: a player as their own character or out of character, under the name
    they joined by (set by the server); the DM as anyone in the party, any NPC of the open scene, or
    as "DM". Lines are at most 500 characters, 5000 to a scene, and 30 a minute per member (server).
  - **Checks on request** are a request (`askCheck`, seen by the asker and the DM), answered by the
    DM with the existing `check` action and its private DC; the engine does not roll on request.
  - **To the chronicle** (`sceneChronicle`): a range of up to 200 lines of a scene's transcript,
    and/or typed text, DM-only unless `public: true`.
  - State version 13 brings `scene: null` to older tables.
- **Scenes: for the screen.** What a client builds on (protocol table in
  `packages/server/README.md`, "Scene actions, events and view"):
  - Show the scene when `state.scene` is not null; for the DM, `state.scene.open === false` means
    "prepared" (offer Open), and the DM alone sees `notes`. Players never see a prepared scene.
  - Rebuild the transcript from `say` events: from `{t:"history", types:["say"], limit:200}` on
    joining, then live ones. Keep lines with `scene === state.scene.id`, ordered by `line`; on an
    `undone` update, ask for the history again (an undone line is gone from it and its number is
    reused). `as === null` is out of character; `from` is `"dm"` or a player's user id.
    (#1830) A line of the DM's with `narration: true` (Read aloud; the DM only, `as` null) is narration, drawn as the words
    alone; one without it, and every line saved before the field, is the DM's own voice, drawn "DM: ...".
  - Speak with `say`; a player's `as` is their own character's id or `null`. Errors come back as
    `{t:"error"}` with text fit to show, including "You are speaking too fast".
  - A player's "ask to check" is `askCheck { actor, skill }`; the DM's screen lists `checkAsked`
    events and answers with `check { actor, skill, dc }`.
  - "Write to chronicle" is `sceneChronicle { title, lines: [from, to] }`, the numbers from `line`.
  - Pictures and portraits are asset ids, fetched as in the Assets note above.
- **Import Universal VTT in the editor** (M12): Map file > Import Universal VTT reads the file, runs
  `importUvtt`, and shows its notes with Load, Load without the picture, and Cancel; nothing changes
  until Load. Load uploads the picture as an asset (one too big for the store is shrunk and saved as
  WebP), sets it as the ground level's background and sends `loadMap`; the editor then opens Trace.
  A refusal shows the importer's message.

- **Piles: what lies on the ground** (amendment for E17 of `table-ui.md`, PR for #290). A third object kind,
  `pile`, beside `door` and `thing`: it stands in one cell, has one state, blocks nothing, gives no light, has
  no uses, triggers, `find` or DCs (the linter in `content/schema.js` refuses them). The pack has one, `pile`
  ("Items on the ground", state `lying`). A placed pile carries `contents`: `{ id, name }` for an item known by
  name, or `{ id, item, base?, type?, spell?, charges? }` for a magic item of the pack (a sheet's item entry
  without its key, `equipped` or `attuned`); ids `c1, c2...` within the pile, at most 40 things. The engine
  makes a pile when something is dropped where there is none (id `pile-<level>-<q>_<r>`, from where it lies, so it
  counts nothing a player could not see) and takes
  it off the map when the last thing is picked up. The DM can lay one down with `mapEdit`. `map.js` does not
  lint `contents` (it was not in this job): the engine reads only well-formed entries (`pileContents`,
  engine/world.js) and never offers, sends or picks up the rest. Players are sent `contents` (each thing's `id`,
  `name` or `item` with what names it, never `charges`) only while the pile is in view; a pile remembered under
  the los and light rules is sent without it. The actions are in `table-ui.md` (E17 build notes) What a creature the party does not know
  of drops goes onto a pile of its own in that cell, marked `by` (its id, `-h1` on the id), never onto the pile
  the party sees: players are not sent it and can't name it, and a party drop there is exactly a drop onto a bare
  cell (ids, `placed`, the 40-thing room, what is gone). When the party knows of that creature or it is gone from
  the map (`seePiles`, run after every action from `watch`) the pile joins the cell's open pile, or becomes it.
  The DM may see two pile records in one cell. The 40-thing limit holds a drop only: a merge moves everything,
  so a pile can hold more after one (nothing is lost and the hidden drop was never refused for what the party
  could not see), and nothing more is dropped onto it until it is under 40 again. A concealed dropper that dies
  keeps its record marked until the DM reveals or removes it. A thing in a cell is out of reach behind a wall or shut door (`nearObject` asks `unblocked`,
  as `pass` does; review of #291); this holds for every thing in a cell, levers and chests too.

## Sources

- [Universal VTT (Dungeondraft guide)](https://dungeondraft-encyclopaedia.gitbook.io/guide/final-steps/exporting-your-map/universal-vtt)
- [Universal Virtual Tabletop (UVTT) Support (Roll20 Help Center)](https://help.roll20.net/hc/en-us/articles/41643201127831-Universal-Virtual-Tabletop-UVTT-Support)

## Amendment: solid ground, carving, thick walls and secret passages (owner's request, 24 Nov)

1. **The ask.** The owner wants discovery built into a map:
   1. secret rooms, found in play;
   2. places where a wall is just thick, not a single line;
   3. places where elevation is just terrain, such as a hill or a ledge;
   4. ground painted as solid and then hollowed out for caves and tunnels;
   5. thick castle walls that can hide a secret passage or a stairway down.

2. **What already covers it.**
   1. Regions (decision 7) keep a room out of a player's browser until a party
      member enters it or stands beside it. A secret room is a region that is
      not yet revealed.
   2. A secret door is sent to players as plain wall until a Search meets its
      DC (decision 6, and M5 in the build notes). Its object has `find.dc`.
   3. Solid hexes (decision 4) already cover rock and pillars, and the spec
      says a cave is mostly solid hexes with open ones carved out.
   4. Levels and the ways between them (decision 2, and the M6 build notes on
      climbing, ladders and falling) cover a ledge, a stair, a ladder and a drop.

3. **What is new, editor first.** The editor (M8, with Trace from M10) gets:
   1. **A Solid brush.** It fills hexes with solid rock up to a height, so
      terrain that is only elevation is painted as solid ground with a top.
   2. **A Carve brush.** It hollows solid hexes back to floor at a height, for
      caves, tunnels and rooms cut into rock.
   3. **A thick wall is a band of solid hexes**, not a thin wall line. Its
      thickness is the width of the band. Thin walls and doors stay as segments
      (decision 4).
   4. **A secret passage is a hidden region carved inside solid**, with a
      secret door at each end. A stairway down is a way to the level below,
      placed inside the passage (decision 2).
   5. **Players see plain solid or plain wall** until a door is found. Finding
      a door reveals the door and the region behind it in the usual way
      (decisions 6 and 7).

4. **Rules that hold.**
   1. Everything hidden is withheld from player views by the existing rules in
      "What players are sent". Each new hidden thing (a hidden region inside
      solid, a passage's stairway) lands with a `twin()` test.
   2. No code is written for a particular room. A secret passage is a region,
      two doors and carved hexes; the engine does not need to know it is a
      passage.
   3. A solid or carved hex is map data and is checked by the map linter in
      `map.js`.
   4. A carved hex that is hidden must belong to a region. Hexes in no region
      are always sent (decision 7), so a hidden passage outside a region would
      show as an open gap in the rock.
   5. If the stored shape changes, the map format version goes up and `map.js`
      gets a migration. The format is `format: 1` today.

5. **Open points for the build.**
   1. Does solid have a height for each hex, or does it fill the whole level up
      to one height?
   2. How is carving under an upper level drawn: does the upper floor hide the
      cut, or is the opening shown?
   3. How is a hidden region inside solid drawn? Proposed: the DM sees an
      outline, and players see nothing.
   4. Square grids as well as hexes. The brushes should work through the
      geometry interface in `grid.js`, so they work on squares too, with the
      same cost as walls on squares (decision 4).

6. **Status.** A design note, not built. It waits behind the current rules
   work.

## Amendment: deep pits (#806)

1. **The ask.** A pit object always fell 10 feet (`fall: 10` in its definition) and the creature stayed on its level. A
   module map needs a pit that drops a creature 30, 40 or 60 feet into the room directly beneath.
2. **The field.** A placed object may carry `fall`: the pit's depth in feet. It is a whole multiple of 10 from 10 to 200
   (200 is where falling damage stops growing, 20d6). The definition's number is the default, so a placement with no
   `fall` plays exactly as before. The field replaces the number of every `fall` step the object runs (its triggers and
   its uses); a spell's own `fall` step is not touched. The linter refuses `fall` on an object whose kind has no `fall` step.
3. **Where it lands.** When `fall` is more than 10, the creature lands on the highest floor in its own column that is at
   least 10 feet and at most `fall` feet below where it stood, on any other level. It takes the fall rule's damage for
   the actual drop (1d6 Bludgeoning per full 10 feet, 20d6 at most) and is Prone if that hurt; the spiked pit's piercing
   step then runs as it always did. If another creature stands where it would land, it lands on the nearest free place on
   that floor (the search ignores walls, so it may be a place across a wall; see DEBT W55). A creature whose own column has no floor in range (a big creature set off by a hex it covers; only its anchor column counts), a rider or ridden creature, or a landing with no room, is handed to the DM with a `manual` note, as
   `fall: "surface"` does. With `fall` of 10, or none, nothing moves: the creature stays on the pit's own level and takes
   1d6, as before. The engine lands it with `lookAround`, as any fall to a surface does: a party member that lands in an
   unrevealed room reveals it by the usual rules (it stands in it); a monster that lands there reveals nothing.
4. **No floor below.** A `fall` above 10 with no floor in that range under the pit's hex is a linter problem, so a map
   cannot be saved or loaded that way. The linter also refuses a `fall` that is not a multiple of 10 or is outside 10 to 200.
5. **Editing.** `fall` is a placement field like `dc`: the `object` edit carries it and `mapEdit` lints the result whole.
   Taking away the floor beneath a deep pit (`unlevel`, `tile`) is refused for the same reason.
6. **Tests.** `packages/rules/test/deep-pits.test.js`, and a twin test (`packages/server/test/twin-worlds.test.js`) that a
   party member falling into the room below reveals that room by the usual rules and sends players nothing of another
   unrevealed room of that level (a bare cell in the plain world). Monsters avoid pits (forced movement runs no
   trigger), so a monster falls only by the DM's hand.

## Amendment: a spell aimed at an object (#786 wave 4 part 6, Knock)

A spell's `target` may be `{ object: {} }`: the cast names a map object by id (`object`), and `engine/world.js` `aimObject` checks it as `docs/specs/rules-expansion.md` ("Build notes: wave 4 part 6") says. Nothing about the objects themselves changes: an object is "locked" when its state is `locked` and its definition has a use named `unlock` (`key: true`, `from: ['locked']`, `to: 'closed'`). A spell reaches that use's end by the `set` step with `from: 'locked'`, so it needs no key and no check; picking and forcing (`pick`, `force`, their DCs) and the key are not touched. An object in a hidden state (an undiscovered secret door) is not one a player may name: the answer is the same as for no object at all.

## Amendment: a wall a spell made (#941, Wall of Stone)

A wall record may carry optional `from` (the id of the lasting effect that made it), `hp`, `maxHp` and `ac` (whole numbers, 1 or more, `hp <= maxHp`). `lintMap` checks them; the DM's `wall` edit drops `from`. Readers of walls (`walls.js`, `view.js`) ignore all four, so a spell wall blocks and is sent as any wall. No format or state version change: a map without them reads as before. Design: `docs/specs/rules-expansion.md`, "Build notes: manual spells C2, Wall of Stone".

## Build notes: traps for Cliff Keep (#1523)

Four SRD traps the Cliff Keep map places stayed `assist` (DEBT T269 (9) to (12), found by the audit, #1520). This pass builds what the engine lacked to run them by the SRD, as data. Every key below is in `schema.js` (`lintObject`, the `trigger` and `reset` shapes) and read back by `reader.js`.

- **`on: 'turn'`**: a trigger for a creature that starts its turn standing in the object's hex ("moves onto this trap's pressure plate for the first time on a turn or starts its turn there"). It is run by the engine at the start of every turn of a fight (`engine/encounter.js` `commandsOn` calls `HOOKS.plates`, which `engine/movement.js` `plates` lends), after the object has reset (below), and goes off through the same `goOff` as a step onto it does: the `triggered` event, the state it names, its steps. A creature that is down has no turn begun, so sets nothing off.
- **`reset: { from, to, times? }`** on the object: at the start of each creature's turn in a fight (SRD: "the trap resets at the start of the next turn"), an object in `from` goes back to `to`. `times` (1 to 6) is for Poisoned Darts' "if it has activated fewer than three times": the engine counts each time a trigger with steps goes off on the placed object (`fired`, a whole number the map may carry, linted), and one that has gone off `times` times stays as it is. The plate is `pressed` until then, so a creature that steps off and on, or a second creature, sets nothing off before the reset: the SRD's "first time on a turn".
- **`calm: true`** on a `leave` trigger: out of a fight there are no turns, so the plate comes up when the creature steps off it (what the statue and the darts did before, now counted by `times`). In a fight the trigger is skipped: the reset does it. When the fight is over there is no next turn to reset a plate that went off in it, so with no fight on a plate left in the state its `reset` names is put back (to `reset.to`) as a creature steps onto or off it, unless it has gone off its `times` (`movement.js` `trip`).
- **`times` as dice** in an object's steps (a trigger's or a use's): `{ damage: "1d6", type: "poison", times: "1d3" }`, plain dice of at most 10 in all (no flat part). *Rolled once for everyone before the saves in #1523; each creature's own since #1577: see "Build notes: a count of darts for each creature (#1577)" below.* A spell's or a monster's `times` is still a whole number (the linter says so).
- **`cone: feet`** on a trigger (5 to 30 feet in a homebrew pack, as the pack check holds every number to about twice the SRD's largest, 15), in place of `area`: a Cone that starts at the object, as a spell's does (`aimArea`, a stand-in for the caster at the object's hex), pointed at the hex the placed object faces: **`aim: { q, r }`** on the map object, a hex of its level, allowed only on an object whose kind has a Cone (`lintMap`). The creature that set the trap off is always caught (it stands on the object's hex, which a Cone leaves out, as a Cone leaves out its own origin); every other creature the party knows of in the Cone makes the same save, the damage rolled once for all. A creature in the Cone that the party does not know of is **left out and the DM alone told** (a partial `manual` event), as a player's area leaves one out (DEBT W104): catching it would roll its save and tell the table that something is there. With no `aim` the engine has no direction to lay the Cone in: it runs the steps on the creature that set it off and tells the DM to add the others. The `aim` is not sent to players (the view's allow list does not carry it).
- **What stays `assist`, and why.** *Fire-Casting Statue:* the glyph (Perception DC 10 within 5 feet, then a Study action and DC 15 Arcana, defaced with a sharp tool to disarm) and the Iron Spike under the plate. *Poisoned Darts:* the dart holes (a second Search, plugging them all), the Iron Spike, and the darts' path (the SRD gives none; the engine hits the creature on the plate and a `manual` step hands the rest to the DM). *Hidden Pit* and *Spiked Pit:* nothing in their effect was missing (the fall, the 2d8 of spikes and the lid that stays open were already run), but the SRD finds them with a **Study** action and a DC 15 **Intelligence (Investigation)** check, where the engine's Search rolls Wisdom (Perception), and the Iron Spike (and holding the lid shut with Arcane Lock) is not the engine's. So no trap is `auto` yet; each is narrower (DEBT T272).
- **An Iron Spike is not spent.** *Built in #1540*: see "Build notes: Study and item costs (#1540)" below. (Before it, a `use` had no item cost and the DM took the spike.)
- **Finding by Intelligence (Investigation)** *Built in #1540*: see the same section below. (Before it, a find DC was rolled by Search as Wisdom (Perception) within 15 feet, and passively by passive Perception.)
- **The keep's wiring (T272).** Cliff Keep's map puts its statues in side walls and links each wrong `pressure-plate` to one (`links`: `when: pressed, sets: pressed`). A link only sets a state; it does not run the target's `triggers`, so the cone does not fire from there, and the creature that pressed the plate is not carried to the statue. Until a link can set an object's trigger off for the creature that pressed (and the statue can face the plate), the map's statues are worked by the DM, as its notes say; a statue placed as the plate itself, with an `aim`, runs by the above. **Built in #1530**: see "Build notes: links that fire" below.

## Build notes: links that fire (#1530)

Cliff Keep's Memory Floor is a room of bare `pressure-plate`s, each wrong one wired to a Fire-Casting Statue in a side wall or to an arrow slit. A link only set a state (DEBT T272 (3)), so the statue's Cone was never rolled. This pass lets a link set the linked object off.

**The shape: one key on the link, `fires: true`.** `links: [{ object, when, sets, fires: true }]`. When the first object enters `when` because a creature set it off (its own trigger: a step onto or off it, the start of a turn on it), the linked object goes off **as if that creature had set it off**: the trigger of its kind that goes off is the first one that has steps, starts from the state the linked object is in, and leads to the state the link `sets`. Nothing else was added.

- *Why not a key that names a trigger* (an index, or its `on`): `sets` already says where the linked object ends up, and that picks the trigger. The linked object's own `on` (`enter`, `turn`) is not what happened to it, so a link that named it would say something untrue; an index would break when a kind's triggers are reordered. A statue's `enter` and `turn` triggers both lead to `pressed` with the same steps: the first is taken.
- *What it gives for nothing:* a wedged statue (`safe`), a sprung slit and a trap that has gone off its `times` have no trigger from the state they are in, so they do not go off and are not put back to work by a plate. A link without `fires` is exactly as before.
- **The linter** (`map.js` `lintMap`): a link's keys are closed (`object`, `when`, `sets`, `fires`); `fires` is `true` or left out; the linked object's kind must have a trigger with steps that leads to `sets`; and if that trigger breathes a Cone, the linked object must have an `aim` (below). The pack vocabulary (`schema.js`) and the reader are unchanged: a link is on the placed object, not in a pack entry, and the reader's one sentence about links still holds.

**What happens** (`engine/world.js` `objectPlan`, `linkTrigger`, `setObject`; `engine/movement.js` `goOff`, `runOff`):

- The first object's own trigger runs as before (told, counted, its state, its steps). Then each linked object that goes off is told to the table (`triggered`, naming it and the creature), counts toward its own `times` (`fired` on the linked object), goes to the state the link sets, and its steps run from **it**: on the creature that set it off, or on everyone within its `area`, or on whoever is in its `cone`. A walk ends on the plate, as on any trap that goes off.
- **The Cone is laid from the statue, toward its `aim`.** The SRD's Fire-Casting Statue: "a nearby statue exhales a 15-foot Cone of magical flame ... Each creature in the Cone" saves. The statue is *nearby*, not on the plate, and nothing says the creature on the plate is burned: so the creature that pressed is caught **only if it stands in the Cone**, by the same rule as anyone else (`objectsteps.js` `coneTargets` with `linked`). A statue that is its own plate still always catches the creature on it (#1523). A linked statue with no `aim` reaches nobody and the DM is told to apply the Cone (the linter refuses such a map; the engine still does not guess). A wall between the statue and a creature spares it, as from any Cone: a statue set *behind* a wall line burns nobody, so the map must leave it open to the room.
- **`reset`, `times`, `fired`** are the linked object's own. In a fight the statue is `pressed` until the next turn starts (its `reset`), so it breathes once a turn however many wired plates are stepped on ("for the first time on a turn"), and again after the reset. With no fight on there is no next turn: a linked object left in the state its `reset` names counts as reset (unless it has gone off its `times`), so every step onto a wired plate fires it, as a statue that is its own plate fires at every step onto it out of a fight. It is not told to come back up first: only a change of state is told. The plate still comes up by its own `leave` trigger.
- **Planned and checked before anything changes.** The whole chain (links that set, links that fire, and what those lead to) is one plan, worked out first. An object is in it once, so a ring of links cannot loop; nothing goes off more than **8 links** from the object the creature set off (`LINK_DEPTH`; what lies past that is left and the DM told). A plan in which something goes off is checked with `planBlocker` (a state that does not exist; a thing that would come to fill a space): if it cannot be carried out whole, it is cut back to the links that only set a state, nothing goes off, and the DM is told which objects were left and why. The walk is then told and goes on as over a bare plate (`world.js` `firingPlan`, asked by both `setObject` and `goOff`). Steps that themselves work a link (`set` with `of: link`) fire nothing: only a creature's trigger does.
- **An object the party has not found** that a link fires **goes off, as a trap stepped on does, and is thereby found** (it leaves its hidden state for the one the link sets). `planBlocker`'s "not found yet" is for a spell's fire or a blast that must not show a hidden thing; what a creature sets off shows itself, and so does not stop such a plan.
- **Nothing goes off without a creature.** The DM's own change of a plate, a `use`, a spell's `set` step and a reset follow the links that set a state and leave the ones that fire; the DM alone is told (a partial `manual` event naming what was left).
- **A creature the party does not know of fires no link** (`world.js` `firer`). What it would set off elsewhere (a statue in a hall the party sees, its Cone on their creatures) would tell the table that something worked a plate; the linked object is left as it is and the DM alone is told, as a Cone leaves such a creature out (W104). The plate's own change of state is still sent if the party sees the plate, which is DEBT T274 as it stood. `packages/server/test/twin-traps-turn.test.js` holds both: the guard passes (alive, dead, gone; it fails with the guard out), the seen plate is a `todo` with T274.
- **A wired plate is a trap to those who walk.** A bare plate has no steps of its own, so a monster's way crossed it, a careful walker stopped on it, and the `traps` rule for noticing in passing skipped it. A trigger that leads to a link that would fire now counts as one that does something (`world.js` `springs`: in `moveOptions`' hazards, `peril` and `notice`, each for the creature that walks, so a linked trigger that is the party's alone is no trap to a monster). A plate wired to a trap that cannot go off now (a wedged statue) is only a plate. Only the object's own links are read, not a chain.

**What a linked trap cannot do, and stays the DM's** (DEBT T280): steps that are not a Cone or an `area` run on the creature that pressed wherever it stands, with no cover, range or line asked (an arrow slit two rooms away still looses its arrow at it), and a pit a link fired would drop that creature where it stands, so `fires` suits traps that reach out, not pits (a plain link opens a pit); a `use` (a lever a creature pulls) fires nothing, though a creature worked it; a bare `pressure-plate` has no `turn` trigger, so a creature that stays on a wired plate does not set the statue off again at the start of its turn, as the SRD's plate does (a plate kind with `turn` and `reset` would: the link is followed from any trigger); Find Traps names the statue, not its plates; the map editor shows and keeps a link's `fires` but cannot set it, and the adventure checker's list of a link's keys does not have it yet.

## Build notes: Study and item costs (#1540)

Two things the four Cliff Keep traps still lacked for `auto` (DEBT T272 (1), (2)): the SRD finds the two pits (and the Rolling Stone) with a **Study** action and a DC 15 Intelligence (Investigation) check, where the engine only had a Search as Wisdom (Perception) within 15 feet; and the wedge of an Iron Spike took no spike. Both are vocabulary changes: `find` and `use` in `schema.js` (`lintFind`, `lintUseCost`, the key tables, `HOMEBREW_RANGES`) and `reader.js` were amended together with this section. No format or state version changes: a placed object and a save carry nothing new, and a kind that says nothing new is read as before.

**Finding: what a kind is found with.** `find: { to, action?, skill?, feet?, note? }` on an object kind.

- `action`: `search` (the default) or `study`. The engine rolls **one check per action**, so the action fixes the check: a Search is Wisdom (Perception), a Study is Intelligence (Investigation) (`FIND_ACTIONS`). `skill` may be written, so that an entry says plainly what it is found with, and the linter refuses any other skill for the action. A second skill or a raw ability would mean several rolls for one action, whose number would tell how many kinds of hidden thing are near (the dice stream); that is not built.
- `feet`: how close the finder must stand, with the same rule as before (on its level, a hex the party has been shown, nothing solid between: `findable`): 5 to 30, a multiple of 5. The default is what each action reaches: 15 for a Search (unchanged), **5 for a Study**. The SRD gives a Study no range ("examine the section of floor that forms the pit's lid"): a creature examines what it stands on or beside.
- `note`: text of at most 200 letters. When the object is found, by a Search, a Study or in passing, the DM alone is told it, as a partial `manual` event (players are sent none). It is for what the SRD asks of the DM at that point and the engine does not run: the Fire-Casting Statue's glyph (a DC 10 Search within 5 feet, then a Study with DC 15 Arcana to read it, and defacing it with a sharp tool to disarm), and Poisoned Darts' holes (a second DC 15 Search, then plugging all of them). The object that is found is the plate, as before.
- **The Study action is `{ type: 'search', mode: 'study' }`**, not an action of its own: the name `study` is the teleportation circle's one-minute study (`engine/travel.js`, `study`: an `object`, a minute, a sigil learned), a different thing, and two actions must not share a name. `mode` is `search` (the default) or `study`; any other is refused before anything changes. A Study is an action in a fight, on the creature's own turn, as a Search is. The check event is `{ type: 'check', ability: 'int', skill: 'investigation', search: true, study: true, found }`: `search: true` because the client words a find by it (the client does not yet name a Study; DEBT T302), and `found` counts what it found, as a Search's does. The history label says "studied what lay about".
- **One check against everything that asks for it**, as a Search is: every hidden object within its own `feet` whose kind is found by a Study, against its own find DC. The check is rolled whether or not anything is there, so neither the roll nor the event says what lies near. A Search finds only objects found by a Search, and a Study only those found by a Study (the Hidden Pit is never found by a Search: that is the SRD's).
- **Passive scores.** The SRD's passive Perception stands in for a Search ("what Search would find"), so the table's `passiveFind` rule is unchanged for what a Search finds, within 10 feet or the kind's own `feet` if that is less. **What only a Study finds is not found in passing, by any passive score**, passive Investigation included: a Study is a deliberate action on one piece of floor, and nothing in the SRD lets a creature deduce a trap's lid by walking past it (its passive scores are for what the DM would otherwise roll for a creature that is not making the check). A party that wants the pits found studies the floor, or the DM finds them. `passiveFind` `traps` and `all` still find the statue's plate and the darts' plate.
- **Hidden information.** A Study meets the same rules as a Search: only what the party has been shown can be found (`findable`), so a pit in a room the party has not seen is not found, and the roll is the same with or without it (twin: `packages/server/test/twin-study.test.js`). **A creature the party does not know of that takes the Study action rolls nothing and finds nothing**: its find would show the table an object coming to light with no one the table sees to find it, and a d20 drawn for it would move every die after it. The action is spent as usual and the DM alone is told (a partial `manual`: what lies within its reach and its DC) and rolls for it. The Search follows the same ruling (#1542, DEBT T301: `engine/features.js` `searchingUnknown`, which also names the creatures hiding from it; twin: `packages/server/test/twin-search.test.js`).
- **The entries.** `hidden-pit`, `spiked-pit` and `rolling-stone` (the SRD finds its plate by Study and DC 15 Intelligence (Investigation) too): `find: { action: 'study', skill: 'investigation', feet: 5 }`, DC 15. `fire-casting-statue` and `poisoned-darts`: `find: { action: 'search', skill: 'perception' }` (written out), the plate DC 15, with a `note` for the glyph and the holes. Nothing is raised to `auto`: every one of the five still has something the DM does (below).

**The Iron Spike as a cost.** `use: [{ ..., cost: { item, bundle? } }]`.

- A use with a `cost` **needs one `item` in the user's gear and spends one**. Asked before anything changes: with none, the use is refused with a plain reason (`Fighter has no Iron Spike: wedge an iron spike under the lid needs one.`), and the use is offered with that `why` (`usesFor`). The use is the kind's own, so a DM's way round it is the DM's own tool: `setObject` puts the object in a state with no spike (for "an Iron Spike *or a similar object*", the SRD's words, which is a judgement the engine does not make), or `give` puts a spike in the creature's gear.
- **Spent when the use takes effect**, after its check (a use with a `check` that fails keeps the item; none in the pack has both), and told as a `gear` event (`why: 'used'`, `taken: true`, `item` the cost's name) ahead of the object's own change.
- **How a bundle is counted (gear is names with no count).** The count is read out of the name: `Iron Spikes (10)`, `10 Iron Spikes` and `Iron Spikes x10` are ten; a bare `Iron Spike` is one; a bare plural `Iron Spikes` stands for `cost.bundle` (10: the SRD's "bundles of ten") if the cost has one, and one if it does not. Case, spacing and a plural s do not matter; a count of 0 is no spike. The last of a name takes it out of the gear; any other puts the count down in the name, in one of three forms: a leading count stays leading (`10 Iron Spikes` becomes `9 Iron Spikes`), a trailing `x` count stays so (`Iron Spikes x3` becomes `Iron Spikes x2`; a `×` is written `x` and the spacing is made plain), and anything else, a bracketed count or a bare plural, is written bracketed (`Iron Spikes` becomes `Iron Spikes (9)`). The first name in the gear that can pay is the one used. `characters.js` `stockOf` and `spendOne`. A creature built from a sheet keeps the changed name in its gear as it keeps any gear handed over in play (it is made again from the sheet only when the sheet's own gear changes).
- The cost has no number of items: a use spends one. A use that spends more would say so with a key then.

**What stays the DM's** (kept in each entry's `text`, and in `find.note` where the engine meets it): the statue's glyph (finding it, reading it with Arcana, defacing it with a sharp tool, a Detect Magic aura); Poisoned Darts' second Search for the holes, plugging every one, and the path of the darts; Arcane Lock or similar magic to hold a pit's lid shut; wedging something that is not an Iron Spike. DEBT T272 lists what is left.

## Build notes: the Falling Net's way out (#1552, DEBT T307 (5))

SRD 5.2.1, Falling Net: Restrained "until it escapes"; "a creature can take an action to make a DC 10 Strength (Athletics) check, freeing itself or another creature within its reach"; Huge or larger "succeeds automatically"; "reducing the Net to 0 Hit Points frees any creature trapped in it". No vocabulary changed: the `escape` a spell's `restrained` step already takes ({ skill, ends, helpers }) is read on a condition step of a map object's trap too.

- **The hold.** A condition step of an object's trigger with an object `escape` is held by a lasting effect of its own for the creature (engine/rolls.js `objectHold`, made by `kidFx` as a Symbol's per-creature effects are): named for the object, no caster (`source: null`), no end of its own, not Concentration, no `spell` (so Dispel Magic does not see it). Its part keeps the `escape`; the effect keeps `escapeDc` (the DC the object's step ran with: the object's `dc.save`, 10 for the Net) and `object` and `map` (the placed object and the map it is on). A creature that already has the condition is held by it as a second holder, as a spell's is. With no DC (a step run without one) nothing is registered and the DM is told "Nothing ends it yet", as before.
- **Escaping.** The existing `escape` action: `{ type: 'escape', actor }` for the target (Strength (Athletics) against `escapeDc`; in a fight it takes the creature's action and its turn), `{ type: 'escape', actor, of }` for a creature within 5 feet (`helpers: 'reach'`, its own action and check). A success ends the effect (`ends: 'spell'`: the effect holds one creature, so it is the hold that ends, with a `condEnd` and an `effectEnd`); a failure changes nothing. The Net stays where it fell.
- **Breaking the Net.** `falling-net` has `hp: 5` and `breaks: 'torn'`, so an area's damage to objects (Shatter, `damageObjects`) tears it from the hex it hangs in or lies in; `settleHolds` (grapples.js, after every action) ends every object-held effect whose object is in its `breaks` state, so a creature is freed however the Net came to be torn (damage, or the DM's `setObject`). A placed object taken off the map is not the Net destroyed: the hold stands.
- **Huge.** `largest: 'large'` on the condition step: a Huge or larger creature is told it is too big and is not Restrained. Its Dexterity save is still rolled first (a step cannot pass a save by size without rolling it): the outcome is the SRD's, the dice are not.
- **Hidden information.** A creature the party does not know of that takes the escape action, or helps, **rolls nothing**: the action is spent, no die is drawn, no event goes to players, and the DM alone is told (a partial `manual`) its check and DC and to end the effect (`endEffect`) on a success, as a Search or Study of one is ruled (#1542). Only for a hold laid by an object: a spell's hold is as it was. The effect is a `kid` one: it is sent only where the party knows of the creature (view-zones.js), and `escapeDc` is never sent. Pinned by `trap-net-escape.test.js` (the rng is untouched, the events and the party's view do not change; it fails with the guard out). Twin: `packages/server/test/twin-net-escape.test.js` (a hero caught in the Net beside an unseen creature that escapes its own net and another that tries to free the hero, against a world without them; it fails with the guard out).
- **Afterwards (#1558, DEBT T309).** (1) A hold is for its creature alone, so when the DM removes the creature from the game (`remove`, which `release`s its parts) the effect is ended whole (`durations.js` `release`: an effect with `object` and no area, left with nothing, is dropped as `letGo` drops one; the event is `effectEnd` with the reason "nothing is left of it", still naming the creature, so the table is told only where it knew of it). (2) A Long Rest and a Short Rest leave the hold as it was (it has no end of its own; pinned in `trap-net-escape.test.js`). (3) The twin plays the unseen creatures alive, dead and gone (removed). (4) A hidden creature held in a net that tries to escape again (the brain sends `escape` each turn) is told to the DM once, not each time: `engine/features.js` `escapingUnknown` keeps `told` on the hold's effect, the ids of the creatures it has been said of (never sent: an effect's fields are named in view-zones.js), and says nothing for one already told. The action is still spent and nothing is rolled; another creature's try at the same hold is new and is told once. `ai.js` is unchanged (it still chooses `escape`). Pinned by `trap-net-escape.test.js` and the twin's second try.
- **Still the DM's, so the tier stays `assist`:** the Net's AC 10 and its Immunity to Bludgeoning, Poison and Psychic damage (the engine makes no attack roll at a map object, and an object has no immunity in data; the DM is told when the Net falls), and the escape DC being the trap's own `dc.save`.

## Build notes: a pit is a place (#1555, DEBT T307 (1))

The SRD's Hidden Pit and Spiked Pit drop a creature to the bottom of a 10-foot pit whose smooth walls "need a Climb Speed, climbing gear, or magic". Until now a default `fall: 10` rolled the damage and left the creature on the lid's hex and level, so nothing held it. Built from what the engine already has for heights, not a new mechanism:

- **The pit is a hole in the ground.** When a `fall` step of an object's trigger runs for a creature and no floor lies at the pit's depth under it (so a 10-foot pit, or one whose placement `fall` is 10; a deeper pit with a floor below is the deep pit above, unchanged), the hex's tile goes down by the depth, as Earthquake's fissures cut a trench (`map.js` `trench`: the tile's own `h`, a lasting change of the map that an undo takes back), and the creature falls to the surface of it (`resolve.js` `intoPit`, then the ordinary fall to the surface: 1d6, Prone, Feather Fall, the room it lands in). The object keeps `sunk` (feet) so the ground is dug once: the next creature finds the hole made. Reach, cover, sight, areas and the way out then follow from where the creature stands (a creature on the rim and one at the bottom are two cells apart): there is no special case for them. `resolve.js` `stepFall` hands the pit to `fall` when the placement gives no `fall` of its own (effects.js passes the object only then).
- **The way out.** From the bottom of a dug pit a walking creature's step up the wall is a climb (the engine's 10-foot rise), and `world.js` `moveOptions` offers it only to a creature with a Climb Speed (its own, the DM's `setSpeed`, or Spider Climb lending one) or a **Climber's Kit** in its gear (the one climbing gear the SRD names and the engine can read: `climbingGear`). Flying, a teleport, a push and the DM's `place` are not walking and are not asked. `move` refuses the rest in words that say why (`movement.js`). A rope, and a creature at the top to lower one, is read by nothing: the DM places the creature (said in the entries' `text`).
- **Falling in again.** A creature that walks (climbs down) onto an open pit's hex from the rim goes over the edge and falls in (`movement.js` `trip` stands it over the hole first), taking the fall as it did onto the lid; a creature already at the bottom is not dropped again and sets nothing off by moving to another hole's bottom. A flyer over the lid does not fall, and the ground is not dug for it.
- **What cannot be dug** (water, or a floor of another level within the depth under the hex) is the DM's: a `manual` note, the fall's damage, and the creature stays where it is.
- **The tiers stay `assist`.** Every part of the trap's own text that the engine runs is run (the trigger, 1d6 and 2d8, the lid that stays open, the Study, the spike, the escape); "a similar object" wedged under the lid and Arcane Lock holding it shut are the DM's, and `trap-study.test.js` holds both pits off `auto`. DEBT T307 (1) says what is left; `keep-trap-tiers.test.js` plays the pit's escape.
- **Hidden information.** The pit is in the map as a tile height, sent as any tile is (a pit in a region not revealed is not sent). A creature the party does not know of in the pit, climbing out of it or refused, is sent to nobody (`packages/server/test/twin-pit.test.js`: alive, dead, gone; the refusal reaches the DM alone). A creature that is not the party's never walks onto a trap it knows of, so none falls in by walking; one that springs a closed pit in a hall the party sees shows the open lid and the sunken ground (DEBT T310). Tests: `packages/rules/test/pit-place.test.js`.

## Build notes: Light from an item names its object (#1560, DEBT T308)

`use` takes `object` for a map object's own use and refuses it beside `item` ('Use an object or an item, not both'), so a Light read from a Spell Scroll or cast from a wand could only light its user. Built without changing that:

- **The key is `cast: { object }`.** A nested key, because a flat `object` is the map object's use and a second flat name (`castObject`) would sit among the aim fields (`target`, `hex`, `choice`) that the item path forwards as they are; `cast` says that what is inside is the aim of the spell the item casts, and leaves room for another aim field a later spell needs. It is checked in `planItem` (before anything is spent): the item must cast a spell, `cast` is `{ object?: string }` and nothing else. `itemSpell` forwards `cast.object` to the cast as `object`, so `cast { spell, object }`'s own checks hold word for word: `aimObject` (what a player may name, a clear line, Touch for Light), and `lightObject`'s (held, Large or smaller) handed to the DM after the cast. `cast: {}` names nothing and the light is on the reader as before. `object` beside `item` is refused with the same words and a pointer to `cast: { object }`.
- **The client.** `lightaim.js` `itemAim` turns the aim's `object` into `cast: { object }` for an item's `use` (`castAct` in `app.js`); `lightFor` no longer skips an item's cast, so the hint bar and the tap on the object work as for the spell. The Items tab sent a self spell at once, so `panelAct` (`app.js`) arms the spell (`armItem`) when the row's plain `use` is a Light with an object in reach; a Light with none in reach is sent as before. Checked by hand at 1280x800 and at 390x844 with touch (the row, the tap on the chest, the die: the chest is lit, the scroll used up); no smoke step yet (DEBT T313).

## Build notes: room at the bottom of a pit (#1561, DEBT T310 (2), (4), (5))

Three things a table meets when a party files into a pit, settled in `resolve.js` (`intoPit`, `stepFall`), `world.js` (`moveOptions`) and `movement.js` (the refusal):

- **Two creatures in one cell.** The bottom of a pit is read as the deep pit's landing is: `nearestFree` (`world.js`) names the nearest space at the bottom where the creature fits and nobody stands, the creature comes down there and takes its fall (1d6, Prone) as before. The SRD has no rule for a creature that falls onto an occupied space; the nearest rule it has is Moving around Other Creatures ("You can't willingly end a move in a space occupied by another creature"; one that somehow ends a turn in a shared space has the Prone condition unless it is Tiny or larger than the other), which is about a move and a turn's end. Followed instead: the engine's own convention for a fall (the deep pit's `nearestFree`, and `arrival` for a summon), so that no two creatures stand in one space, and the DM is told when there is no room. A pit is one 5-foot hex, so the spaces at its bottom are the neighbouring holes (two pits side by side, a trench); with none free the DM is told ("the bottom holds no room for it"), no fall is rolled (as the deep pit does when it has no room), and the creature is put on the nearest space of the rim level with where it stood, not left over the hole, where the gravity pass that follows an action would bring it down onto the one at the bottom (`pit-place.test.js` plays `comeDown`). A creature the party does not know of at the bottom stops no one (`knownTo`, as `arrival` reads it): the party creature lands in the same space as it, at the bottom (the two end in one 5-foot cell: the SRD allows a creature that somehow ends a turn in a shared space, and the engine cannot choose another without telling of the creature), and the DM alone is told (a `manual` event that names both, sent to nobody else), because where a party creature lands must say nothing of what the party cannot see. Through the table's own actions this is not reached: a walk onto a pit's hex finds the creature first (a bump: it is revealed and the walk stops on the rim), a closed pit has no bottom to stand in, and no push, teleport, `place` or `setObject` springs a pit, so no `twin()` scenario can drive it (`twin-pit.test.js` holds the bump); `fall` itself is played with the creature hidden and not in `pit-place.test.js`. A walk into a pit whose bottom is full of creatures the party knows of is refused as an occupied place.
- **The spikes are at the bottom.** After the `fall` step of an object's trigger (`stepFall`), a creature that the fall did not take down (a pit that could not be dug, a flyer over the lid, a bottom with no room) is not in the pit: the steps still to run for it are not run (a Spiked Pit's 2d8 Piercing), and the DM alone is told, so that he deals them if it ends up on the spikes. A creature at the bottom takes both, as before.
- **The Climbing setting off** (#1561, ruling in #1647, DEBT T315). The setting says whether "faces too high to step up" may be climbed (`settings.js`). **Ruled (the lead, V095): off means no climbing without a means of one's own.** It does not take away a creature's own Climb Speed (SRD "Climb Speed": it traverses a vertical surface; Spider Climb is one), and it does not stop the pit's own way out (SRD Hidden Pit and Spiked Pit, "Escape": a Climb Speed, climbing gear or magic). So with it off: a creature with a Climb Speed climbs as with it on, a wall and a pit alike; a creature with a Climber's Kit climbs **out of a pit** and no other face (the kit is what the pit asks for, not a Climb Speed, so a wall elsewhere is still refused); a creature with neither stays as it was. `moveOptions` (`world.js`) bars the faces for the last two (`barred`) except the step up from a pit's bottom for a kit; ladders and ropes were never the setting's. The refusals say why (`movement.js`): at the bottom of a pit the pit's own words (it needs a Climb Speed, climbing gear or magic), and elsewhere, for a place only a climbed face reaches, that the setting is off and the creature has no Climb Speed (`moveOptions` with `unbarred` lays the ways out as with the setting on, to find such a place; `unpitted` the same without the pit's walls). With the setting on (the default) nothing changes.
- **Climbing gear is read by its id** (DEBT T310 (6)). The SRD's Climber's Kit has no entry in a pack (Adventuring Gear is kept by name in `gear`), so the id is the kebab-case key the engine reads gear by elsewhere (`poisoners-kit`, `thieves-tools`): `climbers-kit`, from the gear name with its count taken off ("Climber's Kit (2)", "2 Climbers Kits"), whatever the case, apostrophe or plural; a pack item of that id on a built sheet counts too. The name as the SRD prints it, followed by anything, is kept as a fallback for older sheets and imports (`climbingGear`, `world.js`). A rope, or a creature at the top to lower one, is still read by nothing. Tests: `packages/rules/test/climb-setting.test.js`, and `pit-place.test.js` for the pit.
- **Not done.** DEBT T314: a creature with no room is left on the rim over the hole; T310 (3) stays (done in #1622 below); (6) done with the Climbing setting above. Tests: `packages/rules/test/pit-place.test.js`.

## Build notes: a Large creature and a pit (#1622, DEBT T310 (3))

Until now a creature fell into a pit by its anchor hex alone: a Large (or bigger) creature whose anchor stood on the lid dropped to the bottom with its other hexes inside the rock, and one whose anchor stood elsewhere was left standing with a plain note, though the pit was dug under one of its hexes. **Decided: (a), a creature falls in only when the pit can hold it.**

- **Why (a), not (b).** The SRD gives the Hidden Pit and the Spiked Pit a depth ("10-foot-deep") and no width, and a creature's space is "the area that it effectively controls", 10 feet across for a Large one (Creature Size and Space). The engine's pit is the one hex it was placed on (`sunk`, one tile of the map). Reading (b) would dig the ground of every hex the creature covers: ground that belongs to no pit, objects standing on it, other levels' floors, all dug by a trap placed on one hex, which no rule says. A wide pit is laid by the DM as several hexes (each a pit, or a tile lowered by the DM), and a creature that covers all of them falls into all of them.
- **The rule.** `resolve.js` `intoPit` digs the pit's own hex as before (it is sprung: the lid is open and the ground is gone, for the next creature too), then asks `world.js` `bottomHolds`: every hex of the creature's footprint, from its anchor, has floor within a step of the bottom, and no wall runs between its parts (`fitsOn`, as the deep pit's landing reads it). A Medium or smaller creature is the footprint of one hex and is as it was. One that holds falls to the bottom under its own footprint, where `nearestFree` (#1561) finds the nearest anchor whose **whole** footprint is free (it already read the footprint; `pit-large.test.js` pins it for two Large creatures). One that does not hold **stays where it is**, with no fall rolled and no damage, and the DM alone is told (a partial `manual`: "the pit is one hex wide and it fills 3 hexes"): the SRD has no rule for a creature too big for a pit, so what the lid and the floor round it do under its weight is the DM's ruling (it may break through, be wedged or stand), and he works out any fall. The steps after the fall (the Spiked Pit's 2d8) are not run for it, and `stepFall` tells the DM so, as for any creature the fall did not take down. The pit is still sprung: the state is `open`.
- **A wide pit laid as hexes** drops a Large creature only when every hex under its footprint has been dug, which `fall()` reads (test 4 of `pit-large.test.js`). A move does not get there: the move stops at the first hex sprung, and the creature stays on the rim with the DM told it is too big for that one. After that, the dug hex keeps the footprint of the next step from being a legal place to stand. The DM is told once for such a pit (the next section).
- **The pit's own column.** `fall` decided whether a pit has a floor 10 feet under it (the deep pit, whose fall goes to the floor below) by the column under the creature's anchor, which for a Large creature is another hex, or one that an earlier hex of a wide pit had dug. It reads the pit's own column now (`world.js`/`resolve.js` `fall`).
- **Held up at the edge.** The gravity pass read the floor under a creature's anchor alone, so a Large creature whose anchor stood over a dug pit would have come down it the moment the action ended, with its other hexes on the floor. `world.js` `straddles` (a creature of several hexes, its anchor over a dug pit's hex, another hex of it on a floor at its height) holds it up in `comeDown`, and `moveOptions` lays its ways out from the floor under its other hexes, so it walks away. At first this was for a dug pit's hex only; it holds at any hole now (the next section).
- **Hidden information.** A creature the party does not know of that springs a closed pit is T310 (1) and not widened: it was not walked in by any action the table can send (a creature that is not the party's does not step on a trap it knows of, and no push, teleport, `place` or `setObject` springs a pit), so no `twin()` scenario reaches it, and `twin-pit.test.js` is unchanged. What differs is for the same creature: a Large one now draws no fall dice where a Medium draws 1d6, and the note is the DM's alone. The lid and the sunken ground players are sent are the same either way (the pit was dug for the Large creature before this too). Tests: `packages/rules/test/pit-large.test.js`.

## Build notes: a Large creature at the edge of any hole (DEBT T364 (1) and (3))

#1622 held a Large creature up only over a dug pit's hex. Three things followed from that, settled here.

- **Any hole holds it up.** A creature's space is "the area that it effectively controls" (SRD 5.2.1, Creature Size and Space), so, in the engine's reading, a floor under any hex of it holds it, whatever the hole under its anchor is made of (the SRD has no rule for a space that is only partly supported). `world.js` `holdFloor` is the floor: a creature of two or more hexes, no floor of its own under its anchor, a surface lower than it in the anchor's column (the hole: a dug pit, an Earthquake trench, a lowered tile, a gap in an upper level), and under one of its other hexes a floor at its height (exactly: `ground`, as for a creature standing on it) that a creature can stand on. `straddles` is `!!holdFloor`; `comeDown` still returns early for it. A Medium creature, or a Large one with no floor under any hex, falls as before. A creature above flat ground (its flight or Levitate ended 5 feet up) has no floor at its height and is not held: it falls, as before.
- **One read of what it stands on.** `world.js` `standing(s, e)` is `ground(map, pos)` for a creature with a floor under its anchor (every creature of one hex, always) and `holdFloor` otherwise. `moveOptions` (the level it walks from), a leap (`here`, the level it must land on and the walls it crosses), `trip` and `plates` (the trap under another hex of its space, which a creature with no floor under its anchor used to set off for nobody) read it. No read for a creature of one hex changed. `trip` is reached in a walk only with an anchor on the ground, so the straddler's `trip` read matters for a dismount onto the edge; `plates` is tested directly.
- **A wide pit says "too big" once for a step.** A wide pit laid as several pit objects goes off a hex at a time in one step, as `trip` reads the map's objects in order, and each hex that left the creature on the rim told the DM it was too big. `resolve.js` `intoPit` still gives the note (marked in `world.js` `STRANDED` with the creature's id), and `movement.js` `trip` keeps the last of the creature's notes added in the step and removes the others (`oneNote`). Whether a hex goes off is `trip`'s own reading of it (a cell already under the creature's space before the step does not; a trigger that does not read the lid's state, or `who`, or `calm`, or a lid too far in height does not), so a hex that does not go off is never counted: a first attempt that guessed at what was still to come left a creature stranded with no note when a later hex did not spring. Chosen over a note for each pit hex, which tells the DM the same thing twice, and over remembering what was told on the creature, which would add state. A pit sprung by another way than a step (a link) gives its own note. Two pits of one hex each sprung in one step give one note too, naming the last: the DM sees each lid's `triggered` event. If a later hex in the same step dropped the creature after an earlier one marked a note, the earlier note would stay although it fell; no `move` reaches this (the step is refused where the creature would not fit), and DEBT T364 (3) keeps it for the other callers of `trip`.
- **Hidden information.** `comeDown` returns for `straddles` before the sent-floor handling (`shown`, `sentUnder`, `rolledOnSent`): a known creature of another side held by a floor on a level players are not sent is shown in the air (as it was for a dug pit), and a hidden creature that is held draws no fall dice where it used to draw them (T310 (1) and T215 are the family; this does not widen it, and it reads the real map as `comeDown` always has). Nothing else a player is sent changes, and the notes are the DM's alone. No `twin()` scenario was added. Tests: `packages/rules/test/straddle.test.js`, with `pit-large.test.js`.

## Build notes: pit leftovers (#1641, DEBT T314, T364 (3))

Two review points of #1561, settled in `resolve.js` (`stepFall`, `atBottom`).

- **Only what acts on the creature is skipped.** After the `fall` step of an object's trigger, a creature that is not at the bottom of the pit loses the steps still to run that act on it, and keeps the rest. **Chosen rule:** a step still to run runs for such a creature only if it is one of `set` (the pit's own state), `reveal` of an object (not `reveal: target`, which shows the creature), `objects` (an area step on map objects) or `manual` (a note for the DM). Every other step is skipped: `damage`, `save`, `attack`, `condition`, `heal`, a second `fall`, `move`, `teleport` and the rest, which are aimed at the creature, even inside a branch of a skipped step. The reading is conservative: a step the engine cannot tell is harmless is held back from a creature that is not in the pit, and the DM is told. `stepFall` gives the frame a list of steps of its own (what the definition holds, and what the other creatures of an area share, is untouched) and moves the rolls an area shares to the places of the steps that stayed. The DM's note (`manual`, "is not at the bottom of ...") now names what was skipped ("2d8 piercing damage"), and is told only when something was.
- **At the bottom is read from where the creature is.** `atBottom`: one hex of its space is the pit's own hex, and its height is the pit's floor: for a pit dug as a hole (`sunk`) the dug floor (`objectZ`), for a deeper pit (a floor within its fall) 10 feet or more under the lid. It is no longer "not lower than it was", so a creature that came down on a rim neighbour a step lower (the nearest free space, when the bottom is full) is not counted as taken down and takes no spikes. The same reading is held for a creature put by `nearestFree` in the next hole or on the floor beside the pit's own space in a deep pit: it was dropped by this pit but is not at its spikes, and the DM is told, who may deal them. A creature at the pit's own bottom, of any size that fits, takes all of it as before, and a dead one (the fall put it at 0 hit points) takes the spikes too (T310 (4)). The valley's and the keep's traps play as before (`traps-keep`, `keep-trap-tiers`, `trap-study`).
- Tests: `pit-place.test.js` (a homebrew pit with a note and a state set after its spikes: a flyer, a pit that could not be dug, a rim neighbour a step down, the next hole; at the bottom all run), `deep-pits.test.js`.

And one from the review of #1626 (DEBT T364 (3)), settled in `movement.js` (`trip`, `oneNote`) and `resolve.js` (`intoPit`).

- **One note for each pit sprung that held the creature, and none for a creature that fell in.** The note for a creature too big for a pit is marked in `STRANDED` with the creature and the pit (`{ who, pit }`), and names the pit's hex, so that two notes say which lid each is for. `trip` keeps the last note of each pit it marked in the step (a pit that goes off twice in a step, by a link, is told once) and removes them all if the creature fell in during the step (a `fell` event for it, or it stands lower than where the step began): a note "it stays where it is, with no fall rolled" for a creature that a later hex then dropped in would be false. This **replaces** "the one note for a step names the last pit" of the section before: two one-hex pits sprung in one step are two notes (each lid also has its `triggered` event), not one that names only the last. A wide pit laid as several pit objects that leaves the creature on the rim is a note for each hex, and one a later hex drops in is none. Reached by a walk only where the destination is a place the creature may stand (a hole a step down, `fitsOn`), as the tests do; by no other `trip` caller today (below).
- **The callers of `trip`**, each reads one `trip` and so the same rule, for the notes added in its own call (`from` is the length of the events when `trip` began, so a note from another call is never touched): `walk` calls it after every 5-foot step (a step that sprang anything ends the walk, so at most one call of a walk has notes); `mount` calls it once, after the rider has been put on the mount's space (`prev` is where it stood); `dismount` calls it once, after the rider has been put on its landing space. Neither mount nor dismount has more than one step, so `oneNote` there only keeps one note for each pit. Nothing else in `movement.js` calls `trip`.
- Tests: `pit-place.test.js`.

## Build notes: a count of darts for each creature (#1577, DEBT T272 (6), T307 (3))

The SRD's Poisoned Darts: "Each creature in the darts' path must succeed on a DC 13 Dexterity saving throw or be struck by 1d3 darts, taking 3 (1d6) Poison damage per dart." #1523 rolled the 1d3 once when the trap went off, before any save, and shared it among everyone caught; so a save that held still drew the die, and two creatures were struck by the same number.

- **Rolled where the damage is rolled.** A damage step whose `times` is dice (`"1d3"`) rolls it in `effects.js` `rollDamage`, when that creature's damage is rolled: so after its save (a creature whose save holds rolls no count and no dart), once for each creature that is struck, each its own. A dart is its own 1d6 as before. A whole-number `times` is as it was, and `sharedRolls` leaves a step with a dice `times` out of the damage shared in an area. `rolledSteps` (`objectsteps.js`) no longer rolls anything and is a pass-through for `runOff` in `movement.js`.
- **Told.** Each count is put on the object's `triggered` event as it is rolled: `rolled: [{ id, dice, total }]`, one for each creature that rolled one (none when every save held). The damage event's dice are the darts, as before.
- **Other content.** Poisoned Darts is the only SRD entry with a dice `times`; the homebrew fixture's Ember Statue has one in a Cone trigger and reads the same but for one sentence of the reader (rolled for each creature the damage reaches, after its save). A spell's or a monster's action never has one.
- **Hidden information.** The count draws dice for each creature the steps reach, so the creatures must be ones the party knows of. A `cone` leaves a creature the party does not know of out (`coneTargets`), so none draws a count; an `area` reaches every creature, so the linter refuses a dice `times` in a trigger with an `area`. A creature the party does not know of that is itself the one on the plate is T272 (5) as ever. Tests: `packages/rules/test/trap-darts.test.js` (the dice drawn: the save, then the count, then the darts; each creature's own count), and `packages/server/test/twin-traps-turn.test.js` ("darts' Cone with a creature the party does not know of in it": alive, dead, nobody; it fails with the `unknown` filter of `coneTargets` out).

## Build notes: the needle's failed disarm and its hour (#1577, DEBT T307 (4))

The SRD's Poisoned Needle: "a character can take an action to try to disarm the trap, doing so with a successful DC 15 Dexterity (Sleight of Hand) check. On a failed check, the creature triggers the trap", and a failed save "has the Poisoned condition for 1 hour".

- **`onFail` on a use** (`{ to?, effects? }`, only with a `check`): what a failed check does, the two things a use does when it works: the state the object goes to and the steps run, from the object, on the user. A use with no `onFail` is as it was (a failed check changes nothing; the time is spent, the item it costs is kept). The Needle's `disarm` goes to `sprung` and runs the save its `open-lock` use runs. The linter checks the keys, the state and the steps (`schema.js`), the reader says it (`reader.js`), and `engine/features.js` `use` runs it.
- **A timed condition in an object's step.** `ends: { after: "1 hour" }` on a condition step was for a spell of duration instant; the linter now allows it in a step a map object runs (a trigger's or a use's), and the engine already put it on through a lasting effect of its own length (`rolls.js` `timedKid`, named after the object, with no caster), which `advanceTime` and the fight's rounds end as any lasting effect ends. Dispel Magic does not end it, as for an instant spell's. A save that holds puts nothing on the creature.
- **The tier stays `assist`.** The failed disarm and the hour are run, with no `manual` step. The SRD's first trigger, "opens the lock with any object other than the proper key", is not: the needle is a separate object that no lock links to, so a pick, force or `setObject` on the lock, or Knock (which does not set it off), never reaches it. The `open-lock` use is how the DM, or a player who has found it, sets it off; an undiscovered needle cannot be used by a player, so it stays dormant with no event, and the DM is told when it is found (`find.note`). Raise it when a lock can set an object off (DEBT T307 (4), T324). The SRD's scaling for levels 5-20 is a choice of the DM who places it.
- **Hidden information.** A creature the party does not know of that works the needle changes the needle's state, which players who see the needle are sent, and draws its dice on the one stream (T272 (5), T274). This was so before #1577 (a failed disarm drew dice on main too); it is held by a `todo` twin in `twin-traps-turn.test.js`. The darts' Cone with such a creature in it is a green twin. Tests: `packages/rules/test/trap-needle.test.js`.

## Build notes: a lock that sets a needle off (#1585, DEBT T324 (1), T307 (4))

The SRD's Poisoned Needle: "Trigger: A creature opens the trap's lock improperly ... When a creature opens the lock with any object other than the proper key, the needle springs out and stabs the creature", and "The trap doesn't trigger if the lock is opened using a Knock spell or similar magic."

- **The shape: a link of the lock that names the way it was opened.** A link with `fires: true` follows a state (#1530). A key unlock and a pick reach the same state (`closed`), so a link may now say `uses: ["pick"]`: the ids of the lock's own uses that set the linked object off. `{ object: "needle", when: "closed", sets: "sprung", fires: true, uses: ["pick"] }` on a locked chest, iron door or door reads: when a creature opens this with a pick, the needle goes off for it. A link with `uses` is followed by a creature working that use (`engine/features.js` `use` through `setObject`, which has the creature and the use's id) and by nothing else: not a step, a turn, the key's `unlock`, Knock (a spell's step, no creature uses the lock), the DM's `setObject`, a reset or an object that broke (`engine/world.js` `objectPlan`, `linkFirer`). A link without `uses` is followed as before and a use does not follow it. Smaller than a new kind of object or a lock record on the needle, and it uses the plan, the checks (`planBlocker`) and the DM's note of what was left that links already have.
- **What a link can set off.** `linkTrigger` read a trigger with steps. It reads now the object's triggers with steps and its uses that ask nothing of the creature (`map.js` `firings`): a use with steps and a state to go to, and no `check`, `key` or `cost` (nothing is rolled or paid for the creature a link sets it off for). No new key of the pack's vocabulary: the shape is a use that has those things and no more. The reader does not print links, and its words for a use are unchanged (a line for such a use would change the invented pack's golden, outside this change's files). The needle's `open-lock` is that use, so the sting (the DC 11 Constitution save, 1d10 Poison, the Poisoned hour) is one list of steps (`NEEDLE_STING` in `objects.js`) that the failed disarm, `open-lock` by hand and the link all run; nothing is copied. The steps run from the needle on the creature that opened the lock (`objectsteps.js` `offTargets`, the shared "who does it reach" of a trigger, which `movement.js` `runOff` now uses too). A needle that is `safe` (disarmed) or `sprung` has no such use that leaves its state, so the link does nothing.
- **The rulings.** *Pick.* "Opens the lock with any object other than the proper key": the trigger is the lock being opened, so a pick springs the needle when the check succeeds and the lock opens, and a failed check opens nothing and springs nothing (the picker may try again, which is each time an action). *Key.* The proper key is the one thing the SRD names as safe: `unlock` has `key: true` and no link may name it. *Knock.* "Or similar magic": no object is used. *Force.* A creature that forces a lock open breaks the door or the lid; it puts no object in the lock and opens no lock, so the needle does not spring; the linter refuses a link that names a use with no tool (`uses` names only a way of opening that carries a `check.tool`, as a pick does, and not the key's). A DM who rules that a crowbar springs it uses the needle's `open-lock`. *A needle with no link* still works by `open-lock`, which the DM or a player who found it takes; the `find.note` and the entry's `text` say the map links it. *Trapdoor.* The pack's trapdoor has no lock to link; a homebrew lid with a `pick` use can carry the link.
- **The linter (`map.js`).** `uses` is a non-empty list of ids; it is for a link that fires; each id is a use of this object that carries a tool (not `key: true`, not a force or an ordinary use) and whose `to` is the state the link follows (`when`). A link that fires something with no trigger or `linked` use leading to `sets` is refused as before. The schema is unchanged (no `linked` key: it was tried, and the invented pack the reader's tests need would have had to carry it, outside this change's files).
- **Tier.** The needle is `auto`: finding it (Search, DC 15 Perception), disarming it (DC 15 Sleight of Hand, a failure sets it off), the lock, the Knock exception, the save and the hour are run. The SRD's "At Higher Levels" table is the placed object's `dc.save` and the DM's, as for every trap. `keep-trap-tiers.test.js` pins `auto` for it and `assist` for the other five of the seven that are not manual.
- **`planBlocker`** refused a plan in which an object that already fills its hex (the chest) changed to another state that does, as if it came to fill the space. It now asks only of an object that comes to block (its present state does not): a chest picked open is not "shutting someone in".
- **Hidden information.** A creature the party does not know of fires no link (`firer`), so it springs nothing by picking the lock; the needle is left as it is and the DM alone is told (the same partial `manual` a plate gives). What a pick already sends, the chest's `object` event and the check's dice on the one stream, is T272 (5), T274 and DEBT T326: the new twin case in `twin-traps-turn.test.js` is a `todo` for the living creature, and asserts before its verdict that the needle was left alone and the DM told.
- **What the DM adds to a map.** The link on the lock (`links: [{ object, when: "closed", sets: "sprung", fires: true, uses: ["pick"] }]`) and the lock's key as before; the map editor's Links has the controls since #1588 (below), and an adventure module's own checker (`adventure.js` `MAP_KEYS.link`) lists `uses` among a link's keys. Cliff Keep's own map is Isaac's and is not changed here. Tests: `packages/rules/test/trap-needle.test.js`.

## Build notes: the editor's links that fire (#1588, DEBT T327)

- **The form.** After "Pick an object", the Links part of the Properties form shows "Sets it off, for the creature that works this one" (`fires: true`) only when the picked object's kind can go off into the state chosen under "it puts that": `map.js` `firings` (a trigger with steps, or a use that asks nothing of the creature), read by `editor.js` `canFire`. With it ticked, "Only when opened with a tool" is offered if this object has a use the linter accepts in `uses` (`toolUses`: a `check.tool`, not `key: true`, leading to the state the link follows), with one tick box for each such use, all ticked at first. Changing either state draws the part again, so what is offered is always for the states picked. Nothing is copied from the linter: it is imported, and Add link also runs `lintMap` on the object with the new link and shows the linter's own sentence if it would refuse it (a Cone with no `aim`, say) instead of adding it.
- **The list line.** A link that fires reads "When picked: Poisoned Needle (o2) goes off" (a use's past tense when the editor knows it, else `opened with "<use name>"`); with no `uses` it names the state, "When closed: ... goes off". An ordinary link reads as before.
- **The module checker.** `adventure.js` `MAP_KEYS.link` lists `uses`; whether it is right for the object stays `lintMap`'s sentence, as for `fires`.
- **Tests.** `packages/client/test/editor-links.test.js` (what is offered, the line, that what the form builds passes `lintMap`), `adventure.test.js` ("a module's lock may carry a link that sets a needle off for a pick"), and the `editorbar` smoke pass (the form at 1280x800 and at 390x844 with touch: a 44 px target for each control, the line, the saved link).

## Build notes: a second find (#1665, DEBT T307 (2), (3), T272 (1), (2))

The Fire-Casting Statue's glyph and Poisoned Darts' holes were the DM's, handed over by a `find.note` when the plate was found (#1540). The SRD finds each by a further Search, from the plate's find, and disarms the trap by what it then holds (defacing the glyph, plugging every hole). They are now a **second stage of finding on the same object**, in data. Two keys are new, both in `schema.js` (`lintObject`, `lintFind`, the key tables and `HOMEBREW_RANGES`) and read by `reader.js`; no format or state version changes (a placed object and a save carry nothing new: the second stage is one more state name).

- **`find.then: { to, dc, action?, skill?, feet?, note? }`.** A further find, from the state `find.to` names: with its own action (`search` by default, or `study`), its own `skill` (held to the action's, as for `find`), distance (`feet`, 5 to 30, a Search's own 15 or a Study's 5 if it says none), DC (`dc`, a whole number, the kind's: a placed object's `dc.find` is for the first find only) and `note` (what the DM alone is told when it is made). `to` is a state of its own: not hidden, and not `find.to`. There is no `then` inside a `then`: one more stage is all the SRD's traps have. The statue's is a Search, Perception DC 10, within 5 feet, to `traced`; the darts' a Search, Perception DC 15, within 15 feet (a Search's reach: "examine the walls" gives no distance), to `traced`.
- **How it is looked for.** `world.js` `furtherOf` is the second find of an object that is in `find.to` and whose kind has one; `findsFor` (what a Search or a Study may find from where a creature stands) now covers hidden objects and such found ones, `findDC` and `findBy` read the second find when the object is in its state, and `finding` moves the object to its state and tells the DM its note. It is one check against everything near, as ever: a Search that finds a plate and, in the same roll, a glyph on another found plate counts both, and the check is rolled whether or not anything is there. **A hidden plate and its glyph are found one after the other**, never by one roll (the glyph is looked for from `found`). `findable`, the first find's test, is unchanged, so **no passive score ever finds a second stage**, whatever the table's `passiveFind` (engine/movement.js reads `findable` only).
- **The uses.** `from: ['traced']`, so a plate that has not had its glyph found is offered `wedge` and nothing else (`usesFor`; a use from the wrong state is refused: "the fire-casting statue is spotted", the same words as for any use from another state). The statue: `read` (Study the glyph: an action, Intelligence (Arcana) DC 15, `tells` what it means), `deface` (an action, to `safe`); the darts: `plug` (an action, to `safe`). `wedge` is offered from `found` and `traced`. Defacing does not need the glyph to have been read, as the SRD has it. The `safe` state's name is now "disarmed" (it was "wedged": a glyph defaced or holes plugged is not a wedge).
- **`use.tells: text`** (at most 200 letters): what the use tells the user when it works. A use may now have only a `tells` (reading changes nothing about the trap): the linter accepts a use with no `to`, no `effects` and a `tells`. The line goes as a `say` event spoken by the object (`from: 'dm'`, `as` the object's id, `name` the object's name, `far: true`, `to: [the user's player]`): `view-events.js` already sends a `far` line only to the players `to` names, so the reader's player and the DM are told and no other player, and a creature no player runs (the DM's, a hero nobody claimed: `ownerOf` is null) tells the DM alone (`to: []`). A new kind of event would have meant `view-events.js` and the client; DEBT T379 (3) says what the borrowed event costs (the client shows it as table talk, the history says "spoke"). A failed check tells nothing and may be tried again (each try is an action in a fight).
- **A sharp tool, and the plugs.** The object vocabulary can spend an item (`use.cost`) but not require one that is kept, and "a sharp tool" is not spent; so `deface` and `plug` ask for nothing, and the second find's `note` tells the DM, when the glyph or the holes are found, that it may refuse them if the creature has nothing for it. The SRD gives the holes neither a number nor a time, so `plug` is one action for all of them. No item list was invented.
- **The notes shrink.** The statue's plate says nothing to the DM when it is found (the glyph and the tool are the second find's note); the darts' says only that the SRD gives them no path, which stays the DM's (a `manual` step when it goes off). Both tiers stay `assist` (the tool and the plugs asked of nobody, wedging something that is not a spike, the darts' path, and Isaac's open question k06); `keep-trap-tiers.test.js` pins them, with the reason in a comment.
- **Hidden information.** Nothing of the second stage is sent until a party creature has made the find: the object is sent in the state it is in (`found`), `usesFor` offers what it offers for a plate with no glyph, no DC is ever sent, and the content a client holds is the SRD's public text. A creature the party does not know of that takes the Search action rolls nothing and finds nothing, as for the first find (#1542; `searchingUnknown`), and the DM alone is told, the glyph and its DC with what lay within its reach; its `read` or `deface` of a glyph that is not found is refused ("spotted"), to the DM alone; none of it moves a die, so what Pat is sent is the same in both worlds. Twin: `packages/server/test/twin-traps-turn.test.js` ("a creature the party does not know of that searches for, reads and defaces a glyph nobody has found": alive, dead, gone; it fails with the guard of the Search out). What a creature the party does not know of that defaces a glyph the party has found changes (the plate goes to `safe`, which players who see the plate are sent) is T274's family.
- **What is left** (DEBT T376 to T379): a plate that goes off and resets is `found` again, so its glyph or holes are to be found again; the glyph is measured from the plate, not from a statue (it is not an object of the map); a placed object cannot give the second find its own DC; a sharp tool and the plugs are asked of nobody; the reader's fixture (T377) does not yet use the new keys.
- **Tests.** `packages/rules/test/trap-stages.test.js` plays both traps through `apply()`: the plate found, the glyph or holes found, read, defaced or plugged, the trap no longer fires; a failed second find; a Search from too far (every seed from 10 feet finds nothing at the glyph, and the same seeds find it from 5); no passive find; a creature the party does not know of; what the player is sent (no `traced`, `glyph`, `read` or `deface` anywhere in the view before the find); the linter and the reader. `trap-study.test.js` and `keep-trap-tiers.test.js` follow the shrunk notes.

## Build notes: sight through floors (#2047)

KT50's dress rehearsal found that under the sight rules `los` and `light` (not under `rooms`) sight passed through floors: from the yard the party was sent, and toasted of, rooms of the cellars and crypts under it. `sight.js` `sightline` stopped a line between two heights only by a floor in the column of its lower end (`floorBetween`, up to the height of the higher end), so a floor in any other column, or one higher than the eye, let the line through.

- **The rule.** A line between two positions that are on different levels (`under` gives each its level; a flyer is on the level under it) is stopped by a floor it passes through, in any column along it, for `inView` and so for everything built on it: `tilesInSight`, `regionsInSight` and `lookAround`'s toasts, `seesPlace`, `canSee`, `lightAt`, the creatures the party sees. A floor is a tile of a level at `level.z + tile.h` (a water tile's is its bed, so the surface is looked through). The line is looked at every half hex for the columns it crosses; a floor is across it where the line's height in that column reaches the floor's height. No new field, no new state.
- **What lets it through, as the map says.** A column with no tile on any level (a hole, the edge of a level, a pit's hex with the tile dug out), a floor the line runs over (a stair that falls away under it, the lip of a pit it clears), a floor it runs under without having gone through it (a cave under a hole). The eye's own floor is not between: in the eye's column the surfaces at or below the eye are left out, so a creature at the rim of a hole sees down it. But the eye is at the middle of its hex, over its own floor, so a line that leaves its column already under the ground (the line down to a cellar under the yard) is under every column of ground it then runs through, at or below the eye's height and no lower than where the line left the eye's column: those floors stop it. The far end's column is read whole for a place. For a creature (`inViewOf`: `stands`) the floor it stands on is not between it and an eye at its own hex or the one beside it, so a creature on a roof is seen from the ground at the roof's foot and sees the ground from the roof's edge (levitate.test.js); further out, a line that is under that floor, or reaches it, is under the ground the creature stands on (a creature in a cellar under the yard is not seen across it). `inView` asks both ways round, so a place is seen if either end can see the other.
- **What does not change.** Two positions on one level, hills, dips and dug pits of its tiles included (a pit is the tile's own `h`, `trench`): the test is not asked, and sight is as it was (the replays and goldens pinned to main are byte for byte the same). Nor `sightline`'s other readers: `what` 'both' (a line of effect, cover) is not asked, `floors` false (`pastFloors`, a light through a level players are not sent) reads no floor, as before, and a light source's own line to a place (`shine`, `litPast`) reads the column floor only, as before: what a light reaches is not what the party is told of (a place, or a creature in it, is sent only to a party member with a line of sight to it, however it is lit; `zone-light-sent.test.js` pins a Daylight on a loft lighting the open ground). Cover and line of effect between levels still read only the column floor (`floorBetween`): that is for another issue.
- **Hidden information.** The cellar is a room not revealed; under `los` and `light` its tiles, the region's reveal and the creatures in it were told to players across any floor. Now none is, unless a line reaches it past the floors. Twin: `packages/server/test/twin-sight-floors.test.js` (a cellar 30 feet down under a hole in the yard, in one world and not the other, alive, dead or nobody in it; the party walks about the yard; `los` and `light`). It fails with the floor test out. Unit tests: `packages/rules/test/sight-floors.test.js` (the hole, the rim, a rise over the cellar, a stair, a loft, one level, `shine`).
- **Left.** A floor of a level players are not sent still stops a line between levels in the real map (a loft in a room not revealed over the party, with a flyer beyond it): as `floorBetween` always did, and judged like the areas' floors (`areaCut`, #1440) it would be a change of its own. The sight caches (`sightline`'s lines, `tilesInSight`'s floods) are kept by walls and objects, not tiles, as before: a floor made or taken away in the middle of one action shows in the next.

## Build notes: leaping clear of a pit (KT50, #2053)

The Pit trap's text says whoever steps on the cover "must leap clear or fall in", and a creature that made the save was left standing on the open pit (KT50). Ruling (lead, V131): on a success it leaps clear.

- **Which triggers.** An `enter` trigger whose effects hold a `save` with a `fall` among its `onFail` (`leapable`, `engine/movement.js`). The Hidden Pit has no save (SRD) and is as it was. A glyph, a portal and a trigger a link fires from elsewhere are not asked.
- **Where to.** The hex it stepped onto the lid from. If that hex is taken (the ally it was passing through, a creature it dragged), the free hex beside the pit nearest to it that is no open pit or hole and has no wall between; a covered lid is not counted as a pit, as nothing of it shows. With none it stays on the lid, and the DM alone is told (`manual`). A hex a solid thing fills is no place to leap to. A lasting area where it lands works on it as on a creature forced a step there (`stepped`, `entered`). A creature the mover's side does not know of takes no hex from it; the DM is told the space is shared.
- **What it says.** A `note` to whoever may know of the creature ("Jed leaps clear of the pit.", `why: 'leaptClear'`) and a `moved` back. The walk ends there: the cells walked (the column follows them) end where the creature is, and a follower that leapt clear stops following, as one that fell does. The movement onto the lid is spent. Undo puts it all back.
- **A push or a teleport** onto a lid is, as before, the DM's call or the fall's own.

## Build notes: sight through rock (#2056)

KT51's dress rehearsal found what #2047 left: under `los` and `light` a line between two levels was stopped by a floor tile and by nothing where the level had no tile, so a hero in a cellar was sent, and toasted of, rooms of the levels under it that no cellar tile lies over. The lead's rule (V131): a line that crosses a level's floor height in a column where that level has no tile is blocked, unless an opening is there.

- **The rule.** The height (`level.z`) of a level at or below the ground (height 0, `GROUND`) is solid wherever the level has no tile: the rock its rooms are cut in. A level above the ground stands in the air: where it has no tile nothing is there, and a line is as #2047 left it (a gallery looks down into its hall under a roof, a balcony over a floor, a wall walk over a yard; the review of this change found them blind when every level's height was rock under a floor higher up). `sight.js` `floorOnLine`, after the floors of a column, asks each level with no tile in it: does the line cross that level's height in this column, or (the #2047 reading of an eye at the middle of its hex) run under that height having gone down through it in the eye's own column? If so the line is stopped unless the column is an opening (`opening`). Asked, like the floors, only of a line of sight between two positions on different levels, so everything built on `inView` follows and nothing else does.
- **An opening, as the map says.** The map has no ceilings, so an opening is what its tiles and objects show: (1) open to the sky: the column has a floor under that height and none over it (a hole in a yard over a cellar, the edge of a loft or a roof, the foot of a cliff: #2047's cases, unchanged); (2) a stair: the floor next under that height in the column is a step, a tile raised from its own level (`h` above 0); (3) a way an object makes: an object in the column that joins two places (`to`: a ladder, a well's) or drops (`fall`: a pit), or the place one leads to. A column with no tile at all is no opening (the rock, or what is beyond the map). A room of a lower level under a floor higher up, with no tile of the level between over it and no stair or way in the column, is under rock.
- **A wall stands on rock.** The tiles of a cellar's edge with a lower room beside it in the open are the tiles of a roof's edge over a yard; what tells them apart is the wall on the edge. For a line of sight between two levels (`stopped`, `deep`) a wall of a level at or below the ground that blocks sight stops the line under its foot too, down to the floor of the level next below (`footOf`; without end under the lowest level). Not only to the top of that level's walls: the eye is at the middle of its hex over its own floor, and a line steeply down to the hex beside it is that low before it is past the wall. A rail or a window stops no sight and is not changed. A wall of a level above the ground has air under it (an upper room on posts over a yard is looked under from a wall walk) and stops a line only at its own height, as before.
- **What does not change.** Two positions on one level (not asked: the replays and goldens pinned to main are byte for byte the same); every line that crosses no height at or below the ground, and every wall above it; `what` 'both' (cover, a line of effect), `floors` false and 'column' (`shine`, `litPast`): none reads the rock or a wall's foot. An object with a `fall` that stands on a tile of its level (a pit with its floor drawn) is still a floor to a line, as #2047 left it.
- **The sight rule `rooms`.** `sight.js` reads the map, not the setting, and `canSee` (an attack's or a spell's "can't see", `modifiers.js`) asks `inViewOf` under every sight rule, as it did for #2047's floors. So on a Rooms table too a creature is not seen through the rock of a cellar or under the foot of its wall, where main saw it. What a Rooms table is sent is by rooms and is not changed, and above the ground nothing is: `sight-rock.test.js` pins a cast from a balcony at a creature in the hall below on a Rooms table.
- **Hidden information.** Twin: `packages/server/test/twin-sight-rock.test.js` (a crypt 60 feet down beside the cellar the party is in, with no cellar tile over it, in one world and not the other; alive, dead or nobody in it; `los` and `light`; `roofed`, the yard over both, fails with the rock test out; `walled`, open to the sky with the cellar's edge walled, fails with the wall's foot out). Unit tests: `packages/rules/test/sight-rock.test.js`.
- **Left** (DEBT T416). A lower room the map draws with nothing over it and no wall between is still looked into from the edge of the level above: those are the tiles of a roof's edge or of the rim of a hole, and without a wall the map does not say which is air and which is rock (a ground level that stops at its own edge with a cellar reaching out under where it stops). An opening is read from the real map, as a floor is (#2047's Left). Below the ground, a room two storeys high drawn as a lower level's tiles under a floor higher up, with no stair or way in the column, reads as roofed at the level between: an underground gallery that looks down into such a room is not seen from, or into, across that height unless the column is open to the sky. The ground is height 0: a map whose rock stands higher than that (a keep cut into a hill drawn above 0) has no rock rule there. A ground-level parapet drawn as a full wall stops a look down past its foot into a level below. Cover and line of effect between levels still read only the column floor.

## Amendment: a map's backdrop, and doors into the open air (#2067)

Design: `docs/specs/buildings-look.md`, Decisions 3 and 4 (stage B5, and the linter's door advice).

- **The field.** A map may carry `backdrop`, what stands round it. It is presentation only: no rule reads it. Each part is optional, and `{}` is allowed; a part that is there has both its fields and no other:

| Part | Fields |
|---|---|
| `land` | `z` (feet, within 100,000), `kind`: `grass`, `rock` or `sand` |
| `drop` | `to` (feet, within 100,000), `face`: `cliff` or `slope` |
| `water` | `z` (feet, within 100,000), `kind`: `sea` or `lake` |
| `sky` | `day` or `clock` |

- **The linter.** `lintMap` refuses anything else with a sentence (`map.js` `BACKDROP_PARTS`, `BACKDROP_SKIES`). No rule ties one part to another (a `drop.to` above `land.z` lints).
- **What players are sent.** The whole field, to everyone who is sent the map (`view-map.js`), as the map's name is: a player kept away from the party gets neither. It is the same for every player and says nothing of what is hidden, so it has no `twin()` test.
- **No new format or state version.** The field is optional, a map without it reads and is drawn as before, and `migrateMap` and `migrate` keep it as it is. No map edit changes it yet.
- **Amended (#2068, B6).** `drop` may also carry `open`, a list of different compass points (`n`, `ne`, `e`, `se`, `s`, `sw`, `w`, `nw`, north the top of the map): the sides where the land ends in the drop; left out, every side. An adventure module's map may carry `backdrop`. It is drawn (buildings-look.md, Build notes: B2 and B6).
- **Amended (review of #2068, lead ruling V133): the land's outline.** A backdrop may carry `outline`: `{ centre: [x, y], reach: [...], under: [...] }`, in feet. Seen from `centre`, spoke i of `reach.length` (8 to 360; spoke 0 east, turning toward more y) reaches `reach[i]` feet over the map's ground at the land's height (with its holes) and `under[i]` over that and every level above it; `under[i]` is never less than `reach[i]`. Levels below the ground never shape it, `centre` or either list (lead ruling V133): a cellar or tunnel is inside the cliff, not a bulge in it. `centre` is the middle of the ground with its holes filled, so a pit or a stair well moves nothing. It is the outside shape of the headland and nothing inside it: the module script's `straighten` works it out from the ground level and the levels above it at authoring time (`map.js` `landOutline`, 144 spokes, to a hundredth of a foot), and players are sent it with the rest of the backdrop. `lintMap` checks it (`outlineProblems`). The renderer draws the coast from it when it is there; without it, from the tiles the viewer was sent (DEBT T418).
- **Left (before #2068).** An adventure module's map cannot carry it yet: `adventure.js` `MAP_KEYS.map` is a closed list without `backdrop`, so the module checker refuses it. Decision 3 has the drop on the sides where the map's tiles end at an edge marked open; the format has no such mark, and B6 settles that. Nothing draws the backdrop until B6.
- **Doors into the open air.** `mapWarnings`, the map's advice list (it refuses nothing), says "A door opens onto no floor on its level; wall the far side or give it a floor. (Object "id".)" of a door on a cell's side or a traced line with no tile of its level on one side. A solid rock tile counts as a tile. The list is read today only where a world pack's battle maps are loaded (`worldpack.js`).

## Build notes: nobody climbs through rock or a floor (#2204)

A creature below ground could leave through the ceiling: it walked to a column the upper level does not reach over and climbed to the ground beside it, so the path finder took that as a short cut. One function now says what is climbed, `climbable` (`walls.js`); `moveOptions` asks it for every climb, so the path finder, the Party walk, followers, monsters and the preview agree.

- A climb goes up the column of the lower place, then across; down is the same way back. A floor over the lower place, up to the head of a creature at the top, stops it, unless it has been opened: an open trapdoor, or, for climbing up only, the open lid of a pit whose ground was not sunk (a pit over a room): going down into it is falling.
- A wall at the top stops it; a wall below is what is climbed.
- **Ruled:** from a level below ground (its `z` under 0) onto a ground or roof level the map does not say whether what lies between is air or rock (DEBT T416 (1) is the same question for sight). For movement it is rock, unless the lower tile is a stair or ramp (`h` over 0), the upper one is sunk below its floor (`h` under 0: a stair down, a pit, a ditch dug), or an open trapdoor or pit is over the lower cell or at the upper one.
- Within one level (a cliff, a ditch, a shelf) and between levels at or above ground (a loft, a roof) nothing changes. Steps of 5 feet or less are walked, not climbed, and ladders join what they joined.
- The Party control's "already there" (`groupmove.js` `stayPut`, #2210): a hero apart from the leader, on the destination's level and within `NEAR` (2) cells of the destination by its own way there. Anyone else comes along.

Tests: `packages/rules/test/climb-rock.test.js`, `packages/client/test/groupmove.test.js`.

## Build notes: a climb may name the ladder (#2217)

`move` takes `climb: <object id>` in place of `to`. The creature must be on either end of that ladder or stair, or beside it, and the engine moves it to the other end (beside it, if a creature the mover may know of holds it). A player may name only an object they are sent. A player who is not sent the far floor gets the object with `leads: "up"` or `"down"`, in the same column or another, and nothing else of that floor; every refusal that turns on the far place is then one line for them ("it takes more movement than … has left, or something is in the way"). The DM is told how it is. Tests: `packages/rules/test/climb-named.test.js`, `packages/server/test/twin-ladder-leads.test.js`.
