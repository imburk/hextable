# Spec: travel, and the atlas of maps

Status: draft by an agent (#293), to be reviewed by the design owner. **Amended 15 November
2026** (#347) to the owner's answers to all twelve questions (issue #193, the comment "Q&A
lead, 15 November, 08:30 ET"): four changed the design (parked places go stale after 10
days; the pin and route editor is in the first build; day and night light by the world
clock comes with travel; waiting players watch the place in play live), the rest are
confirmed on their defaults; see "Questions for the owner". Covers the owner's requests
of 14 November: large moves between places (a keep far from a port city), arriving by teleport,
leaving by teleport, or riding, walking or sailing there, "without moving 10,000 squares"; and,
added the same day, an **atlas of nested maps**: a continent map that shows where each group of
the party is, a click on a place that drops the table into it, a city map with jump points
between its locations, and a fight possible at any of those levels. The world is made once in
prep and imported. It also covers the debt lines P18 (`loadMap` and `starts`), the Teleport and
Teleportation Circle rows of the spell table, and the part of P12 about one scene at a time and
the size of a table file.

Every rules number below is from `reference/srd52/srd52-flow.txt`; line numbers refer to that
file. What is not SRD text is marked **(design choice)**. No published place, setting, adventure
or map is named or shipped: the examples are "a continent map", "a keep" and "a port city", and
every navigation picture is an image the DM uploads. The repo ships none.

## Problem

A table today is one map. `loadMap` (`engine/dm.js`) swaps it for another: the party is set down on
the new map's `starts`, every creature that is not the party's is deleted, the lasting effects of
those creatures and every area laid on the old map end ("the party moved on"), and what had
changed on the old map (open doors, revealed rooms, what the party has seen, the DM's edits in
play) is thrown away. That is enough for "next session we are in the cave". It is not enough for:

1. **Maps that are not battle maps.** A continent map or a city plan is about getting from one
   place to another. Walking across it cell by cell, at 5 feet a cell, is absurd: a port city two
   days away is tens of thousands of cells. On such a map you move by jump points and routes, and
   the map's job is to show where everyone is and let the table drop into a place.
2. **A world of several places, kept.** The party goes from the keep to the port city and back. On
   their return the gate they forced is still broken and the guard they left tied up is still
   there. Today the keep is gone the moment they leave.
3. **Getting there.** Walking two days, a day on a boat, a gallop for an hour: time passes, things
   recharge at dawn, spells run out, there may be an ambush on the road. Today the DM presses
   `advanceTime` and `loadMap` and does the arithmetic in their head.
4. **Arriving somewhere in particular.** A map has a list of `starts`, used in order. A party that
   sails in should land at the harbour, one that rides in at the gate, one that teleports at the
   circle in the temple.
5. **A split party.** Two characters at the keep, two in the port city. The engine has one map,
   one party and one fight.
6. **A fight wherever the party is.** Wolves on the road, a brawl in a city street: a fight needs
   5-foot cells, and a continent map has none.
7. **Teleporting.** Teleport, Teleportation Circle and Word of Recall are `manual`: the engine has
   no idea of a destination that is not on the map in play.
8. **Prep.** The atlas, the routes and the encounter tables are the DM's own work, made once and
   used by an adventure, like the market pack of the shops spec (#292) and the homebrew pack
   (`homebrew.md`). They are private files, never in this repo.

## What the SRD says

- **Travel is often summarised.** "The GM can summarize this travel without calculating exact
  distances or travel times, or the GM might have you use the travel pace rules below" (1647-1653).
  So skipping is a rule, not a shortcut: the DM must always be able to say "you arrive".
- **Travel Pace** (1658-1710). A group moves at Fast, Normal or Slow pace:

  | Pace | Per minute | Per hour | Per day |
  |---|---|---|---|
  | Fast | 400 feet | 4 miles | 30 miles |
  | Normal | 300 feet | 3 miles | 24 miles |
  | Slow | 200 feet | 2 miles | 18 miles |

  Fast gives Disadvantage on Wisdom (Perception or Survival) and Dexterity (Stealth) checks;
  Normal gives Disadvantage on Dexterity (Stealth) checks; Slow gives Advantage on Wisdom
  (Perception or Survival) checks (1706-1710).
- **Mounts.** "If riding horses or other mounts, the group can move twice that distance for 1
  hour, after which the mounts need a Short or Long Rest before they can move at that increased
  pace again" (1662-1665).
- **Land vehicles** (wagons, carriages) choose a pace as normal. **Waterborne vessels** go at the
  vessel's speed with no pace, and "ships might be able to travel for up to 24 hours per day",
  depending on vessel and crew (1712-1717, 34615-34620).
- **Terrain** (Gameplay Toolbox, 34572-34790). The predominant terrain of a stage sets the maximum
  pace, and gives an encounter distance and Foraging, Navigation and Search DCs:

  | Terrain | Maximum pace | Encounter distance | Foraging DC | Navigation DC | Search DC |
  |---|---|---|---|---|---|
  | Arctic | Fast (with equipment such as skis) | 6d6 x 10 feet | 20 | 10 | 10 |
  | Coastal | Normal | 2d10 x 10 feet | 10 | 5 | 15 |
  | Desert | Normal | 6d6 x 10 feet | 20 | 10 | 10 |
  | Forest | Normal | 2d8 x 10 feet | 10 | 15 | 15 |
  | Grassland | Fast | 6d6 x 10 feet | 15 | 5 | 15 |
  | Hill | Normal | 2d10 x 10 feet | 15 | 10 | 15 |
  | Mountain | Slow | 4d10 x 10 feet | 20 | 15 | 20 |
  | Swamp | Slow | 2d8 x 10 feet | 10 | 15 | 20 |
  | Underground (the SRD's row for travel below the surface) | Normal | 2d6 x 10 feet | 20 | 10 | 20 |
  | Urban | Normal | 2d6 x 10 feet | 20 | 15 | 15 |
  | Waterborne | by the vessel | 6d6 x 10 feet | 15 | 10 | 15 |

  **Good roads** raise the maximum pace one step (Slow to Normal, Normal to Fast) (34580-34584).
  **Slower travellers**: the group must go at Slow pace if any member's Speed is reduced to half or
  less (34586-34589). **Extended travel**: past 8 hours a day, at the end of each extra hour each
  character makes a Constitution save, DC 10 plus 1 for each hour past 8, or gains 1 Exhaustion
  level (34591-34597). **Special movement** (flying, a fast magical Speed): miles per hour = Speed
  / 10; miles per day at Normal = miles per hour x hours travelled (typically 8); Fast = that x 1 1/3,
  Slow = that x 2/3, both rounded down; flying or ignoring Difficult Terrain allows Fast pace in any
  terrain (34599-34613). The SRD defines no rule for getting lost or for foraging beyond the DCs in
  the table, and no random encounter tables: those are the DM's.
- **Vessels** (22749-22940): Airship 8 mph, Galley 4 mph, Keelboat 1 mph, Longship 3 mph, Rowboat
  1 1/2 mph, Sailing Ship 2 mph, Warship 2 1/2 mph, each with crew, passengers, AC, HP and damage
  threshold. Against a strong wind a ship moves at half speed; in a dead calm it cannot sail and
  must be rowed; going downstream adds the current, "typically 3 miles per hour"; a ship larger
  than a Keelboat or Rowboat needs a crew of skilled hirelings.
- **Food and water.** A Small or Medium creature needs 1 pound of food and 1 gallon of water a day
  (Malnutrition 33855-33870, Dehydration 33291-33300, tables by size). Less than half the water: 1
  Exhaustion level at the day's end. Less than half the food: DC 10 Constitution save or 1 Exhaustion
  level at the day's end; no food for 5 days: 1 level at the end of the fifth day and each day after.
  Rations are "travel-ready food" (22517-22521).
- **Teleport** (31433-31520). Range 10 feet; the caster and up to eight willing creatures it can see
  in range, or one Large or smaller object; the destination must be known and on the same plane.
  "The GM rolls 1d100" on the Teleportation Outcome table:

  | Familiarity | Mishap | Similar Area | Off Target | On Target |
  |---|---|---|---|---|
  | Permanent circle | | | | 01-00 |
  | Linked object | | | | 01-00 |
  | Very familiar | 01-05 | 06-13 | 14-24 | 25-00 |
  | Seen casually | 01-33 | 34-43 | 44-53 | 54-00 |
  | Viewed once or described | 01-43 | 44-53 | 54-73 | 74-00 |
  | False destination | 01-50 | 51-00 | | |

  Permanent circle: one whose sigil sequence the caster knows. Linked object: an object taken from
  the destination within the last six months. Very familiar: visited often, studied carefully, or
  in sight when cast. Seen casually: seen more than once. Viewed once or described: seen once, or
  known from a description or a map. False destination: a place that does not exist. **Mishap**:
  each teleporting creature takes 3d10 Force damage and the GM rerolls (mishaps can repeat).
  **Similar Area**: the nearest place visually or thematically like the target. **Off Target**:
  2d12 miles away, direction by 1d8 (1 east, 2 southeast, 3 south, 4 southwest, 5 west, 6
  northwest, 7 north, 8 northeast). **On Target**: where intended.
- **Teleportation Circle** (31564-31595). Casting time 1 minute, range 10 feet, 50+ GP of inks
  consumed, duration 1 round. A 5-foot-radius circle linked to a permanent circle whose sigil
  sequence the caster knows; the portal is open until the end of the caster's next turn; any
  creature that enters it appears within 5 feet of the destination circle, or in the nearest
  unoccupied space. On gaining the spell a caster learns two sigil sequences "determined by the
  GM"; studying a sequence for 1 minute commits it to memory. Casting it in one place every day for
  365 days makes a permanent circle.
- **Dimension Door** (26006-26026). 500 feet; the caster and one willing creature within 5 feet,
  which arrives within 5 feet of the caster's destination; arriving in an occupied or filled space
  deals 4d6 Force damage to each and the teleport fails.
- **Word of Recall** (32397-32410). The caster and up to five willing creatures within 5 feet
  teleport to a sanctuary designated earlier by casting the spell there; they appear in the
  nearest unoccupied space to the designated spot; without a sanctuary the spell has no effect.

## Goals

1. An **atlas**: maps nested in maps, from a continent down to a room. Coarse maps are for
   getting around: jump points and routes, never cells. The table drops into a place by choosing
   it, and climbs back out.
2. The atlas **shows where everyone is**: each group of the party as a marker with its names.
3. Leaving a place **keeps it as it was**, creatures and all, and returning finds it so.
4. **Getting there takes the time the SRD says**, or none if the DM skips, and time passing does
   everything it already does when `advanceTime` runs (dawn, lasting effects), plus what travel
   adds (extended travel, mounts, food reminders).
5. **An arrival picks an entry** of the destination's map: the gate, the harbour, the circle.
6. **A fight can start at any level**, always on a battle map bound to the spot.
7. **The party can split** across places; the first build follows one group at a time, with the
   others **watching it live**, and does not close the door on running groups at once later.
8. **Teleport, Teleportation Circle and Word of Recall** play by the engine, with the familiarity
   table rolled by the engine for the DM.
9. **The atlas is prep**: a private world pack, imported, never in the repo, and the DM can place
   pins and draw routes on it in the game itself (Decision 13).
10. **Outdoor light follows the world clock**: a map can say a level or a place is outdoors, and
    its light is the hour's (Decision 14).
11. **Nothing changes for a table that does not use it**: a single map with no world plays exactly
    as today, and `loadMap` without the new fields does exactly what it does now. Hex and square
    battle maps mix freely in one atlas. One `apply()`, pure and replayable, views by allow list.

Not in this spec: generating a map (M14; this spec names where it plugs in), weather (day and night
light by the clock is in, Decision 14), a ship's
crew as creatures, chases, downtime, shops (the shops spec, #292), moving between planes (Plane
Shift stays `manual`).

## The decisions

### Decision 1: the atlas is a tree of nodes, each a navigation map, a battle map or a scene

Every place in the world is a **node**. A node has a **scale** and is one of three kinds:

| Kind | Scale | What it is | How you move on it |
|---|---|---|---|
| **Navigation** | `world`, `region`, `city`, `district`, `site` | an uploaded **picture with pins** and an optional scale (miles or feet per 100 pixels): a continent map, a region, a city plan, a district, the outside of a building | between pins (**jump points**) and along **routes**, by time; never by cells |
| **Battle** (`tactical`) | always 5 ft cells | an existing **map document** (`maps-and-objects.md` Decision 1), hex or square | by cells, by every existing rule; fights happen only here |
| **Scene** | any | a picture and a title, no map: a meeting on the road, a dream, a council the DM will not draw | none; talk, checks, handouts (`scenes.js`) |

A **vessel** (Decision 8) is a battle node that moves.

- **Nesting.** Each node but the root has a `parent`, and each **pin** on a navigation node points
  down to a child node, optionally to one of its **entries** (Decision 3): the continent map's pin
  "The port city" leads to the city plan; the city plan's pin "The harbour tavern" leads to the
  tavern's battle map at its door; the pin "The old quarter" leads to a district plan, whose pins
  lead to its buildings. **The same drop-in rule repeats at every level**, to a depth of 8
  **(design choice)**. A node can also be reached from several parents (the harbour is on the city
  plan and on the region map), so the atlas is a tree for "up" (each node has one `parent`) and a
  graph for routes.
- **Up and down.** `enter { pin, who? }` drops a group from a navigation node into the pin's child,
  at the pin's entry (or the child's default entry), in no time unless a route joins them. `leave
  { who? }` climbs from a node to its parent, at the pin that leads back to it. Down and up are the
  whole of "drop into a location without moving 10,000 squares": choosing a place and an entry.
- **Jump points.** On a navigation node a group stands **at a pin** (`e.pin`), not on a cell. `jump
  { pin, who? }` moves it to another pin of the same node. The time it takes is the route's that
  joins the two pins if the pack has one; else, if the node has a scale, the straight distance
  between the pins on the picture at the Normal travel pace (300 feet a minute, 3 miles an hour,
  1658-1705); else none. The DM can give `minutes` to any jump.
- **Routes** join any two nodes at any level, or two pins of one node: the road from the keep to
  the port city on the continent map, the ferry across the city's river, a secret passage between
  two buildings of a district. A long route is a **journey** (Decision 6); a short one is a jump.
  Teleport is not a route: it is a spell that picks a node and an entry (Decision 9).
- **What is reused.** Battle nodes are map documents, unchanged. A navigation node's picture is an
  **asset** (M9), and its table talk is a **scene** (the scene screen, transcript and checks on
  request), so a navigation node is a scene with pins and a scale. Entries are named **starts**
  (Decision 3). Arriving is **`loadMap`**, extended.
- **What is new.** Pins and scale on a navigation node; `parent`; routes; the world pack that holds
  them (Decision 2); `e.pin`; parking (Decision 5); the actions `enter`, `leave`, `jump`, `goTo` and
  the journey actions.
- **Why a navigation map is not a map document with big cells.** Every rule in the engine assumes
  5-foot cells (`lintMap` insists on `cellFeet: 5`): reach, areas, footprints, sight. A continent
  map with 1-mile cells would make each of them wrong, and moving cell by cell is what the owner
  asked to avoid. A picture with pins says exactly what a navigation map means: where things are,
  and what leads where.
- **What the engine holds while the table is on a navigation or scene node.** The engine always
  has an `s.map`, and dozens of rules read it. On a navigation or scene node it holds a **holding
  map**: a small one-level clearing made by `holdingMap()` (`map.js`), marked `holding: true`, big
  enough for the group. The creatures stand on it so that every rule keeps its invariants; the
  screens never draw it (they draw the node's picture), players are not sent it, and a fight
  cannot start on it (Decision 7).

### Decision 2: the world pack is prep, and the state keeps its index

The **world pack** is a JSON document the DM makes once, then imports into any number of tables:

```js
{
  format: 'hextable-world', v: 1,
  world: { id: 'river-country', name: 'The river country', version: 1, root: 'continent' },
  nodes: [
    { id: 'continent', kind: 'nav', scale: 'world', name: 'The continent', image: 'a1', size: [4000, 3000],
      miles: 25,                                              // 25 miles per 100 pixels
      pins: [ { id: 'p-keep', at: [1210, 840], name: 'The keep', to: 'keep', entry: 'gate' },
              { id: 'p-port', at: [2930, 1710], name: 'The port city', to: 'port' } ] },
    { id: 'keep', kind: 'map', scale: 'tactical', parent: 'continent', map: 'keep-map', terrain: 'hill' },
    { id: 'port', kind: 'nav', scale: 'city', parent: 'continent', name: 'The port city', image: 'a2',
      size: [2400, 1800], feet: 120, terrain: 'urban', battle: ['street-map'],
      pins: [ { id: 'p-harbour', at: [600, 1500], name: 'The harbour', to: 'harbour' },
              { id: 'p-tavern',  at: [1100, 900], name: 'A tavern', to: 'tavern', entry: 'door' },
              { id: 'p-temple',  at: [1500, 400], name: 'The temple', to: 'temple', entry: 'circle' } ] },
    { id: 'tavern', kind: 'map', scale: 'tactical', parent: 'port', map: 'tavern-map' },
    { id: 'hermit', kind: 'scene', parent: 'continent', name: "A hermit's hut", image: 'a7' },
    { id: 'barge', kind: 'vessel', parent: 'continent', map: 'barge-map', vessel: 'keelboat' },
  ],
  routes: [
    { id: 'road', from: 'keep', to: { node: 'port', pin: 'p-gate' }, back: { node: 'keep', entry: 'gate' },
      mode: 'foot', miles: 48, terrain: 'grassland', road: true,
      encounters: { table: 'road-table', every: 240, roll: 'engine' }, wayside: ['forest-road'] },
    { id: 'river', from: 'keep', to: { node: 'harbour', entry: 'quay' }, mode: 'boat', aboard: 'barge',
      miles: 30, current: 3, hoursPerDay: 24 },
    { id: 'ferry', node: 'port', from: 'p-harbour', to: 'p-temple', mode: 'boat', minutes: 20 },
  ],
  tables: [
    { id: 'road-table', name: 'On the road', die: '1d20', rows: [
      { range: [1, 14] },                                        // nothing
      { range: [15, 18], text: 'Wolves on the road.', foes: [{ monster: 'wolf', count: '1d4+1' }] },
      { range: [19, 20], text: 'A merchant with a broken axle.', scene: true },
    ] },
  ],
  maps: { 'keep-map': { format: 2, ... }, 'tavern-map': { ... }, 'street-map': { ... } },
  assets: { a1: { kind: 'image', data: '<base64>' }, ... },
}
```

- **Ids** are the DM's, lower-case kebab, unique per kind. They are never sent to players
  (Decision 12), so a DM may call a node `cult-hideout` without giving anything away.
- **`maps`** are full map documents, linted by `lintMap` on import. **`assets`** are embedded like
  a table export's (#83) and uploaded into the table's asset store on import; the pack's
  references are rewritten to the store's ids. The navigation pictures are the DM's own uploads:
  the repo ships none.
- **`battle`** on a navigation node or a pin lists the battle maps bound to it for a fight there
  (Decision 7). **`terrain`** is a key of the Travel Terrain table. **`mode`** is `foot`, `mount`,
  `wagon`, `boat`, `fly` or `custom` (a `custom` route gives `mph`, `hours` or `minutes` and is
  played like a vessel: no pace). A route may give `hours` or `minutes` instead of `miles`; given
  neither, the distance between its pins times the node's scale is the miles. **`back`** makes a
  route two-way, with its own arrival.
- **`encounters.roll`** is who may roll the table: `engine` (seeded, seen by the DM alone),
  `open` (seeded, the roll and row seen by the players too), `dm` (the engine reminds the DM at
  each interval; the DM rolls as they like) or absent (no checks).
- **Monsters** in tables are pack ids: SRD ids or the table's homebrew (`hb-`) ids. The linter
  refuses any other.
- **Limits** **(design choice)**, in one constant `WORLD_LIMITS`: 4 MB as JSON, 300 nodes, 60
  battle maps, 100 pins a node, 500 routes, 50 tables of up to 100 rows, depth 8, names 60
  letters, texts 1,500 letters. A budget runs before the linter, as for homebrew (`homebrew.md`
  Decision 2), iterative and with the same refusal of prototype-looking keys and control
  characters.

**Where it lives.** In the table's record on the server, beside `state`, not in it, as homebrew
packs are (`homebrew.md` Decision 3): `table.world = { id, version, hash, data }`. Solo play keeps
it in IndexedDB with the device's assets. The **state keeps an index**, without maps or pictures:
`s.world = { id, version, hash, root, nodes, routes, tables }`, each battle node with the `entries`
list of its map (Decision 3) so the engine can check an arrival without the map. The index is a
few KB for a large world, so it can be in every undo patch and save. Only the DM may load or
replace a world (`world { pack }`, a lobby-level message the server handles, like a homebrew
pack); the engine action that records the index is `worldIndex`, sent by the server, never by a
client.

**How a battle map reaches the engine.** The engine is pure and cannot read the table record. An
action that enters a battle node for the first time carries its map in `a.map`, as `loadMap` does
today. The **transport fills it**: the server (and the solo transport) looks at every action that
names a node not yet in play (`enter`, `loadMap { node }`, `journey`, a Teleport `cast`), and puts
the pack's map in the action before `apply()`. A `map` a client put in such an action is dropped
first. The action, map included, is what the history records, so a replay needs nothing but the
history. The size limit on actions (`MAX_MAP_ACTION_BYTES`, 1 MB) is checked on what the client
sent, before the fill.

**Reasons.** One map document per battle node keeps every existing rule exactly as it is: the atlas
never has to know what a hex is. Keeping maps and pictures outside the state keeps the state, the
undo history and every player's first view small. Filling by the transport keeps `apply()` pure
and replayable, the trick `loadMap` already uses.

**Cost.** A world is a third kind of import beside homebrew and the market pack. They share the
budget code and the server's pack message; the DM sees them in one Packs screen.

### Decision 3: entries are named starts, and an arrival picks one

A battle map gains **entries**, and a start may belong to one:

```js
entries: [
  { id: 'gate',    name: 'The town gate', kind: 'gate' },
  { id: 'harbour', name: 'The harbour',   kind: 'dock' },
  { id: 'roof',    name: 'The tavern roof', kind: 'other' },
  { id: 'circle',  name: 'The temple circle', kind: 'circle', object: 'o14' },
  { id: 'far',     name: 'The far side', kind: 'far' },
],
starts: [
  { level: 'ground', q: 4, r: 0, entry: 'gate' }, { level: 'ground', q: 5, r: 0, entry: 'gate' }, ...
  { level: 'roof', q: 2, r: 3, z: 25, entry: 'roof' },
  { level: 'ground', q: 0, r: 0 },                     // no entry: the map's default
]
```

- `kind` is `gate`, `dock`, `circle`, `landing` (where a flyer comes down), `near`, `far` (the two
  ends of a battle map used for a fight, Decision 7) or `other`; it labels the screens and lets a
  route, a spell or a fight ask for "a dock" or "the far side" when it names no entry.
- An entry of kind `circle` names its **permanent circle** object (Decision 9).
- **Arrival.** `loadMap` gains `entry`. The party is set down on that entry's starts in order
  (a start nobody can stand on is passed over, as #154 does for all starts), then, for anyone
  left, by the spiral out from the entry's first start, as today. No `entry`: the starts with no
  entry, then the spiral: today's behaviour exactly for a map with no entries. An entry with no
  start a creature can stand on is refused ("Nobody can stand at The town gate."). Arrivals are
  set down **in marching order** (`byMarch`), so the column comes through the gate in the order
  it walked.
- **A start on an upper level** gets its `z` from its level when it has none (the rest of P18):
  `landing(map, st, level.z)` instead of `st.z ?? 0`.
- **Format.** Both fields are optional and an older build ignores them (`lintMap` reads only a
  start's `level`, `q` and `r`), so the map `format` stays 2. `lintMap` checks that entry ids are
  unique, that every `start.entry` names an entry, that every entry has a start, and that a
  `circle` entry's object exists. `mapEdit` gains an `entries` change beside `starts`.

**Reasons.** This extends `starts` and `loadMap` (P18) instead of adding a concept: an entry is a
name on a group of starts. A map made today keeps working.

### Decision 4: where the party is, and the markers

- **Where.** Every creature is in exactly one node: the node in play (`s.place`) or a parked one
  (Decision 5). On a battle node it has a cell (`pos`), as now. On a navigation node it stands at a
  pin (`e.pin`), and on the holding map. On a scene node it is simply there.
- **A group** is the party creatures in one node at one pin (or on one battle map). Groups are
  worked out, not stored: nothing has to be kept in step when someone moves.
- **The markers.** Any navigation node draws a marker for each group that is in it or below it:
  a group in the tavern inside the port city is drawn on the continent map at the port city's pin,
  and on the city plan at the tavern's pin. A marker shows who is in it (portraits or initials,
  then names on a tap). Two members at the keep and two in the port city are two markers.
- **Placing a party** when it joins a campaign: `place { who, node, pin? | entry? }` (the DM's
  existing `place`, given a node) puts creatures at a pin or an entry of any node. A character
  added later (`addCharacter`) is added where the DM says, by the same fields.
- **Clicking a marker.** The **DM** may click any: it sends `goTo { node }` and the table's focus
  moves there (Decision 5). A **player** may click any marker: it shows who is in it and the name of
  where it is (for a place known to them), nothing more. A player's screen already shows the place
  in play, live, whichever group they are in (Decision 5), so a marker is for knowing who is where,
  not for looking.
- **Clicking a pin.** On a navigation node in play, a pin offers Go there (`jump`), Go in
  (`enter`) if it leads down, and, on a child, Go out (`leave`). Who may send them is the table rule
  `atlasMoves`: `dm` or `players` (the default: players may move their own group's characters on
  a navigation node when it is in play and there is no fight; the DM always may) **(confirmed by
  the owner, question 9)**. Journeys between nodes (Decision 6) are always started by the DM.

### Decision 5: a split party: one place in play at a time first, concurrency later

The engine holds one map, one set of creatures and one fight (`s.map`, `s.entities`,
`s.encounter`), and every rule reads them. Two ways to let a party be in two places:

#### V1: one place in play, the others parked

```js
s.place:  null | 'keep'                 // the node in play: the table's focus; null for a table with no world
s.parked: { [nodeId]: {                  // every other node that holds anything of play
  map,                                    // its map document (or its holding map), with doors, regions, `seen` and edits as left
  entities: { [id]: entity },             // everyone there, the party's included
  effects: [ ... ],                       // lasting effects that stay with it
  scene: null | { ... },                  // its scene, prepared or set aside
  encounter: null, pending: null,         // always null in V1; there so a parked place has the shape a V2 place needs
  since: clock,                           // when it was parked (what the dawns it missed are counted from)
  kept: clock | null,                     // when the DM last said it is as it should be (below)
  stale: clock | null,                    // set when it went stale and the DM has not yet chosen
} }
```

- **The focus.** Only the node in play is live: its creatures act, its fight runs. Every other
  node that holds anything is **parked**: frozen exactly as it was. `goTo { node }` (DM) parks the
  node in play and unparks the other. It is refused during a fight and during a journey. The
  **clock is shared**: cutting does not move it.
- **Leaving parks, entering unparks.** With a world, leaving a node parks it with whoever stays;
  entering a parked node unparks it, and entering a node for the first time builds it from the
  pack. **Plain `loadMap` with no `node`** does what it does today (the old map is thrown away),
  world or not.
- **Stale places** (the owner, 15 November: "it's only a valid state for a 10 day per the world
  clock, otherwise life moves on"). A parked battle place **goes stale** when 10 days of the world
  clock (14,400 minutes, `TRAVEL_LIMITS.staleDays`) have passed since it was parked or since the
  DM last kept it, whichever is later. A navigation node and a scene hold nothing that goes stale.
  It is checked wherever the clock moves (`advanceTime`, a rest, a journey's stretch, a jump with
  minutes), by one pure function that marks every parked battle place that has crossed the line
  and sends the DM, and only the DM, one event, `placeStale { node, days }`, shown in the Travel
  section ("The keep has been left for 10 days") and as a chip on the place. **Nothing resets by
  itself.** The owner chose that the place is marked stale, the DM is told, and the DM decides:
  - **Keep it as left**: `keepPlace { node }`. The mark clears and the ten days count again from
    now (`kept`). The place is exactly as it was.
  - **Reset it to how it was prepared**: `resetPlace { node }`. The place is rebuilt from the world
    pack as a first visit builds it (the map, the creatures that are not the party's, the zones and
    effects laid on it, doors and what was seen), and the party creatures in it, if any, are set down
    at the entry they came by, or the node's default **(design choice, lead's proposal)**. The DM
    is told in one sentence what was dropped. Refused for a node the pack lacks (`gone`).
  - **Edit it by hand**: go there (`goTo`) and use the DM's ordinary map and creature edits; going
    there with `stale: 'edit'` keeps the place as left and clears the mark.
  - **Going to a stale place asks first.** `goTo`, `enter`, `loadMap { node }` and a journey's
    arrival into a stale place are refused with the question ("The keep has been left for 12 days.
    Keep it as it was, put it back as prepared, or edit it first.") until the action carries
    `stale: 'keep' | 'reset' | 'edit'`. A creature that arrives by a portal or a spell the DM was
    not at the table for (`travel` step, Decision 9) goes in with the place **kept as left**, the
    mark cleared and the DM told, because the engine may not choose to reset for them.
  - A stale place still counts toward the 16 (below); `forgetPlace` still drops one.
  - **Noted, not decided.** The owner also thought aloud: "Can the state be archived". As an idea
    for the design: a parked place put away, not counted in the 16, and brought back later. It
    is not in this spec, and it is not blocked by it: W10 (a parked place kept as its
    differences from the pack's) is the nearest piece. The owner has not decided it.
- **What goes and what stays.** Movers are named (`who`, default the whole group); everyone else
  stays. A creature bonded to a mover (`companions.md` Decision 1) goes with its master, a mount
  with its rider, a pocketed familiar with its master's pocket. An effect stays with its node if it
  is a zone or changed ground laid on the node's cells (E8), or if its source and all its targets
  stay. An effect whose source and targets end up in different nodes **ends**, with an `effectEnd`
  "the party moved on", as `loadMap` does today; a zone that follows a mover (Spirit Guardians)
  goes with it **(confirmed by the owner, question 4)**.
- **Catching up on unparking.** Nothing is simulated for the time a node was parked (no monster
  walks). Then, before anything else: `tick` ends its lasting effects whose time is up, and each
  creature there gets the **dawns** it missed, `dawnsBetween(since, s.clock)`, through the same
  code as `rest` and `advanceTime` (`rests.js` `dawn`, made to take a list of creatures).
- **Away.** A party creature in a parked node is **away**. It is not in `s.entities`, so nothing in
  play can touch it, and rests, levelling and gear changes do not reach it until the focus comes
  to it (confirmed by the owner, question 3).
- **What players see** (the owner, 15 November: waiting players **watch the other group's scene live**
  rather than a frozen view of their own place). Today every player is sent one view, built once
  (`sight.md` S7: "the party sees as one"). In V1 every player is sent **the live player view of
  the place in play**, the one `sight.md` S7 builds for the group that is there: the map as that
  group has seen it (what it sees now and what it remembers), the creatures it can see, the
  events it was told, and the table's out-of-character talk. A player whose characters are in the
  node in play gets it as a member of the group. A player whose characters are parked gets the same
  view marked `watching`, with their own group's marker on the atlas and their characters as
  read-only away sheets; a player with characters in two groups gets the view as a member. The
  view of a parked place is not built and not kept: a parked place is frozen, so there is no
  "as shown when it was parked" copy to store.
  - **Never DM-only content.** What a watching player is sent is exactly what a player of the
    group in play is sent, by the allow list, and no more: no hidden creature, unrevealed room or
    secret door, no DC, secret roll or `unseen` entry, no DM note or whisper, no encounter table or
    wayside, nothing the group cannot see. Things sent to one player only (a handout shown to a
    named player, a private note, one character's own sheet-only information) go to the players
    they are shown to, as today, and a watcher is not added to them. **This replaces the old
    hidden-information point of this decision** (V1 sent a parked group nothing of the place in
    play, and one view per group was the review point): the point is now that the single view built
    for the group in play reaches watchers unchanged, and the test is that nothing outside it does.
  - **In-character speech.** A line said in character in the place in play (`say`, which carries
    its node) is sent to **every** player, so the watchers hear the group they watch. A line said in
    character by a parked group's player reaches only the players of that node and the DM: their
    characters are not where the table is. Out-of-character lines reach everyone, as before.
  - **What their characters know** (a point for review, not decided by the engine). The engine
    does not model what a character knows: a watching player has seen and heard a scene their
    characters were not in, and nothing stops them acting on it. It is the same thing as at any
    table where one group's scene is played in front of the others, and the rule is the table's:
    the player knows, the character does not. The screen says so in the band ("Your characters are
    not here. What you watch is not what they know."), the DM's party bar shows who is watching,
    and the engine records nothing. A table rule, `watching: 'live' | 'off'` (default `live`, the
    owner's wish), lets a DM who finds it spoils a scene turn the watching off; players then see
    the band and out-of-character talk only **(design choice, lead's proposal; the owner chose live
    and was not asked for the switch)**.
  - This is a change to `view.js` and to the server's one-view-for-all, and it is the
    hidden-information review point of the first build, though smaller than the frozen views it
    replaces: one view to build and diff, not one per group.
- **Initiative.** One fight at a time, in the node in play. A fight elsewhere waits until the focus
  comes to it.
- **Undo** is the one table history, as now: undoing a `goTo` cuts back.
- **Size.** A parked node is its whole map (35 to 70 KB for the stock maps, P17) and its
  creatures; a parked navigation node is its small holding map. `TRAVEL_LIMITS.parked` is 16 battle
  nodes **(design choice)**, about 1.1 MB of state at the largest stock size, inside the undo budget
  (`UNDO_BYTES`, 8 MB). When it is reached, entering a new battle node is refused ("Sixteen places
  hold changes. Let one of them go back to how the world pack has it.") until the DM sends
  `forgetPlace { node }`, which drops a parked record (refused if party creatures are in it).
  Nothing is lost without the DM saying so. Storing only the differences of an unedited parked map
  from the pack's is a later stage (W10).

#### V2: places run at once

Every node in play is live: `s.places[nodeId] = { map, entities, encounter, effects, scene,
pending }`, and `apply()` finds the actor's node (a DM action names it) and runs the handler with a
**place lens**: `s.map`, `s.entities`, `s.encounter`, `s.effects`, `s.scene` set to that node's for
the length of one synchronous call and put back in a `finally`, as `homebrew.md` Decision 3 does for
content. The handlers would not change. What would:

- **Initiative and the clock.** Two fights each add 6 seconds a round to one shared clock, which is
  wrong for both. Each node needs its own clock (an offset from the world's), dawns per node, and a
  rule for when two groups meet with different times.
- **Undo.** One history means undoing the port's last action also undoes the keep's later ones.
  Undo per node needs independent histories, and the **dice** are one seeded stream: rewinding one
  node's rolls changes the next roll in the other. Per-node seed streams and histories are a change
  to `rng.js`, `history.js` and the table server.
- **Waiting.** A reaction prompt pauses the whole table today (`pending`); it would pause one node.
  The monster AI and the timeline's pace run per node.
- **Hidden information.** As V1 (the player view of a group, never DM-only content), but each group's
  view is live and rebuilt on every change of its node, and a player is sent their own group's view
  and may be shown another's too.
- **The screens.** The DM needs to watch two fights at once: two panes or a switch, and every
  per-fight control (tracker, conclusion, rewards) per node.
- **Size.** As V1: the same records, all live.

**Recommendation: V1 for the first build.** It needs no change to how any rule, the dice or undo
work, and its parked records have V2's shape, so V2 later is "more than one node unparked" plus the
lens, per-node clocks, seeds and histories: a spec amendment and a large engine stage (W12), not a
rewrite. **What V1 forecloses**, until V2: two fights at the same time; a parked group doing
anything (moving, checks, rests) while the focus is elsewhere; a fight that spans two places. What
it does not foreclose: a split party, cutting between groups as often as the DM likes, every
group's place kept as it was, and, since 15 November, players watching the group in play live.

### Decision 6: a journey is a stretch of time on a route, played as a scene

```js
s.journey: null | {
  route: 'road', dir: 'to' | 'back', travellers: [ids], pace: 'fast' | 'normal' | 'slow',
  total: minutes, done: minutes,          // how long the route takes at this pace; how much is behind them
  today: minutes,                          // travelled since the travellers' last Long Rest (extended travel)
  next: minutes,                           // `done` at which the next encounter check falls
  gallop: false,                           // the mounts' hour at twice the distance is spent
  stopped: null | 'fight' | 'dm' | 'between',
  wayside: null | nodeId,                  // the battle node of a fight on the way (Decision 7)
}
```

- **Starting.** `journey { route, dir?, who?, pace?, depart? }` (DM). `who` defaults to every party
  creature in the group. The route must start at the node in play. The engine parks the node
  with whoever stays, and the table is **on the road**: the node in play becomes the route's vessel
  if it has one (Decision 8), otherwise a **road scene**, a scene node made for the journey: its
  scene opens titled with the route ("On the road to the port city") and the world map as its
  picture. `say`, handouts, notes, checks on request all work there as in any scene. On the
  atlas, the group's marker is drawn along the route between its two pins, at `done / total` of
  the way. A short route inside one navigation node (the ferry, 20 minutes) is not a journey: it
  is a `jump` that takes the route's time.
- **Pace.** The DM chooses; the engine refuses a pace above the route's maximum: the terrain's
  maximum pace, one step higher for a `road`, Fast in any terrain if every traveller flies, and
  **Slow if any traveller's Speed is half its normal or less** (the record's `speed` against its
  sheet's). Vessels and `custom` routes have no pace.
- **How long.** `total` from the route: `hours` if given; else for foot, mount and wagon `miles /
  (4, 3 or 2 mph)`; for a vessel `miles / (vessel mph + current)`, half the vessel's speed under
  `wind: 'against'`; for `fly` and other special movement, the slowest traveller's Speed / 10 mph,
  Fast or Slow by the SRD's 1 1/3 and 2/3 of a day's miles, rounded down (34599-34613). A route that
  gives neither `miles` nor `hours` asks the DM for the hours when started.
- **Stretches.** `journeyStep { hours? }` (DM) moves the journey on: by `hours`, or to the next
  thing that stops it, whichever is first: the end of the travel day (8 hours of travel since the
  last Long Rest, or the vessel's `hoursPerDay`), an encounter check that finds something, or the
  arrival. Each stretch runs time exactly as `advanceTime` does: the clock moves, `dawn` runs for
  every creature on the journey, `tick` ends what has run out. The DM can step an hour at a time to
  play the road, or a day at a time to skip it.
- **The travel day.** At 8 hours the journey stops and offers the DM: camp (the existing `rest`,
  allowed on the road; a Long Rest resets `today`), or **push on**: each further hour, at its end,
  every traveller makes the Constitution save, DC 10 plus the hours past 8, or gains 1 Exhaustion
  level (34591-34597), rolled by the engine with each traveller's real save. A vessel with
  `hoursPerDay` above 8 carries its passengers without these saves **(design choice: the SRD puts
  the 8-hour limit on "characters" pushing themselves; passengers on a crewed ship are not)**.
- **Mounts.** On a `mount` route with every traveller riding (`companions.md` Decision 8), the DM
  may `journeyStep { gallop: true }` once: one hour at twice the distance, after which `gallop` is
  spent until the mounts have had a Short or Long Rest (1662-1665). Before C6 is built, "riding" is
  the route's `mode` alone.
- **Pace on checks.** While a journey is under way, each traveller has a lasting effect, "Travelling
  at a Fast pace", built from the existing modifier vocabulary (`scope.skill`): Disadvantage on
  Perception, Survival and Stealth at Fast, on Stealth at Normal, Advantage on Perception and
  Survival at Slow (1706-1710). It ends with the journey. No new vocabulary.
- **Food and water.** At the end of each travel day the DM is told, with a `manual` event, who
  needs what by size (1 pound of food and 1 gallon of water for a Small or Medium creature, by the
  SRD's tables) and what follows from going short. The engine does not track rations: sheets
  have no quantities for everyday gear the engine counts. Spending rations is a later stage if the
  shops spec gives gear quantities.
- **Navigation, foraging, searching.** When the route has a terrain, the DM's travel controls
  offer a check with the terrain's DC (the existing `check` with a private DC). What a failure
  means is the DM's; the SRD gives no rule.
- **Arrival.** When `done` reaches `total`, the travellers are set down at the route's arrival
  (`to.entry`, or the place's default), as `loadMap { node, entry }` does, the road scene is
  closed, and the journey ends. Arriving at a place for the first time fills its map
  (Decision 2).

**Reasons.** A journey is time, not distance on a grid: no creature walks a hex on the way, which is
the whole point ("without moving 10,000 squares"). Running each stretch through the code of
`advanceTime` means dawn recharges (#287), lasting effects and Concentration timers behave on the
road exactly as at camp. Playing the road as a scene reuses the transcript, checks on request and
the chronicle, and is where an AI DM narrates later.

### Decision 7: a fight at any level is fought on a battle map bound to the spot

The owner's question: the party is moving on the continent map or the city plan by jump points,
and a fight breaks out. How does the table get to combat-level play there?

- **The rule.** A fight happens only on a battle node: 5-foot cells, hex or square, every existing
  rule. `startEncounter`, the `autoEngage` start and an attack or hostile cast are refused while
  the node in play is a navigation or scene node (its holding map is no battlefield): "This is not a
  battle map. Choose one to fight on." So a fight is always one step: **bind a battle map to the
  spot, drop into it, fight**.
- **Which battle map**, in this order, offered to the DM by the "Fight here" chooser (and by a
  journey's encounter, below):
  1. **Bound to the spot.** The pin the group stands at, or the navigation node itself, lists
     `battle` maps: the city plan's "A tavern" pin leads to the tavern; the node "The port city"
     binds a street map and a market square; the keep's pin binds the courtyard. A pin whose child
     is a battle node is itself bound to it.
  2. **A stock map by terrain.** When nothing is bound, the chooser lists the stock maps
     (`content/maps/`) whose new `terrain` tags match the node's or the route's terrain: road,
     forest, hill, shore, city street, underground. Each stock map gains a `near` and a `far`
     entry. The group is set down at the entry they came by if the map has one, else at `near`;
     the foes at `far`, or, on a journey, at the encounter distance below.
  3. **Drawn now.** The DM opens the editor on a blank battle map of either grid (`maps-and-objects.md`
     M8), paints the spot, and fights on it. When M14 is built, "generate one" sits here.
- **The fight map is a child node.** Whatever was chosen becomes a battle node under the navigation
  node, at the group's pin (a **site** made in play, `nodeAdd`), and the group drops into it with
  `enter`. Only the creatures in that group go; the rest of the party stays parked where it is.
- **After the fight**, `leave` takes the group back up to the navigation node at the same pin. The
  clock has already moved by the rounds fought (6 seconds each, `ROUND`), so nothing is added. The
  site is thrown away unless the DM keeps it (`keep: true`: it stays a child node with its pin, and
  the bodies and broken doors are there next time).
- **Fights on a journey.** At each encounter check (every `encounters.every` minutes of travel, the
  first at that interval after departure) a table with `roll: 'engine'` or `open` is rolled with the
  seeded dice. A row with no `foes` and no `scene` is nothing. A row with `scene: true` stops the
  journey and puts its text in the road scene's notes for the DM. A row with `foes` stops the
  journey (`stopped: 'fight'`) and offers the DM `journeyFight` with that row, or skipping it
  (`journeyStep` carries on). With `roll: 'dm'` the engine only stops at the interval and reminds
  the DM. `journeyFight { map?, stock?, foes?, row? }` makes the wayside battle node by the same
  chooser: a map bound to the route (`wayside`), a stock map by the route's terrain, the vessel's own
  map if the journey is aboard one, or one drawn now. The foes (the row's, or the DM's list) are
  placed at the **encounter distance** rolled for the route's terrain (2d8 x 10 feet in a forest,
  and so on, from the table above), measured from the travellers' entry, at the nearest cells that
  fit along a line toward the `far` entry; if the map is too small for the distance they are put
  at `far` and the DM is told. Then the fight starts, or the DM lets the travellers see the foes
  first and talk. `journeyResume` puts the travellers back on the road and the journey goes on from
  `done`.
- **Zooming in further.** A city plan can lead to a district plan, a district to a building's
  outside, a building to its battle map: the same `enter` rule at each level. A fight at the
  district level is bound the same way, to the district's or the pin's battle maps.
- **A chase, or a fight that spills into the next place.** Not in V1: a fight is on one battle map.
  Foes that flee off it are removed or parked by the DM; if the fight goes on in the next building,
  the DM ends it (`endEncounter`), the group `enter`s the next node, and a new fight starts there.
  The SRD's chase rules are not designed here. Two fights at once need V2.
- Both grids: each battle node's own grid decides, as any map's; the encounter distance is in feet,
  converted by the map's `cellFeet`. A hex keep and a square city street can be children of one
  city plan.

### Decision 8: vessels and vehicles

- **A vessel is a battle node that moves.** A ship, a barge, a wagon train the DM wants to draw is a
  battle node of `kind: 'vessel'` with a `vessel` key from the SRD's table (or `custom` with `mph`).
  A route with `aboard: 'barge'` plays its journey on that node instead of a road scene: the
  travellers are set down at the vessel's entry (the gangplank), can walk its decks, and a fight on
  the way is fought on its map. On arrival the travellers land at the destination's entry, and the
  vessel is parked with `at: nodeId` (its marker is drawn at that node), so a route `aboard` it can
  start from there. A vessel's crew and its own Hit Points are the DM's: the engine has no ship
  damage. The speed from the SRD (22792-22935) and the route's `current` and `wind` set the
  journey's length; the crew rule ("a ship larger than a Keelboat or Rowboat needs a crew") is the
  DM's to honour.
- **A vehicle on a battle map that carries creatures** (a cart rolling through the keep's yard with
  two people in it, a rowboat crossing the moat) is P3's "attached to": an object that moves and
  takes along whoever stands on it. It is the mechanism of a rider on a mount (`companions.md`
  Decision 8, "moving together"), with an object as the carrier: an object definition gains
  `carries: true` and a deck (its cells), and moving the object moves everyone on its deck. That is
  stage W11, engine lane, after companions C6, described here only so nothing in this spec blocks
  it. Until then the DM moves the cart and its passengers with `place`.

### Decision 9: teleport spells hand the party to an arrival

Like a route, a teleport joins two nodes at any level; unlike a route it takes no time, and
"dropping into a location" is the same arrival as every other: a node and an entry. The `teleport`
step (#165) moves a creature within the map in play. It gains two optional fields,
a **spec amendment to the step vocabulary** (`content/schema.js`, `effects.js`):

- `with: { count, within, willing: true }`: passengers. Each must be within `within` feet of the
  caster (and seen by it, for Teleport) and willing: party-side or bonded to the caster; anyone
  else needs the DM's word (the cast is held and the DM is asked, as a reaction prompt holds an
  action). The cast names them in `with: [ids]`.
- `node: true`: the destination may be a node of the atlas (`cast { node, entry? }`), not only a cell.

The four spells:

- **Teleport** (`teleport: 0, with: { count: 8, within: 10 }, node: true, familiarity: true`). The
  caster names a node at any level, and optionally an entry (on a battle node), a pin (on a
  navigation node: "into the port city" lands the travellers at the city plan's temple pin, from
  where they can go in) or, for the place in play, a cell. The destination
  must be **known**: the caster has a familiarity with it, a sigil of a circle in it, or a linked
  object from it; otherwise refused ("Brenna doesn't know that place."), nothing spent. The engine
  rolls 1d100 for the DM (a DM-only roll: "The GM rolls 1d100") and applies the row:
  - **On Target**: the travellers arrive at the entry named, or at the cell for a very familiar
    place in sight, through the same arrival as `loadMap { node, entry }` (Decision 3). An entry
    of kind `circle` is a permanent circle; the place is filled from the pack if first visited.
  - **Off Target**: the engine rolls 2d12 miles and 1d8 for the direction and tells the DM (and the
    players: "You are not where you meant to be"). The engine does not know what lies there, even
    on a map with a scale **(the engine never pretends)**: the travellers are put **between places**
    (`s.journey.stopped: 'between'`, on a road scene with the distance and direction in its
    scene's notes for the DM) until the DM sends `loadMap { node, entry }` or `nodeAdd` for where
    they landed. If the node they set out for is on a navigation map with a scale, the DM is also
    shown the pins that lie about that far in that direction, to choose from.
  - **Similar Area**: as Off Target, with the DM told to pick the nearest similar place.
  - **Mishap**: each traveller takes 3d10 Force damage and the engine rolls again, repeating while
    mishaps come (at most 20 rolls, then the DM decides: a safety stop, not a rule).
  - **False destination**: a place marked `false: true` in the pack or by the DM (an illusion
    scried, a place since destroyed) uses that row whatever the caster's familiarity.
  - **Familiarity** is kept per creature in `s.world.known[entityId][nodeId]`. The engine sets
    `once` on a creature's first arrival at a place and `casual` on its second **(design choice:
    "seen more than once")**; `very` only by the DM's `familiarity` (visited "often" and "carefully
    studied" are judgements). A place in sight when cast (the place in play, a cell the caster
    sees) is very familiar. `described` is set by the DM ("viewed once or described", from a map
    or a tale). A **linked object** is an item on the caster's sheet that the DM marked with `link`,
    good for 180 days from the clock when it was taken **(design choice: "six months" as 6 x 30
    days)**.
- **Teleportation Circle**. Casting it (1 minute, outside a fight) names a circle whose sigil the
  caster knows and places a **portal** object, a generic Hextable definition (not SRD text) filling
  the 5-foot-radius circle within 10 feet, by the area rules of the grid in play. It has an `enter`
  trigger whose step is the new `travel { node, entry }` step **(spec amendment)**: a creature
  that enters is taken out of the place in play and set down within 5 feet of the destination
  circle, or the nearest unoccupied space, in that place's parked record (which is built from the
  pack if it is the first visit). The portal ends at the end of the caster's next turn (outside a
  fight, after one round, 6 seconds, on the clock; how `durations.js` times a 1-round effect outside a
  fight is checked in W8). **When the
  last party creature in the place goes through, the table goes with it** (the destination becomes
  the place in play); if the portal closes with the party split, the table stays where it is and
  the DM can `goTo` the others. **Permanent circles** are objects of the generic definition
  `teleportation-circle`; the `sigil` is a field of the map's entry of kind `circle` that names it
  (the DM's own words, 1 to 40 letters, unique across the pack), carried into the index's
  `node.entries`. Sigils known are `s.world.sigils[entityId]: [{ node, entry }]`, **built (#961)**:
  the DM's `sigil { who, node, entry, take? }` gives or takes one (the two a caster has on gaining
  the spell are given this way); a party creature's list is sent to every party player in the ids
  they were given, a monster's is the DM's; `worldIndex` carries the lists through a new pack. The
  cast, the portal object and the crossing are C4 Engine 2; studying a circle for 1 minute is not
  built (see `docs/specs/rules-expansion.md`, C4 "Build notes (as built, #961)"). The 365 days to
  make a permanent circle are the DM's.
- **Word of Recall**: `cast { designate: true }` in a place records `s.world.sanctuary[casterId] =
  { node, at }` (the slot is spent: designating is a casting); a later cast takes the caster and
  up to five willing creatures within 5 feet to the nearest unoccupied space to that spot, through
  the same arrival. With no sanctuary the spell has no effect and the slot is spent, as the SRD
  says. **Built (#2207)**, with Teleport: see "Build notes: Teleport and Word of Recall (W8, #2207)", which says where the build differs.
- **Dimension Door** stays on the map in play; its passenger moves through `with` (one creature
  within 5 feet, set down within 5 feet of the destination), which closes its `manual` step. A
  destination it describes off the edge of the map ("500 feet north") is handed to the DM.

What the engine cannot do stays `manual` with a reason: Teleport of an object, a destination on
another plane, an unwilling passenger the DM has not confirmed. Transport via Plants and Tree
Stride can later use the same `node` field; they stay as they are in this spec.

### Decision 10: the actions

| Action | Who | What it does |
|---|---|---|
| `worldIndex { index }` | server | records the index of the world the DM imported (Decision 2) |
| `loadMap { map?, node?, entry?, who?, stale? }` | DM | today's action; with `node`, parks the node in play and enters `node` at `entry`, taking `who` (default the group); `stale` as for `goTo` |
| `enter { pin, who? }`, `leave { who?, keep? }`, `jump { pin, who?, minutes? }` | DM, or players for their own characters under `atlasMoves: 'players'` | drop into a pin's child, climb to the parent, move between pins (Decisions 1 and 4); refused in a fight |
| `place { who, node, pin?, entry? }` | DM | the existing `place`, given a node: put creatures anywhere in the atlas |
| `goTo { node, stale? }` | DM | move the table's focus to another group (Decision 5); into a stale place it carries `stale: 'keep' \| 'reset' \| 'edit'` or is refused with the question |
| `forgetPlace { node }` | DM | drop a parked node's changes (Decision 5) |
| `keepPlace { node }`, `resetPlace { node }` | DM | the DM's answer to a stale place: keep it as left (the ten days count again), or rebuild it from the pack with the party set down at its entry (Decision 5) |
| `nodeAdd { node }` | DM | add a node in play: a battle map from the stock maps or the editor, a scene, a site; recorded in `s.world.nodes` with `added: true`, exported with the table, not written back to the pack. A pin on a navigation node is `atlasEdit`'s |
| `atlasEdit { op, ... }` | DM | the atlas editor's one action (Decision 13): add, move, rename and remove a pin; add and remove a route; add a navigation node from an uploaded picture; set a node's scale. Edits the index, marked `edited` |
| `showPlace { node, known }`, `showRoute { route, known }` | DM | tell the players of a node or route they have not been to (a rumour, a map they bought) |
| `journey { route, dir?, who?, pace? }` | DM | start a journey (Decision 6) |
| `journeyStep { hours?, gallop?, push? }` | DM | move it on |
| `journeyEnd { arrive: 'now' \| 'time' \| false }` | DM | arrive now with no more time passing (`now`: the SRD's summary), arrive with the rest of the time passed in one stretch and no encounter checks (`time`), or **stop on the way** (`false`): the travellers stay on the road scene, `stopped: 'dm'`, until a `journeyStep` or a `loadMap { node }` |
| `journeyFight { map?, stock?, foes?, row? }`, `journeyResume { keep? }` | DM | a fight on the way, and back on the road (Decision 7) |
| `familiarity { actor, node, level }`, `sigil { actor, circle, known }`, `link { actor, item, node }` | DM | what a character knows of a place, for Teleport (Decision 9) |

Players also send `cast` for the teleport spells. Names are checked against the existing handlers:
none is taken (`place` is extended, not added; `keepPlace`, `resetPlace` and `atlasEdit` are new).
A `staleCheck` runs inside the actions that move the clock; it is not an action.

### Decision 11: undo, saving and exporting

- **Undo** keeps reverse patches of the whole state (`history.js`), and every new field is in the
  state, so a journey, a split, a drop-in, a Teleport and a parking come back exactly, down to the
  dice. `describeStep` names the new actions ("The party set out for the port city", "Brenna
  teleported the party to the port city", "The table cut to the keep", "Ada and Brenna went into
  the tavern"). A rewind to the last rest crosses journeys like anything else. Every arrival's patch
  holds the old map (about 70 KB), so a session of many back-to-back moves drops older undo steps
  sooner by the byte cap.
- **Saving.** The table file holds the state (with its parked nodes) and, beside it, the world pack
  (`table.world`). A table of a dozen visited battle nodes of the stock maps' size is about 1 MB of
  state; the world pack is at most 4 MB, pictures included.
- **Exporting.** A table export (#83) carries the world pack with the state and the files, so
  another server can open it. Importing a table export is still not built (P12).
- **Replacing a world** with a newer version keeps parked nodes as they are (they hold their own
  maps) and the known lists by pack id; a node the new version lacks keeps its parked record and is
  marked `gone` (a false destination, for Teleport). The DM is told what changed.
- **The state version** goes from 21 to 22, with a migration adding `world: null, place: null,
  parked: {}, journey: null`. (The stale marks are fields of a parked record, so they add no
  version of their own; the table rule `watching` is a setting, absent meaning `live`.)
- **Atlas edits** (Decision 13) live in the index in the state, so undo, saving and the table
  export carry them with no other change; the pack in `table.world` is never rewritten.

### Decision 12: what players are sent

The players' view (`view.js`: in V1 one live view, that of the group in play, for every player, with
`watching` for those whose characters are elsewhere, Decision 5) gains, by allow list, nothing that
is not listed here:

| Thing | A player is sent |
|---|---|
| The world | its `name` once any node is known to them |
| Nodes | only **known** nodes: visited by a party creature, or shown with `showPlace`, and the ancestors of those. Each as `{ id, name, kind, scale, parent?, image?, size?, pins? }` with an **id given when first known** (`pl1`, `pl2`, ... in that order), never the pack's id, as scenes number theirs (`scenes.js`). A navigation node's picture asset is sent with it, so the server lets them fetch it (M9) |
| Pins | of a known navigation node: those that lead to known nodes, and those the DM shows; renumbered, without `battle` |
| Entries | of a known battle node: those a party creature arrived by, those of kind `gate`, `dock` or `circle` whose cells the party has seen, and those the DM shows; by name and kind, renumbered; never `near` or `far` |
| Routes | only those travelled or shown, between known nodes, with `mode`, `miles`, `hours` or `minutes`; never `encounters`, tables or `wayside` |
| The place in play | to every player, the live player view of the group there (Decision 5): the same map, creatures and events whichever group the player's characters are in; for a player whose characters are parked it comes marked `watching` and, under the table rule `watching: 'off'`, as the band alone. Never anything a player of that group is not sent |
| Markers | every group of the party: who is in it and the known node (and pin) it is at. Never anything else of a node they are not in |
| The journey | `{ route, mode, pace, travellers, done, total }` when the route is known, in hours. Never `next`, never the table. A stop is sent as stopped, not why |
| Encounter checks | nothing, unless the route's `roll` is `open` (then the roll and the row's `text`) |
| Teleport | its outcome as the travellers live it: where they are, the damage. The 1d100 is the DM's; Off Target's miles and direction are told in words, not numbers **(confirmed by the owner, question 6)** |
| Away party members | the full record of each (they are Open party records), drawn as read-only sheets |
| Parked nodes | a parked place is never sent as a place, to anyone: no map, no creatures, no events (its players watch the place in play instead). To everyone: the name of the node, if known, and who of the party is there |
| Stale places and the stale choice | the DM only: `placeStale`, the choice and `keepPlace` / `resetPlace` events. A player is told nothing of a place going stale |
| The atlas editor | edits are the DM's; a player sees an edited atlas only through the known-node and shown-pin rules above (a pin the DM just placed that leads nowhere known is not sent) |
| Sigils, familiarity, sanctuary | for party creatures only, to their players and the DM |

- **Player ids for nodes, pins and entries.** A player's `enter`, `jump` or `cast { node, entry }`
  names them by the ids they were sent; `apply()` translates them first, as it translates hidden
  creature ids now, and an unknown id gets the same answer as one that does not exist.
- **The map of a new battle node** is sent whole on arrival, as `loadMap` sends it now (35 to 70
  KB), and only what the region and sight rules allow of it. A holding map is never sent.
- **Acceptance tests** (in `view.test.js`): a world with a node called by a canary id and name,
  never visited or shown, leaks neither to any player message through a journey, a split, a drop-in,
  a Teleport and an undo; a route's table and its monsters reach no player; a `roll: 'engine'` check
  that finds wolves sends nothing until the fight; with the party split, the players at the port city
  are sent the keep's view exactly as the players at the keep are sent it (the same messages), and
  a canary of DM-only content at the keep (a hidden creature, an unrevealed room, a secret roll, a
  DM note, a handout shown to one named player, a stale notice) reaches none of them; they are sent
  nothing of the port city's own parked map or creatures, and the in-character lines said at the
  port reach only the players of the port; with `watching: 'off'` they are sent the band only; a
  player's `enter` on a guessed `pl` id is refused as unknown.

### Decision 13: the atlas editor is in the first build

**Question.** Is a world pack made only outside the game, or can the DM place pins on an uploaded
picture and draw routes in the game?

**What changed.** The first draft kept the in-game editor for a later stage (question 8). The
owner answered on 15 November 2026 that the **pin and route editor is wanted in the first
build**. The engine side is W5b and the screen is W9b (Build plan); a world pack made outside
and checked by `npm run world` is still the way to bring a large atlas in.

Everything below except the fact that the editor is in the first build is **(design choice,
lead's proposal)**; the owner chose the stage, not the design.

- **One action, `atlasEdit { op, ... }`** (DM only), taking over "a pin on a navigation node" from
  `nodeAdd`, which keeps battle maps, scenes and sites. Its operations:
  - `pin`: add (`node`, `at: [x, y]` on the picture, `name`, `to?`, `entry?`), move, rename,
    re-point (`to`, `entry`) and remove a pin; a pin is dropped by a tap and moved by a drag;
  - `route`: add (`from`, `to`, `mode`, and `miles`, `hours` or `minutes`, `terrain?`, `road?`,
    `back?`), change and remove a route. Drawn by tapping the two pins; `miles` is filled from the
    picture's scale when the two pins are on one node and the scale is set;
  - `node`: add a **navigation node** from a picture the DM uploads (the existing asset upload,
    M9; its size is the asset rules'), with a name, a `scale` (`world`, `region`, `city`,
    `district`, `site`), a `parent`, and optionally `terrain`; rename and remove one that no
    creature is in and no parked record holds;
  - `scale`: set a node's miles or feet per 100 pixels by tapping two points on the picture and
    typing the distance between them (as tracing a map sets its scale, `maps-and-objects.md` M10).
- **Where it writes.** The edit is made to the **index** in `s.world` (pins and routes are in it,
  Decision 2), marked `edited: true` (a node or pin the DM made also `added: true`, as `nodeAdd`
  does). `table.world` and the pack's maps and pictures are not rewritten. It is therefore undoable
  like any action, saved with the table and carried in the table export, and **"Save the atlas"**
  in the Packs screen writes a new world file from the pack and the index together
  (`*.hextable-world.json`, the format of Decision 2) so a DM can reuse what they drew. Replacing a
  world with a newer version keeps the DM's added nodes and pins (Decision 11) and lists the ones
  whose target the new version lacks.
- **What it does not edit** in the first build: encounter tables and their monsters (text in the
  pack, checked by `npm run world`), a vessel's definition, and a route's `wayside` list; binding a
  battle map to a pin is a picker over the pack's maps and the stock maps (the "Fight here"
  chooser's data, Decision 7).
- **Limits.** The same `WORLD_LIMITS` as an imported pack (300 nodes, 100 pins a node, 500 routes,
  depth 8, names 60 letters); an edit past one is refused with a sentence and changes nothing.
  Ids are made by the engine from the name (kebab, `-2` on a clash) and never typed.
- **What players are sent.** Nothing new: a pin or route is sent by the known-node rules of
  Decision 12, so a pin the DM has just placed that leads to an unknown place stays unseen until
  the DM shows it (`showPlace`) or the party has been there.
- **The screen.** The atlas view of "The screens" gains an **Edit** mode for the DM: tap to drop
  a pin, drag to move it, a bottom sheet for its name, target and entry; Route (tap pin, tap pin);
  Add a map (pick a picture); Scale (two taps and a distance); pinch to zoom as in the atlas.
  Touch targets 44 pixels or more at 390 x 844.

**Reasons.** The owner wants to build the world in the game. Editing the index keeps `apply()`
pure and every edit undoable, and leaves the pack as the DM imported it.

**Cost.** One engine action with a linter's checks (W5b), one client mode (W9b), and a world-file
writer for "Save the atlas".

### Decision 14: outdoor light follows the world clock

**Question.** The engine has a world clock (it starts at 08:00, `scenario.js`) and takes dawn as
06:00 (`rests.js`), and the renderer already tints the picture by the hour (`lightAt(clock)` in
`render.js`), but a level's light is fixed: `sight.md` Decision 3 says a level is `bright`, `dim`
or `dark` as the map sets it. Should light outdoors change with the hour?

**What changed.** The first draft left day and night out (question 7). The owner answered on
15 November 2026 that outdoor light should follow the world clock, **with travel**: it is its own
decision and stage (W6b), because a journey moves the clock by days and a party walking into
dusk is the case that matters. The SRD gives no hours of light; what the engine does with the clock
is below, and all of it is **(design choice, lead's proposal)** except that the light follows the
clock and comes with travel.

- **The flag.** A level or a region may say `daylight: true` ("this is outdoors"). It is optional,
  so a map without it is lit exactly as before and the map `format` stays 2; `lintMap` refuses a
  level or region that gives both `daylight` and `light` ("A place is either outdoors or lit as it
  is set"). The map editor sets it with the same Light selector that sets ambient light
  (`sight.md`: "Same as the level"), as an extra choice, "Outdoors (follows the hour)".
- **The hours.** From the clock's minute of the day: **bright from 06:00 to 18:00**; **dim**
  (twilight) from 18:00 to 20:00 and from 04:30 to 06:00; **dark** from 20:00 to 04:30, or **dim**
  when the table rule `night` is `moon` (moonlight, `sight.md`'s "dusk, moonlight"; the default
  is `dark`, so torches matter). The hours are close to the renderer's own colour grade (its night
  value is reached by 21:30) and the engine's dawn at 06:00; both read the same table from one pure
  function, so the picture and the rules cannot disagree.
- **What it feeds.** The ambient light of a `daylight` place is the hour's, in place of the fixed
  value: `ambientAt` (`sight.js`) takes the clock; sources add light as now (a torch in the dark is
  still a torch); a region's own `light` still wins over its level's `daylight`, so a lit hall on
  an outdoor level stays lit. Under the `light` sight rule this decides who can see whom, Dim
  Light's Disadvantage on Perception, and what players are sent, exactly as `sight.md` has it.
- **Cost of the cache.** The party's view (`vision.js`) is kept and rebuilt when something it
  depends on changes. The hour's band (bright, dim, dark) becomes one of those things: it is
  rebuilt when the band changes, not each minute, and never on a map with no `daylight` place.
- **Telling the table.** When the band changes on a map that has a `daylight` place in play, one
  event, `lightBand { band }`, goes to every player and the log says "Dusk falls.", "Night falls.",
  "Dawn breaks."; the clock chip already shows the time.
- **The stock maps.** The starter valley is **not** flagged, so a game that rests through a night
  plays exactly as it does now (every row of this spec keeps the valley as it plays today). The
  stock maps W7 tags for roads, forests, hills and shores are flagged, since a fight on the road at
  night is the case this is for; the owner may flag the valley too.
- **Not here.** Weather, seasons, the moon's phases and indoor windows. A level that is partly
  open to the sky uses a region.

**Reasons.** The owner asked for it, the clock and the picture already exist, and a flag keeps
every existing map as it is.

**Cost.** One optional field and its linter and editor row, `ambientAt` taking the clock, one
cache key, one event and its log line, a table rule, and tests on `sight.md`'s cases at the three
bands (W6b). `sight.md` Decision 3 gets a pointer when W6b is built.

## The screens

- **The atlas view**, for everyone: the navigation node's picture with its pins and the group
  markers; pinch to zoom and drag on a phone, wheel and drag on a desktop. A pin's tap offers Go
  there, Go in and, on a child, Go out (as the table rule allows); a marker's tap shows who is in it
  and, for the DM, Go to. A breadcrumb at the top (The continent > The port city > A tavern) climbs
  back. Places with no pin are a list under it. On a phone it is full screen with the breadcrumb and
  a bottom sheet for the pin or marker tapped. For the DM an **Edit** mode (Decision 13): drop and
  move pins, draw routes, add a map from a picture, set its scale.
- **The battle map** is the existing 3D view, entered from the atlas; its breadcrumb's last step is
  the map's name, and Go out returns to the atlas.
- **The DM's Travel section** in the drawer (`table-ui.md` Decision 2): the nodes (in play, parked
  with who is there, not yet visited), Go to, Forget; routes from here with Set out (pace, who); a
  journey bar with Next stretch, Next hour, Gallop, Camp, Push on, Arrive now, Stop, the encounter
  check that came up (Fight here, with the chooser of Decision 7; Skip), and checks by terrain DC.
  "Fight here" is also on the atlas view whenever the DM is on a navigation node.
- **The road scene** is the existing scene screen (`packages/client/scenes.js`) with a header of the
  route, pace and progress, and the atlas with the moving marker one tap away.
- **Away** characters are listed in the party bar as "At the keep", with a read-only sheet. A parked
  group's players watch the place in play, live, under a band: "Watching Ada and Brenna at the keep.
  Your characters are at the port city. What you watch is not what they know." (Decision 5; with
  `watching: 'off'` the band is all they see). The DM's party bar marks who is watching. A stale
  place carries a chip in the Travel section with Keep, Reset and Edit; going to it asks first.
- **The Packs screen** imports a world pack, shows the linter's problems in plain sentences, and
  lists what it holds. The atlas is made outside the game: in a text editor, by a script, or by an
  AI model writing the JSON (as `homebrew.md` describes for packs), checked by `npm run world --
  file.json`, or in the game with the atlas editor (Decision 13, in the first build), whose
  **Save the atlas** writes the pack and the DM's edits back out as a world file.

## Build plan

Each row is one pull request. Engine rows change `engine/`, the vocabulary or what players are
sent, and need the strongest model; their review points are the hidden-information tests and "a
rejected action changes nothing". Every row runs `npm test`, `npm run content` and `npm run build`;
client rows also run their smoke passes at 1280 x 800 and at 390 x 844 with touch. After every row
the valley plays as before, and a table without a world is unchanged.

| # | Task | Lane | Files it may touch | Done when |
|---|---|---|---|---|
| W1 | **Entries.** `entries` and `start.entry` in `lintMap` and `mapEdit`; `loadMap { entry }`; marching order at arrival; a start's `z` from its level (P18) | **engine** | `map.js`, `engine/dm.js`, `packages/rules/test/map.test.js`, `test/travel.test.js` (new) | the keep with a `gate` and a `roof` entry sets the party down at each; an unknown entry and one nobody can stand on are refused with nothing changed; every stock map still loads as before |
| W2 | **Nodes and parking (V1).** `s.place`, `s.parked`, the holding map, `loadMap { node, who }`, `enter`, `leave`, `goTo`, `forgetPlace`, `nodeAdd`, `place { node }`, catching up (`tick`, `dawn` for a list of creatures), the parked cap, the fight refusal off battle nodes; **the stale rule** (`staleDays`, the check wherever the clock moves, `placeStale`, `keepPlace`, `resetPlace`, `stale` on `goTo`, `enter` and `loadMap`); state version 22; `describeStep` labels | **engine** | new `places.js`, new `engine/travel.js`, `engine.js` (spread the handlers), `engine/dm.js`, `engine/rests.js` (export `dawn` for a list), `engine/resolve.js` (the fight refusal), `map.js` (`holdingMap`), `migrate.js`, `history.js`, tests | leave the keep with a door open and a goblin tied up, come back: both as left; a Wand's charges come back for each dawn an away member missed; a split party cut back and forth; `startEncounter` on a navigation node is refused and nothing changes; undo of an arrival restores both nodes exactly; a valley table is unchanged by the migration but for the four new fields; a place parked for 9 days 23 hours is not stale and one parked for 10 days is, the DM alone is told, going to it without `stale` is refused with the question and nothing changes, `keep` clears the mark and starts the ten days again, `reset` rebuilds it from the pack and sets the party down at its entry, nothing ever resets by itself, and a portal arrival keeps it as left |
| W3 | **The world pack.** `worldpack.js`: budget, linter, `WORLD_LIMITS`, the index; `worldIndex`; the server's `world` message, storage beside the state, the fill of `map` into actions, assets on import; the solo transport the same; `npm run world` | **engine** + server | new `packages/rules/src/worldpack.js`, `engine/travel.js`, `packages/server/src/tables.js` (named for this row), `packages/server/src/index.js`, `packages/server/README.md`, `packages/client/transport.js` (the solo fill), `scripts/world.mjs` (new), `package.json` (the script line), tests | a pack with a continent, a city plan, two battle maps and a route imports; one with a bad map, a monster not in the pack, 301 nodes, depth 9 or a `__proto__` key is refused with a plain sentence; a client's own `map` in an `enter` is replaced by the pack's |
| W4 | **The view of the place in play for everyone, and the groups' markers.** groups, markers, the live player view of the group in play sent to every player and marked `watching` for those whose characters are parked, the table rule `watching`, `say` by node, player ids for nodes, pins and entries, the allow list of Decision 12 | **engine** + server | `view.js`, `engine.js` (the id translation), `scenes.js` (`say` carries its node), `packages/server/src/tables.js` (a view per group), `packages/client/transport.js`, tests in `view.test.js` and the server's | the acceptance tests of Decision 12 pass, including that a watcher is sent exactly what a player of the group in play is sent and that no DM-only canary reaches one; with no world, every player is sent exactly what they are sent today |
| W5 | **Moving on navigation maps.** `jump` with route, scale or given minutes; pins' routes; the `atlasMoves` table rule | **engine** | `engine/travel.js`, `engine/dm.js` (the setting), `travelrules.js` (new: the SRD's numbers, pure), tests | a jump of 1,500 feet across a city plan with a scale takes 5 minutes at Normal pace; the ferry takes its 20; a player moves their own character and is refused for another's, and for anyone under `atlasMoves: 'dm'` |
| W5b | **The atlas editor, engine.** `atlasEdit` (pins, routes, a navigation node from an uploaded picture, a node's scale), its linter checks inside `WORLD_LIMITS`, the `edited` and `added` marks, the world file written from the pack and the index, `describeStep` labels. First build (the owner, 15 November) | **engine** | `engine/travel.js`, `worldpack.js` (the writer), `history.js`, tests | a pin dropped on the city plan is sent to no player until the DM shows it; a route between two pins takes its `miles` from the scale; a pin past 100 on a node, a node past 300 and a route past 500 are refused with nothing changed; undo takes an edit back; the pack in `table.world` is unchanged; the world file written from a table with edits imports into a fresh table and gives the same atlas |
| W6 | **Journeys.** `journey`, `journeyStep`, `journeyEnd`, the road scene, pace and its limits from terrain, roads and slow travellers, vessels, special movement, the travel day and extended travel saves, gallop, the pace effect on checks, the food and water reminder, arrival | **engine** | `engine/travel.js`, `travelrules.js`, `engine/rests.js` (rest on the road, gallop reset), `scenes.js` (a scene owned by a journey), `view.js` (journey), tests | 48 miles of grassland road at Normal is 16 hours over two travel days; Fast is refused on a mountain route and allowed with a road on a hill; a traveller at half Speed forces Slow; a ninth hour asks each traveller for a DC 11 Constitution save; a 1-hour spell ends on the road; a Wand regains charges at the dawn passed; `journeyEnd { arrive: 'now' }` arrives with the clock unmoved |
| W6b | **Day and night light.** `daylight` on a level and a region in `lintMap` and the map editor's Light selector, the one pure table of the hour's bands shared with the renderer's grade, `ambientAt` taking the clock, the `vision.js` cache key, the table rule `night`, the `lightBand` event and its log line, the stock maps W7 tags. Comes with travel (the owner, 15 November) | **engine** + client (the editor row) | `sight.js`, `vision.js`, `map.js`, `engine/dm.js` (the setting), `view.js` (the event), `packages/client/editor.js` (the selector), `packages/client/render.js` and `render-three.js` (read the shared table), `docs/specs/sight.md` (a pointer under Decision 3), tests | on a `daylight` level the party sees a goblin at 12:00 and not at 22:00 without a torch, and sees it with one; a region with its own `light` on that level is unchanged at night; the same map at the three bands passes `sight.md`'s cases; a map with no `daylight` is byte for byte as before, valley included; the view is rebuilt when the band changes and not each minute; a table that rests through the night gets "Night falls." once |
| W7 | **Fights at any level.** the "Fight here" chooser's data (bound `battle` maps, stock maps by `terrain`), sites as child nodes, `keep`; encounter checks, `roll` modes, `journeyFight`, the encounter distance, `journeyResume`; `terrain` tags and `near`/`far` entries on the stock maps | **engine** + content | `engine/travel.js`, `engine/dm.js` (foe placing shared with `spawn`), `view.js`, `scripts/gen-maps.mjs`, `packages/rules/src/content/maps/*.js` (regenerated), `docs/maps.md`, tests on hexes and on `undercroft` | a fight called on the city plan offers the bound street map first and the stock maps tagged `urban` next; after it, `leave` returns the group to its pin with the clock moved by the rounds; a seeded road check finds 1d4+1 wolves placed 2d8 x 10 feet from the party on `forest-road`, and nothing of it reaches a player before the fight |
| W8 | **Teleport spells.** `with` and `node` on the `teleport` step, the `travel` step, familiarity and the 1d100 table, Off Target and Similar Area handed to the DM, mishaps, the portal and the permanent circle objects, sigils, sanctuary, `familiarity`/`sigil`/`link` | **engine** + content | `content/schema.js` (the step fields, a spec amendment), `effects.js`, `engine/resolve.js` (`KIT`), `engine/casting.js`, `engine/travel.js`, `view.js`, `content/srd52/spells-4.js`, `spells-5.js`, `spells-6.js`, `spells-7.js` (Dimension Door, Teleportation Circle, Word of Recall, Teleport only), `content/srd52/objects.js` (the two generic definitions), tests | Teleport to a very familiar place with the seed set to roll 03 is a Mishap: 3d10 each and a reroll; at 30 it is On Target at the named entry; eight willing passengers go, a ninth is refused; a portal takes two of five through and the table stays; the fifth through takes the table; Word of Recall without a sanctuary spends the slot and does nothing; `npm run content` shows the four at their new tiers |
| W9 | **The screens.** the atlas view with pins, markers and the breadcrumb; Go in, Go out, Go there; the DM's Travel section and the Fight here chooser; the road scene's header; away characters and the watching band, with the party bar's mark of who watches; the stale chip with Keep, Reset and Edit; the Packs screen's world import | client | new `packages/client/atlas.js`, `atlas.css`, new `packages/client/travel.js`, `drawer.js`, `scenes.js`, `app.js`, `index.html`, `scripts/smoke/travel.mjs` (new), `scripts/smoke.mjs` (one registry line) | `SMOKE_ONLY=travel` at both sizes, touch at 390 x 844: import a world, see two groups' markers on the continent map, drop into the port city's plan, jump to the tavern pin, go in, fight on the tavern map, go out, set out on the road, fight wolves, arrive at the keep's gate; a player sees only the places they have been, and a player whose group is parked watches the group in play live under the band, and a DM-only canary never reaches them; no page errors |
| W9b | **The atlas editor, screen.** the atlas view's Edit mode: drop and drag pins, a sheet for name and target, Route by two taps, Add a map from a picture, Scale by two taps and a distance, Save the atlas. First build (the owner, 15 November) | client | `packages/client/atlas.js`, `atlas.css`, `scripts/smoke/travel.mjs` | at both sizes, touch at 390 x 844: add a map from a picture, drop three pins, point one at a battle map, draw a route, set the scale, save the atlas and import the file into a fresh table; the DM's edit shows to a player only once shown; no page errors |
| W10 | **Smaller parked nodes**, only if table files prove too big: an unedited parked map kept as its differences from the pack's | **engine** | `places.js`, tests | a parked keep with three doors changed is under 2 KB of state and comes back identical |
| W11 | **Vehicles that carry creatures** on a battle map (P3), after companions C6 | **engine** | `engine/movement.js`, `engine/world.js`, `space.js`, `content/schema.js` (`carries`), tests on both grids | a cart moved 30 feet takes its two passengers along; a passenger pushed off falls |
| W12 | **V2: places at once**, only if the owner wants it, after a spec amendment: the place lens, per-node clocks, seed streams and histories, per-node waiting, two fights | **engine** | `engine.js`, `places.js`, `rng.js`, `history.js`, `durations.js`, `view.js`, `packages/server/src/tables.js`, the client's tracker and drawer | to be written in the amendment |

**What can run side by side.** W1 first. W2 after W1. W3 can start with W2 (merge one first: both
hold `engine/travel.js`). W4 after W2 and W3. W5 and W6 after W4. W5b after W5 (it holds
`engine/travel.js` too: merge one first). W6b after W6, beside W7 and W8 (it holds `sight.js`,
`vision.js` and `map.js`, and shares `view.js` with them: merge one first). W7 and W8 after W6, side
by side if they do not both hold `view.js` (merge one first). W9 after W5, its journey and fight
parts after W6 and W7; W9b after W9 and W5b. W10, W11 and W12 when needed. The work can stop after
any row: after W2 a DM can keep several places with `loadMap { node }`; after W5 the atlas works;
after W9b a DM can build one in the game; after W6 the party travels; after W6b the road has a
night; after W8 it teleports. The editor (W5b, W9b) is in the first build, not a later stage, and
the light (W6b) comes with the journeys (W6): both are the owner's answers of 15 November.

**Build notes, W2 (#579, #580).** On a navigation or scene node nobody, the DM included, can `move`: the group stands at a
pin and goes between pins and places, never by cells, and every walk there is refused in the same words, so the answer never
depends on a creature the player cannot see.

**Build notes, W3 (#595, #597).** `WORLD_LIMITS` (`worldpack.js`) holds the spec's limits and these of the build's own
**(design choice)**: other strings 200 letters (a map's own strings are at most 200, as `lintMap` has them), 50 pictures, JSON
nesting 24, 20 foes a row, 20 battle maps bound to a place or pin and 20 wayside maps a route; a picture or a battle map that
nothing names is refused ("leave it out"). A seated DM's WebSocket frame is 4 MB and 64 KB, for the `world` message; an action
is still held to 1 MiB. The table keeps the pack beside the state without its pictures' bytes (they are in its file store, by
the store's ids), a picture the last world had is used again byte for byte, and one nothing shows any more is deleted when a
world replaces it; the DM cannot delete a picture the world uses, and a table export takes the world's pictures first. **The
fill** runs after the size check and before `apply()`: in `enter`, `leave`, `loadMap { node }`, `goTo { stale: 'reset' }` and
`resetPlace` a client's `map` is dropped and the pack's put in when the place is not in play or kept (a place made at the table
keeps the DM's map); W6 adds `journey` and W8 a Teleport `cast` to `FILLED`, and W4 must translate a player's `pl` ids before
the fill. **Loading a world clears the DM's undo history**, as removing a homebrew pack does: no undo step crosses into another
world. The world budget is its own iterative walk with the homebrew budget's rules (prototype keys, control characters, plain
data), not the homebrew scanner itself, which `content/schema.js` does not export: **sharing the code is an open question**.

**Build notes, W4.** What players are sent is built in `view.js` and the lists of what they know are `s.known` (`known.js`): an
absent field read as empty, so no state version changed. The players' view gains, only for a table with a world and only once a place
is known, `atlas` (`{ name, here, nodes, routes, markers }`, ids `pl1`, `pin1`, `ent1`, `rt1` given in the order first known); to a
player whose characters are all parked, `watching: { mode, at }`; and to every player `away` (the party members kept in parked places,
as `{ node, record }`, a record scrubbed of every creature not of the party). The shared view is still one: the place in play's. Under
`watching: 'off'` a watcher gets the band, their `away` sheets and the out-of-character talk; no map, creatures, fight or events of the
place. A player's `enter`, `jump`, `cast`, `goTo` and the like have their `node`, `pin`, `entry` and `route` turned from player ids in
`dispatch` (`known.js`, `translate`); any id they were not given, a pack's own included, is answered `There is no such place.` before
anything else is looked at. `say` carries `node` (the place it was said at); a parked group's in-character line is `far`, with `to` (who
was there), and is sent only to those players and the DM. Not built here, because no row owns it and each needs a history label and a
test case: the DM's `showPlace` and `showRoute` actions (`known.js` has the working parts, `showPlace` and `showRoute`, tested); a route
is also "known" once travelled, which is W6's.

Review notes on W4. What players are sent includes the world's name and the name of every known place and of each place above one
(Decision 12), so a DM should put no spoiler in those names. `s.known` is reset when the world's hash changes, so a new version of
the same world never maps an old player id onto new content. A parked group's in-character lines count against a cap of their own,
kept on its record (`said`, as a scene's). Undo can give back a table whose `known` list is shorter, so a later place may be issued
an id that an undone one had; the whole view is resent after an undo and nothing from the undone future is kept, so this leaks
nothing.

**Build notes, arrival line (#650).** The owner's answer of 21 November: besides the atlas marker moving, a group that arrives at a place
is told in the log, "Tor and Mira arrive at The Keep." It is the engine's `arrived` event (`arrive()`, so `loadMap { node }`, `enter` and
`leave`, and the arrivals W6 and W8 will make through it), which the DM has always been sent whole. A player is sent it, by allow list
(`view.js`), only as `{ node, name, ids }`: `node` is the id they were given (`known.js`, `playerNode`) and `name` the name the atlas gives
it, `ids` only the party's creatures (those in play or kept in a parked place). With no id they may know of, or a place they were not given,
the player is sent no event at all. The entry and pin it came by and the place it came from are never sent. A player whose group is
parked under `watching: 'off'` is sent nothing of the place in play, as before. `goTo` (a cut) and `place` (`relocated`) have no line.
Tests: `rules/test/travel-view.test.js` and, through the table server, `server/test/twin-worlds.test.js`.

**Build notes, W5 (#2147).** `jump { pin, who?, minutes? }` and its times are in `engine/travel.js` and `travelrules.js`; no state version changed.

- **The time** is, in this order, the DM's `minutes` (0 is none), the time of a route joining the two pins, the straight way by the scale at Normal pace, or none. It passes as
  `advanceTime` passes it, before the group is there. Times are whole minutes, at least one for any way with a length **(design choice)**.
- **A route's time**: its `minutes` or `hours`; else its miles (or the scale's) at Normal pace, Slow where the terrain allows no more; a `custom` route by its `mph`; a boat by the vessel it is
  `aboard`, plus the current from `from` to `to`. Where the SRD gives no number (a boat of no known kind, one against a current, a flight, whose speed is the slowest traveller's) the DM is
  asked for the minutes. Slow travellers, gallops and the choice of a pace are W6's.
- **Which route.** One the players know comes first. A player's jump reads only those: a route they were not shown is not taken, not refused and not hinted at, and the DM is told of it in a note.
  The DM's jump may take any, and a route the party has travelled is then known (Decision 12), so a DM who would keep a secret way secret gives the minutes.
- **`who`** defaults to the group: the party at one pin. With the party at several pins the DM names who goes. Everyone named stands at one pin.
- **`atlasMoves`** (`players` when absent, or `dm`) covers `jump`, `enter` and `leave`, for a player's own characters who are up, and only while a navigation node is in play: out of a battle map or a scene it is
  the DM's to lead. A mount, rider or companion who is not theirs is not taken along. A player's `stale` or `minutes` is refused.
- **Going in and out takes everyone (the lead's ruling, review of #2147).** The table follows whoever goes, so a player's `enter` or `leave` that would leave others of the party behind, in a place no
  longer in play, is refused ("That would leave others of the party behind. Ask the DM."). When it takes along every party creature in the place in play, it is allowed. The DM may split the party as ever; a `jump` may too, since the place in play stays.
- **At no pin** (after the DM's `loadMap { node }`, say) a player neither jumps nor goes in: nothing says how far it is. The DM puts them at a pin (`place`) or moves them.
- **A player's `node`** on `enter`, `leave` or `jump` is dropped: the pin is one of the place in play's. A pin that is not there is "There is no such place." to a player, never its id.
- **More than 8 hours** is refused to a player: it is a journey, and those are the DM's to start **(design choice)**. The DM may jump any distance.
- **A stale place** a player goes into is kept as left and the DM told, as for a portal. Anything else in the way there (no room, too many places kept) is one sentence to a player, "You can't go there just now. Ask the DM."
- **The event** `jumped` goes to players as `{ node, pin, name, ids, minutes }`, by the ids they were given; the route, the pin they left and how the time was counted are the DM's.
- **The fill** (`fillMap`) reads a player's pin by the id they were given, and never keeps a `map` a player sent.
- Not built: a line for `jumped` in the client's log, which needs `feedback.js`'s list of lines (the clock's own line is shown); it goes with W9, with the control for `atlasMoves`.

**Build notes, W6 (#2150).** `journey`, `journeyStep` and `journeyEnd` are in `engine/journeys.js`, their numbers in `travelrules.js`, what a rest does on the way in `engine/rests.js`. No state version changed: `s.journey` was
`null` in every saved table, and every other new field is read as empty when absent.

- **The road** is a place of the engine's own, `@road` (`ROAD`, `places.js`), not a node of the index **(design choice)**: nothing numbers it for the players, it takes none of the world's 300 places, and it is never parked. Everyone of
  the party on it goes on together; a creature that is not a traveller (someone met there) is left behind at the arrival, with the DM told. The atlas a player is sent has no `here` meanwhile.
- **The state** is as Decision 6 has it, with `to` (the arrival), `mph`, `limit` (the travel day in minutes), `told` (food and water) and `stopped: null | 'day' | 'dm'` (`'fight'` and `'between'` come with W7 and W8). `next` and `wayside` are
  W7's: until then the engine rolls no encounter table on the way, and tells the DM so at the start of a route that has one.
- **`journey { route, dir?, who?, pace?, hours?, wind? }`**. `dir` left out is the way that starts here. `hours` is the DM's own time, required where nothing gives one (as for W5: a vessel against its current, one of no known kind, a flight by
  someone with no flying Speed). `wind: 'against'` is given here, since wind is of the day and not of the route. `depart` is not built: the spec gave it no meaning. On a navigation map the group is those at the route's pin or at none.
- **Pace** left out is Normal, or the most the terrain and the slowest allow. `journeyStep { pace }` chooses another on the way **(design choice)**. Someone slowed to half Speed on the way brings the group to Slow at the next step, and what is
  left of the way takes longer, unless the time was given. A rider counts at the mount's Speed.
- **The day.** Hours travelled carry over to a journey begun within 24 hours of the last one's end with no Long Rest between (`s.world.walked`). The hour a mount has galloped is
  kept with the mount (`s.world.galloped`), through the end of the journey too, until a Short or Long Rest of the group or of its rider; a Long Rest of the group starts the count of hours afresh. A push
  is an hour at a time, or `hours`. Everyone of the party on the way saves; a mount that is not of the party does not. A vessel of 24 hours a day begins its next day by itself and sails on through its passengers' rests; one of more than 8 and
  less than 24 stops at its hours, and may be pushed with no saves; one of fewer hours a day may be pushed too, with saves from the ninth hour. A pace is the DM's: a player cannot end its effect.
  Riders are set down apart from their mounts as on any arrival, so they mount again on the road before they gallop (DEBT T422).
- **`journeyEnd { arrive: 'time' }`** passes what is left in one stretch, with no camps, saves or food notes; `'now'` passes nothing. After `false`, `loadMap { node }` (which ends the journey) or a `journeyStep`. Other moves of the table, `place` on or off the
  road, a plain `loadMap` and a new world are refused while a journey is under way.
- **The map** of a vessel or a place nobody has been to is lent by the transport (`ctx.nodeMap`, as for a portal), not put in the action (Decision 2 had `journey` in `FILLED`): which action arrives is known only once the time is counted.
- **A stale place** they come to is asked about in the step that would arrive, and nothing of that step happens until it is answered with `stale: 'keep'` or `'edit'`. To reset it, `resetPlace` first.
- **Players** may send none of the three, and are told nothing but that. They are sent `journeyBegan { ids, pace }`, `journeyPace { pace }`, `journeyed { minutes }`, `journeyEnded { how: 'stopped' }` and the arrival, and the view's `journey` where the
  atlas they are sent has the route. The road scene is "On the road", with where to only if they know the place already; the route is then known from the start, else once they arrive.
- **A vessel** is parked with `at`, the place it brought them to; the engine does not refuse a route aboard one that lies elsewhere.

**Build notes, W5b (#2152).** `atlasEdit` is in `engine/atlasedit.js` (its fields are listed at the head of the file), the world file in `worldpack.js` (`worldFile`). No state version changed: the marks are absent in a saved table.

- **`atlasEdit { op, do, ... }`**: `op` is `pin`, `route` or `node` with `do: 'add' | 'change' | 'remove'`, or `scale`. A field the editor does not set (`encounters`, `wayside`, `battle`) is refused, not passed over. In a change, `null` takes a
  field away. A route's ends are not changed: it is removed and drawn again.
- **The checks** are the pack linter's own, shared (`lintPin`, `lintRoute`, `lintNav`), so nothing can be drawn that a pack could not hold. The table server refuses a map whose `image` is no file of the table (the engine cannot look; solo does not check), and the DM's deletion of the picture of a map drawn here.
- **Held back.** A pin put or led somewhere at the table is `held`: it is sent to no player, though it leads to a place they know, until the DM shows it with `atlasEdit { op: 'pin', do: 'show', node, pin }` or a creature of the party stands at it. (A pack's own
  pins stay as Decision 12 has them: known with the place they lead to.) A pin the players already know, led elsewhere, is sent as it is. Holding lasts through a new world, but is not in a world file: another table reads such a pin as any pack's.
- **Marks.** `added` and `edited` on places, pins and routes, and `scaled` on a route whose `miles` the scale gave: those follow the scale and the two pins when either is changed, until the route is given a distance or a time of its own.
- **Removing.** A pin someone stands at stays; the routes that end at a pin go with it, and the DM is told. Only a navigation map made at the table can be removed, when nobody is there, nothing is kept of it and no place is under it; pins that
  led there lead nowhere. A route being travelled, or a pin at its end, cannot be taken away **(design choices)**.
- **Ids** are never used again once players were given a number for one: a pin made with the name of one that was removed is not known to them because that was.
- **A table with no world** may begin one: the first map added needs no `parent`. In a world with a top, `parent` is required.
- **A world loaded again** keeps the places, pins and routes that were added, unless the pack has them already (a file written from this table does; then they are the pack's). What was changed of the pack's own is as the new pack has it, and a pin
  or route of the pack that was removed comes back if the pack still has it **(design choice)**. The DM is told, by name, what changed back, what leads nowhere now and what was drawn on something the pack lacks. A pin id that is another pin's in the pack is refused, as a place's is; a map drawn here is
  taken for the pack's of the same id only when the name and the picture's size are the same.
- **`worldFile(state, world, files)`** gives `{ ok, pack, hash, left }`, a pack that has passed `loadWorld`, from what a table export holds. Left out, and said in `left`: a battle map made at the table (`nodeAdd`: it is kept as played, not as prepared), a
  place the pack no longer has, and routes to either. Battle maps and pictures nothing names any more are not written.
- Not built here: the screen and its "Save the atlas" button (W9b, below); the DM's `showPlace` and `showRoute` actions, still nobody's row (see W4's notes): `do: 'show'` shows a pin (and the map it is on), but nothing yet shows a route or a place by itself; binding a battle map to a pin (W7's).

**Build notes, W9 (#2153), moving and journeys.** The atlas screen is `packages/client/atlas.js` and `atlas.css`; what it reads and says is the pure `packages/client/travel.js` (`atlasOf` makes one shape of the DM's `world` and a player's `atlas`).

- **It opens itself** when the table comes to a navigation map (there is no floor to look at there) and puts itself away at a battle map; the Atlas button beside the die and "Open the atlas" in DM tools, Map, open it at any time.
- **One card** carries everything: a sheet at the bottom of a phone, a column from 900 px. With nothing tapped it says where the party is, the journeys that start there and the way out. **The DM's Travel section of the drawer is this card and its Places list**, not a second list in DM
  tools **(design choice)**; DM tools has the world file, the button and `atlasMoves`.
- **Times and refusals are the engine's**: the DM's card tries the action on a copy and shows the minutes it takes or asks for the ones it needs. A player's view holds no scale, so a player is told a time only for a route they were shown.
- **Take the party there** (`loadMap { node }`, no time passing) is on every pin and place for the DM. From a map that is no place of the atlas it asks twice, since that map is lost, and offers "Keep this map as a place" (`nodeAdd { here }`).
- **A stale place** is asked about where its button would be: as they left it, or put back as prepared. An arrival by "Arrive now" or "Skip to the arrival" asks the same. "Edit" is not offered (the DM keeps it and edits it there).
- **A navigation map's `size`** is sent to players with its pins (`view-places.js`, the one rules line of this stage): pins are counted in it, and a picture whose own pixels differ put a player's pins elsewhere than the DM's.
- **A player's Go in and Go out** are offered only when nobody of the party would be left behind, as the engine rules (W5).
- **A pace chosen on the way** goes with the next stretch, so that choosing one passes no time.
- **The world file** is loaded from DM tools, Map, with the linter's sentences under the button; the Packs screen does not list worlds yet.
- **The watching band** is built (`#watch-band`), and a player whose characters are all elsewhere is no longer asked to pick a character.
- **Not built** (DEBT T423): away characters in the party bar with their sheets, the DM's mark of who watches, checks by terrain on the card, `showPlace` and `showRoute` (no such actions yet).

**Build notes, W7 (#2173).** Sites, the chooser and foes are in `engine/travel.js`, encounter checks and the fight on the way in `engine/journeys.js`. No state version changed: a journey saved before W7 has no `next`, and its next check is worked out from `done`.

- **The chooser's data** is `fightChoices(state, who?)` (`engine.js`): `{ pin, terrain, bound, stock }`. `bound` is, in order, the pin's own battle place (`enter` it), the vessel they are aboard, then the maps bound to the pin, the place or the route. `stock` is every
  stock map, those of the terrain first (`fits`). The terrain is the pin's place's, else the nearest above that has one, or the route's.
- **"Fight here"** is one action, `nodeAdd { node: { site: true, name? }, bound? | stock? | map?, who?, entry?, foes?, hidden?, start? }` **(design choice)**: it makes the site and takes the group in, so one undo takes both back. The transport puts the pack's map in for `bound` (`fillMap`).
- **A site** carries `site: true` and `pin`. `leave` returns the group to that pin and throws the site away once nobody of the party is in it; `leave { keep: true }` keeps it as a place made at the table, with a pin of its own beside theirs. `forgetPlace` on a site takes the place away too.
  The site's map goes by the site's name (the pin's, or "The wayside" on a journey), since a stock map's own name ("forest ambush") would tell of the foes.
- **`near` and `far`** are beside each stock map and not in it (`ends`, `content/maps/`), joined by `fightMap(id)` **(design choice)**: with entries in the map itself the editor's Start tool, which replaces every start, would be refused on each stock map. No stock map was flagged
  `daylight` beyond the forest road, which had it; none is a shore, a swamp or an open field, so those terrains list the whole set with nothing marked as fitting.
- **Checks** fall at each multiple of `every` minutes of `done`; one that would fall at the arrival is not made, nor is any in `journeyEnd`. `stopped` is `'fight'`, `'scene'` or `'check'` (`roll: 'dm'`), and `found` is what `journeyFight` takes when it names no foes. Travelling on passes it by. A scene row's
  words go to the DM as a `manual` note, since a scene has no notes of its own.
- **What players are sent**: under `open`, the roll and the row's words. The view's `stopped` is the day's end or the DM's word alone (`halt`), whatever a check found then and through a fight on the way. A stop by a check is not sent at all, under any `roll` (stricter than Decision 12's "a stop is sent as stopped"): in secret, "stopped" would say that something was found.
- **`journeyFight { bound? | stock? | map?, row?, foes?, name?, entry?, hidden?, start? }`**. Foes stand round the cell at the rolled distance on the line to the far end, so each may be a cell or two nearer or farther. At most 40 are set down, and no more than the map has room for; a row that asks for more is placed as far as that goes and the DM is told who was left out. A route with no terrain has no distance: they stand at the far end. Their rooms are shown and the fight starts,
  unless `hidden` or `start: false`. The road scene is set aside meanwhile and comes back with `journeyResume { keep? }`; a site kept from the road has no pin.
- Someone met on the road who does not travel with the party is left there when they go to the wayside, with the DM told.
- **A pace rests at the wayside (#2401).** While `wayside` is set no "Travelling at a ... pace" effect stands, so checks in that fight are as with no journey; `journeyResume` puts it back at the journey's pace (a game saved in such a fight keeps the effect until then).
- The chooser's screen and the buttons for these actions are #2177 (below).

**Build notes, W9 (#2177), fight here.** The chooser is a card of the atlas (`atlas.js`); its lists, words and actions are the pure `packages/client/fighthere.js`. All of it is the DM's; no rules file changed.

- **Where it is offered**: on the card of a navigation map, of a scene (#2229) and of the pin where the party stands; on a journey, on the journey card when a check stops them, and under More at any other time.
- **The card**: who goes (a split party starts with one group), the foes (folded; by name, with a count, then "Start the fight", "Let them talk" or "Keep them hidden"), the maps of the spot, the ready maps that suit the ground, the rest, and "Draw one now" (#2229: a blank hex or square map; the editor opens on it, and no fight starts until the DM starts one). A tap on a map sends the action.
- **The pin's own battle map** is gone into with `enter`, which takes the foes too (#2412, below).
- **A check** shows the row's words and foes with Fight here and "Skip it: travel on" (`journeyStep`); under `roll: 'dm'` the table's rows with foes are offered to pick from, and "Nothing: travel on". The road scene's header says what kind of stop it is, to the DM alone.
- **After a fight on the way** the atlas button reads "Travel on"; the card has it and the tick "Keep this place for later". Leaving a site has the same tick.
- **"Skip to the arrival"** takes two taps.

**Build notes, W9 (#2183), a split party and what was left.** No new actions; the one rules line is `dir` in a player's `journey`.

- **Away** characters are the last rows of the party bar, by place ("At the keep"), with a sheet to read and nothing to press (`awayparty.js`). The DM lists all of `parked`; a player lists `away` as they are sent it. On the DM's bar a row says which player is only watching.
- **Which way** a route is gone is sent (`view-places.js` `journeyField`, `dir`) only with a route the player is sent, which is one they know between places they know, so both ends it could be are theirs.
- **Checks** on the journey card take the Navigation, Foraging and Search DCs of the route's terrain (`travel.js` `TERRAIN_DCS`; a test reads them from the SRD text). One traveller at a time: the game's `check` with a private DC, Survival to find the way or forage, Perception to search. A route with no terrain offers none.
- **The Packs screen** has a World atlas part for the DM: what is loaded, its places, and a file input with the linter's sentences (`travel.js` `loadWorldFile`, which DM tools, Map, uses too).

**Build notes, W9b (#2163).** The editor is the Edit mode of `packages/client/atlas.js` (`ed` there), for the DM on a navigation map; its changes are `atlasEdit` and nothing else.

- **One card again.** In Edit the card is the form: a tap on the map drops a pin that is sent only when it has its name ("Put it here"), so one pin is one Undo; a tap on a pin changes it, a drag moves it. The map stays still when the card grows. What is typed is not lost by a tap elsewhere.
- **Refusals are the engine's**, tried on a copy before the action is sent, and said on the card.
- **Route**: two taps, then the way, a distance or a time (empty: the scale's miles), terrain and a name. The routes of a map are listed under its card, to be changed or removed. `road`, `mph`, `aboard`, `current` and `hoursPerDay` are not on the form; a pack or the action sets them.
- **Add a map**: a picture over the table's file limit, or of a kind the table does not keep, is drawn again as a JPEG. The picture is taken back if the map is refused; one whose map is undone stays among the table's files.
- **A table with no world** begins one from a picture in DM tools, Map; the picture's map is the top of the atlas.
- **Or with a ready map** (#2369), beside it: one countryside drawn by code (`packages/client/readymap.js`: coast, river, woods, hills and unnamed buildings; no words), rasterised in the browser to a JPEG and added by the same `node add` as a picture, as a region
  with its scale set (60 miles across), so a route between two pins has its length. The DM renames it and pins it as any map.
- **Save the atlas** is on the card and in DM tools, Map (the Packs screen does not list worlds yet): `worldFile` over the table's export, with what was left out said.
- **Not built**: dropping or moving a pin by keyboard, and a map's `terrain`. (A battle map for a pin: #2357, below.)

**Build notes, #2357, a fight map for a pin and an encounter table for a route.** No state version changed, and the world file's format is as it was.

- **`atlasEdit` `pin` takes `battle`**: a battle place of the world by its id (a pack's, or one made at the table), a map key the atlas names already, `'@play'`, or null. It is kept as a file has it, a list of keys; a place made at the table is named by the key its
  map is written under (`madeKey`), and "Fight here" reads that map from its place (`engine/travel.js` `chosenMap`). Removing the place takes its key off the pins.
- **`'@play'`** is a copy of the map in play, while that is no place of the atlas: the engine keeps it as a place under the pin's navigation map, nobody there, in the same action as the pin, once all of it has been checked. It is not
  `nodeAdd` with `here`: that moves the table to it, and the players are told of the place. One action, so a refused pin leaves nothing, a hosted table tries nothing on a state that has not caught up, and one Undo takes both back.
- **Not stranded.** A pin is not led away from (or removed from) a parked battle place where a creature of the party is, unless another pin leads there. Where anything is kept at the place a pin lets go of, the screen asks once.
- **`atlasEdit { op: 'table', do: 'set', route, table?, name?, die?, rows?, every?, roll? }`** writes a route's table (new, or its own changed, for every route that rolls on it) or takes another of the world's; `do: 'remove'` takes the checks off the route,
  and a table made here that no route names goes. A module's own table goes on that module's routes alone (a world file leaves it out). The checks are the linter's own (`lintTable`, `lintEncounters`) within the pack's limits. A route being travelled, or one that shares the table, refuses.
- **The form** has a weight for each row; the die (`1dN`) and the ranges are worked out. A table left as it was keeps its die and ranges; a changed one is written on one die.
- **A world loaded again** keeps the tables written at the table (one whose id the new pack uses for another table takes a new id, its drawn routes and any module's with it); a pack's own table or pin that was changed is as the new pack has it.
- **A pin takes no encounter table**: the format has `encounters` on a route only, and nothing would roll a pin's.

**Build notes, #2308, a pin that leads to a map the DM has.** No engine change: a new place is `nodeAdd`, and the pin is `atlasEdit`.

- **"Leads to"** offers the places there are and, under "A new place, from a map": the map in play (while it is no place of the atlas), the map kept under Make a map on this device, each ready map, and a map file. The place is under the navigation map being edited and takes the pin's name, which follows the map chosen until the DM types one.
- **Two actions**, so two Undos: the pin first, then the place. Both are tried on a copy before either is sent, so that a refusal leaves no place behind.
- **The map in play** is made the place in play (`here: true`): the party is there, so the players are told of it by its name, and of the maps above it (the form says so). Any other is kept as a parked place nobody is at; the players are told nothing until the party goes there or the DM shows the pin.
- **At a hosted table** the pictures under the map go up before the map does, and a map over the table's limit for an action is refused on the card.
- **A place's row** for a navigation map has "Put a place on it", which opens Edit on that map. A battle place made at the table is no longer offered "Let its changes go": what is kept of it is its only map.
- **Changed elsewhere today**: the map of a place made at the table is painted with Edit map while the table is there. A second battle map for a place or a pin, and encounter tables, are the world file's alone (DEBT T510).

**Build notes, #2318, places made at the table.**

- **Save the atlas** writes a battle map made at this table with the map it has there, as it is now: doors, breakage and what the DM painted stay. The party's memory of it (`seen`), the walls a spell of this game made, its portals, glyphs and Faerie Fire's outlines are left out. Terrain a lasting spell has changed is written as changed. The creatures on it are not in the file.
- A made map the file will not take (past 60 maps or 4 MB, say) is left out, and the DM is told why; the rest is saved. A site made for a fight and not kept is left out.
- The file has such a map under `made-<place id>`: a table that loads its own file knows the place for the pack's by that key, even if it was renamed since (the file's name then stands), keeps what it holds of it, and can put it back as the file has it. A scene made here is known by its name, so one renamed since the save is refused.
- **Rename and remove** are in the list of places: `atlasEdit` `node` `change` (the name alone) and `remove` take a battle map or a scene made at the table. The pins and the map's own name are as they were. Removal drops the kept map (two taps; Undo brings it back) and is refused while the table is there, while any creature is, alive or dead, with places under it, on a journey to or from it, or while an open portal leads there.
- Players are sent nothing new: a place they know is sent under its new name, as a renamed navigation map is, and one removed leaves their atlas.

## What stays manual

- Getting lost, foraging and what a Search finds on the road: the DM, with the terrain's DC offered.
- Where Off Target and Similar Area land; the 365 days of a permanent circle; Teleport of an object;
  other planes.
- A ship's crew, its damage, the wind and the weather.
- Spending rations and water (until gear has quantities).
- What happens in a parked place while the party is away; two fights at once (V2).
- Weather, seasons and the moon: day and night light by the clock is in (Decision 14); the SRD
  gives no hours, so the hours are a design choice.

## Risks

- **`loadMap` is shared by every map change.** W1 and W2 change it; with no `entry` and no `node` it
  must do exactly what it does now. A test loads every stock map both ways and compares.
- **Parking moves creatures out of `s.entities`.** Anything that keeps an id of an away creature (a
  `follow`, a bond, an effect, a reaction instruction, the fight order) must be cleared or carried
  with it. W2 lists every field that holds a creature id (a source-reading test, as companions C1
  does for `.owner ===`).
- **The holding map.** Rules that run after every action (gravity, watching for hidden creatures,
  lookAround) run on it too; it must be plain enough that they do nothing there. W2 tests a long
  stay on a navigation node with every after-action pass.
- **A watching player is sent a scene their characters were not in.** The owner chose it. The
  view is the player view of the group in play, never DM-only content (W4 is the review point,
  and its canary test the guard); what the character knows is the table's to rule, said in the
  band, with the `watching` switch for a DM who wants it off. With no world every player is sent
  exactly what they are sent today. The "party sees as one" assumption of `sight.md` S7 holds,
  since there is one view for all, not one per group.
- **Stale is a notice, not a rule of the world.** Nothing resets by itself; a DM who ignores the
  chips keeps every place as left. A reset throws away a place's changes (the DM is told what),
  and undo brings them back while the history lasts.
- **The atlas editor writes into the index in the state.** A bad edit is a bad state, so every
  operation is checked by the same limits as an imported pack and changes nothing when refused.
- **Daylight changes who sees whom.** On a flagged map, the hour is a rule. The valley is not
  flagged so that it plays as before; the cache is rebuilt by band, not by minute, and W6b tests
  that a map with no `daylight` is byte for byte unchanged.
- **Undo size.** Arrivals carry a map each way; measured in W2.
- **The server fills actions.** A new path between the table record and `apply()`; it must run after
  the size check and before the history records the action. W3 tests both orders.

## Questions for the owner

All twelve were answered by the owner on 15 November 2026 (issue #193, the comment "Q&A
lead, 15 November, 08:30 ET"; the 14 November comment numbered eight of them differently,
and this list keeps the spec's own numbers). Eight are confirmed on their defaults, four
changed the design. Where an answer left a detail open, the spec marks the proposal
"(design choice, lead's proposal)" for the owner to confirm.

1. **Split party: one place at a time or several at once.** *Answered 15 November 2026:
   default confirmed, V1: one place in play (the table's focus) and the others parked,
   with V2's shape kept so V2 can follow.* V2 (places running at once) costs per-place
   clocks, dice and undo; W12. What changed: nothing (but see question 12: the parked
   group now watches).
2. **Parked places in full.** *Answered 15 November 2026: default confirmed (the whole map
   is kept, 16 battle places at most, the DM lets one go to make room), with a caveat.* The
   owner: "it's only a valid state for a 10 day per the world clock, otherwise life moves
   on." Asked what happens when the 10 days run out, he chose: the place is marked stale,
   the DM is told, and the DM decides (keep it as left, reset it to how it was prepared, or
   edit it by hand); nothing resets by itself. What changed: Decision 5 gains "Stale
   places", the parked record gains `kept` and `stale`, and `keepPlace`, `resetPlace` and
   `stale` on `goTo` are added (Decision 10, W2). What a reset does to the party creatures in
   the place and when the ten days restart are the lead's proposals. He also thought aloud:
   "Can the state be archived." That is an idea, not a decision: a parked place put away,
   not counted in the 16, and brought back later. It is recorded in Decision 5 as noted and
   not built; compaction (W10) remains only if table files prove too big.
3. **Away characters.** *Answered 15 November 2026: default confirmed: an away character
   is parked with its place and cannot rest, level up or change gear until the table is
   with it.* What changed: nothing.
4. **Effects across places.** *Answered 15 November 2026: default confirmed, an effect that
   would span two places ends at the parting, as `loadMap` does today, except what moves
   with a traveller*, after a discussion. His view, for the record: "The effect is either
   temporal or proximic or both, it should apply per the rules. I'm concerned that we're
   creating code rather than conditions. If it's proximic at application then every
   character would carry it with them. If it's proximic to a character or object then it's
   a distance check. If it's temporal, then the clock tells us everything." The lead
   explained that the draft's rule is a shortcut (parked places are frozen and have no
   distance between them) and is not always the rules (Bless needs range only when cast), and
   offered his rule, his rule later, or the default; he chose the default. What changed:
   nothing; his rule is not designed here.
5. **The travel day.** *Answered 15 November 2026: default confirmed, 8 hours of travel
   since the travellers' last Long Rest*, then the extended travel saves; a crewed vessel's
   passengers make none. The SRD says "per day". What changed: nothing.
6. **Off Target in numbers.** *Answered 15 November 2026: default confirmed: players are told
   in words; the DM gets the miles and the direction.* What changed: nothing.
7. **Day and night.** *Answered 15 November 2026: changed.* Wanted **with travel**: outdoor
   light follows the world clock. What changed: its own Decision 14 and stage W6b; the
   `daylight` flag, the hours of each band, the table rule `night`, the cache key, the
   `lightBand` event, and which stock maps are flagged are the lead's proposals, and the
   valley stays unflagged so it plays as before. "What stays manual" and Goal 10 follow.
8. **An atlas editor in the game** (placing pins on an uploaded picture, drawing routes).
   *Answered 15 November 2026: changed.* The pin and route editor is wanted **in the first
   build**, not later. What changed: Decision 13, `atlasEdit` (Decision 10), stages W5b and
   W9b, "Save the atlas", the Packs screen and the atlas view's Edit mode. The design of the
   editor is the lead's proposal; the owner chose the stage.
9. **Who moves on a navigation map.** *Answered 15 November 2026: default confirmed:
   players move their own characters between pins and in and out of places when the table is
   on that map and not fighting; the DM can switch it to DM-only (`atlasMoves`).* Journeys are
   always started by the DM. What changed: nothing.
10. **Who chooses the pace.** *Answered 15 November 2026: default confirmed, the DM*, on the
    party's word at the table. What changed: nothing.
11. **Familiarity by visits.** *Answered 15 November 2026: "whichever is easier."* The default
    stays: first arrival is "viewed once", second "seen casually", "very familiar" only by
    the DM. What changed: nothing now. If W8's builder finds that the DM setting it all is
    simpler, W8 says so in its pull request and amends Decision 9 then; that is the
    owner's answer applied, not a new question.
12. **A parked group's screen.** *Answered 15 November 2026: changed.* Waiting players
    **watch the other group's scene live** rather than a frozen view of their own place.
    The lead's assumption, not asked: they see what that group's players see, never
    DM-only things. What changed: Decision 5 "What players see" (one live view for all, the
    old hidden-information point rewritten, in-character speech, what their characters know
    flagged for review, the `watching` switch), Decision 12, the Screens, W4, W9, the risks
    and the V2 notes. The frozen view and the "as shown when parked" copy are gone.

## Build notes: the party walks in lockstep (#1262)

Outside a fight a walk is told cell by cell: the leader takes one cell, then each follower, in marching order (`byMarch`), takes at most one cell of its route, and so on. `walk` (`engine/movement.js`) takes a per-step hook `tick(walked)`, called after a step has been fully checked and only while the route goes on; `move` and `walkKnown` pass one for a party mover outside a fight (`lockstep`), which runs `march` with `cap: 1`. A follower already kept up (within `KEEP_UP` of the one in front, on its footing, even in the very cell the one in front passes) stays; one that is not takes one cell toward its place on the trail. Each `moved` event of the column is one cell and carries `tick`, the number of the leader's cell it was taken with (a client may play the cells of one tick together, or ignore it; the events stay in order and valid either way). Defaults taken for the owner's open questions: formation members walk the column and are laid out at the end (as a formation is laid out after a walk as before); a follower's own trap, notice, reveal, zone or fight halts the whole column at that tick (`walk` sets `halted`); a straggler keeps its gap and is settled at the end of the walk by today's uncapped `march`. A follower that cannot step is left for that end march, which unfollows it (the `follow` event says why, #1766: "not able to move", "the way is perilous" or "dangerous", else "too far to keep up") or refuses the move as before. Dice that a walk rolls (falls, saves, traps) are now drawn in the order the cells are taken, so a seeded replay of a walk with followers and rolls differs from before. A fight is not walked in lockstep (the turn order does it), and the state version is unchanged.

### The party arrives together (#1385)

A walk that starts the fight (`autoEngage`: a foe comes into sight or reach) leaves the column where the leader stopped, and the followers a cell or more apart behind it (each took one cell a tick, from a start in a bunch): in the 6 Dec repro the fighter stood 2 to 5 cells ahead of the rest when Initiative was rolled. Two ways were open: stop the leader where a foe first comes into sight and bring the followers up to it, or bring the followers up to the leader where it stops. The second was taken as the simpler and the more honest: the leader already stops at the engage distance, and the engine already has the step that brings those outside the arena up (`catchUp`, PB-2, #671), so it is the same step for those inside it. Before `startEncounter` rolls Initiative, each creature that follows the walker (directly or through another follower), stands inside the arena and is more than `KEEP_UP` cells from the one it follows, takes the place `catchUp` would give it behind that one (its formation's place if free, else along the trail), if that place is nearer and is at most its own Speed of walking away, and a `moved` event with `caughtUp: true` tells it. One that is down, held, riding, blocked or has no nearer place within its Speed stays where it is, as before. Only a walk does this (`walked` is given to `catchUp`): a fight the DM starts, or an attack, finds the party where it stands. No state shape changes.

## Adventure modules

A world pack inside an adventure module takes its maps and assets from the module: see [adventure-module.md](adventure-module.md) ("Where this spec changes or meets existing specs", item 2).

**Amendment (A11, #2222).** Decisions 2, 5 and 11 are amended for a table whose campaign has modules:

- **Decision 2.** A world pack inside a module has no `maps` and no `assets`: its places name the module's maps and pictures (`lintWorld` with `module`). A table's atlas is its own world pack **and** the world of every module of its campaign, in one index: `s.world`. What a module brings is named `<alias>/<id>` (places, pins, routes, encounter tables, and its maps as `<alias>/<map>`); the world pack's own ids, and the table's, have no `/`. `s.world.id`, `version`, `hash` and `root` are the world pack's (null without one); `s.world.atlases[alias]` is each module's (`{ id, name, version, hash, root }`). The atlas has several tops: the world pack's root and each module's.
- **`worldIndex { module: alias, index | null, links }`** joins one module's world, or takes it away, and leaves everything else in the atlas as it is; `worldIndex { index }` replaces the world pack and leaves every module's places as they are. The limits of Decision 2 count all of them together.
- **Routes between atlases.** A module's link that names a place at both ends is a route of the atlas, marked `link`, from a place of one module to a place of another; it is travelled as any route (`journey`).
- **The fill** takes a module's battle map from the table's copy of the module (with the table's delta for it), never from a `world` message.
- **Decision 5.** A module's map in play is its place: a map brought in by `stage { begin }` is the place of the atlas that shows it, and is parked when the party leaves it by the atlas. A parked module map holds the table's changes to the module's map, and the whole map where that could lose something ([adventure-module.md](adventure-module.md), "Build notes: A11, parked maps").
- **Decision 11.** A module's world joining clears the DM's undo history, as loading a world pack does.

Build notes: [adventure-module.md](adventure-module.md), "Build notes: A11".

## Build notes: a column walks the leader's trail (#1890)

`march` (`engine/movement.js`) picked each follower's place near the leader's trail and took the shortest way to it, which crossed plates nobody had found that the leader had gone round. A follower's way is now laid over the cells the column has stood on: the leader's walk, the last cells of the leader's walks before it (`trail`), where each of the chain that follows it stood when the walk began (and stands now), and the cells each follower has walked as it came. If the shortest way to its place already runs over those cells nothing changes; if not, `moveOptions` (`engine/world.js`) is asked for the ways over them alone (`opts.only`, a set of place keys; every rule of movement still holds, so a Large creature, a jump, a swim, a door or a level is judged as ever), and the follower walks to its place by them, or to the best place they reach that keeps it as close to the one in front. Where they reach nothing it goes by the shortest way as before. A party member that does not follow the leader, one that is dragged, and one placed or teleported are no part of the chain's cells. Costs are those of the way walked; no dice are used by the choice.

`trail` is a field of a creature (the leader): the map and place it was walked on (`@id|place`, so a change of map or place starts a trail of its own), then at most 16 keys (`"q,r"` or `"q,r,z"`, the height included), the last the place the leader stood when its walk ended. It is kept at the end of a walk, used only by a walk that begins on its last cell (so a teleport, a push, a Travel or a map change leaves it unused, and the next walk replaces it), and dropped when nobody follows the leader. It is withheld from players (`view-fields.js`: a field the DM alone is sent) and is in no event. State version 35, `migrate.js` drops a trail that is not whole (a table saved before has none and plays as it did). There was precedent for no version (`formation`, riding), and the lead settled one on the issue.

Left (see DEBT T410): the places a formation lays out at the end of a walk are walked to by the shortest way; a follower that joins the trail from where it stands, with none of its cells between, goes by the shortest way to the first it can reach; and a leader that turns back through its column makes room by stepping aside onto cells nobody stood on.

## Build notes: the light of the hour (W6b, #2132)

Built ahead of W6 (journeys): the clock is moved by rests, the DM's time control, long castings and the rounds of a fight, and all
of them count. A journey that moves the clock through `apply()` needs nothing more.

- **The table** is `HOURS` in `packages/rules/src/daylight.js`: the bands (`night`, `dawn` from 04:30, `day` from 06:00, `dusk` from
  18:00, `night` from 20:00) and the renderer's colour stops in one list. `three-build.js` re-exports `gradeAt` as its `lightAt`; the
  colours are what they were.
- **The flag.** `daylight` is `true` or left out; the linter refuses it beside a `light`. In the `level` map edit the last one set
  counts: `daylight: true` takes the light away, and any `light` (`null`, bright again, too) takes `daylight` away. A module's
  `stage.light` for a level wins over its `daylight`. The order is the region's light, the region's `daylight`, the level's light, the level's
  `daylight`, bright.
- **The cache.** The party's view counts a place by the light it has now, so a map with no `daylight` has the same signature text as
  before, whatever the hour. No state version changed: the flag and the setting are optional.
- **The event** is `lightBand { band }` with the band the clock ends in: `dusk`, `night`, `dawn` or `day` (not `bright`, `dim`, `dark`,
  since dawn and dusk are both dim and are said differently). It comes once for an action, however many bands it passed, and not for a clock that
  ends in the band it began in, nor for undo, a map edit or a change of the rule `night`. The log says "Dusk falls.", "Night falls.", "Dawn breaks." and
  "It is full day.", and a report may keep the line (`feedback.md`: the game's own words).
- **Who is told: a change from the spec.** The DM always; players only where they are sent some place lit by the hour, in view or
  remembered. Decision 14 said every player; but a line saying night fell, on a map whose only outdoor place is a yard they have not found, would tell them of the yard.
  The flag itself is never sent. Twins: `packages/server/test/twin-daylight.test.js`.
- **The stock maps.** The Old Road (`forest-road`) is flagged, the one map of the kinds Decision 14 names; `scripts/gen-maps.mjs` writes the flag
  where a level's or a room's light is `'daylight'`. The rest are indoors, underground or a keep. A game already on that map keeps the copy it has. The
  stock maps of W7 are to be flagged as they are made.
- **Modules.** A module's map may say `daylight` on a level or a region (`adventure.js`, `docs/adventures.md`). The Flooded Mill does not, and plays as before.
- **The DM's screen** has the choice in the editor's Level and Room tools and in Sight and light, with "Night outdoors" beside it.

## Build notes: after the first hosted hand play (#2187)

- **Names (Decisions 4 and 12).** A road is named by where it goes on the map it is drawn on: between two spots of one map by the pin ("to Highfort"), joining two places by the place ("to The port city") (`journeys.js` `spotOf`, `travel.js` `wayName`). Where a group or a character stands is
  named by the pin, for whoever has it, else by the place (`travel.js` `spotName`). A player is sent a pin only once told of it; the two names the engine sends are guarded there: the road scene's title (`journeys.js`) and a journey's `arrived` event (`view-events.js`).
- **What players do not know (Decision 12).** Nothing more is sent by itself. The set-out card and the journey card tell the DM "Your players don't know ... yet: they will only see that they travel", with a button that shows the pin (`atlasEdit { op: 'pin', do: 'show' }`).
  Shown on the way, the journey under way is sent from then on (`view-places.js` `routeList`), under the id its route keeps once travelled; a stopped journey left for another map still records it (`travel.js` `loadNode`).
- **The screens.** "Go in" has its own chips for those at the pin; `who` is sent only when one is off, with those at no pin and the dead at it (`travel.js` `goingIn`); a pin with no place behind it offers "Take the party to <map>" before the party is on the atlas; no way is offered to the spot where all stand;
  DM tools have a row "Atlas and travel" (the atlas, or the box where one is begun); the holding map is not announced; a scene ends above the die.

## Build notes: Teleport and Word of Recall (W8, #2207)

What was left of W8. Teleportation Circle is C4 of [rules-expansion.md](rules-expansion.md); Dimension Door's passenger is #1083 there.

- **Where it is.** `engine/teleports.js`: `planFar` (every refusal, before anything is spent) and `takeFar`, which moves them after the action, from `crossOver` (`engine/crossing.js`), as a portal's crossing is made. Between the
  two, `s.teleporting` holds who goes and what the dice were; it is empty between actions. `engine/knowing.js`: what creatures know of places. The arrival is `arrive` (the table goes along) or `placeIn` (it stays), a place nobody has
  visited takes its map from `ctx.nodeMap`, and a place gone stale is kept as left, all as for a portal.
- **The vocabulary (amendment).** The `teleport` step takes `node: true` (with `familiarity: 'chosen'`): the cast may name a place of the world, `cast { node, entry? | pin?, targets? }`, in the ids a player was given. And
  `teleport: 'sanctuary'` (Word of Recall, with a `bring`; no `see`, `blocked`, `familiarity` or `node`): `cast { targets? }` or `cast { designate: true }`. Passengers are `targets` and the step's `bring`, as #1083 has them, not `with`.
- **With no world** both are what they were: Teleport within the map by the familiarity the caster chooses, the rest by hand. So is a Teleport that names no place. A map in play that is no place of the world is refused, as for a portal.
- **What is known** is the table's: `s.world.familiar { [creature]: { [node]: 'described' | 'once' | 'casual' | 'very' } }`, `s.world.links`, `s.world.sanctuary`, `s.world.falsePlaces`. It is kept through a new pack but for places that
  pack lacks (the DM is told), goes with a creature that is removed, and is the DM's alone. **State version 38**: a saved game counts each of the party as having seen the place it is in once.
- **Familiarity (Decision 9, question 11).** The engine counts the party's arrivals: once, then more than once; only the DM says "very". A place **on the players' atlas counts as described** to any creature of the party, so the DM has nothing to
  set for a place they were told of (ruling: the least work). In order: a false destination, a circle whose sigil is known and is the entry gone to, a thing taken from there in the last 180 days, the level kept. With no entry named the caster
  aims for a circle there it knows. The DM may give `choice` with a cast, which comes before all of it; a player's `choice` is not read, and no event says which row was used.
- **The DM's word** is `atlasEdit { op: 'known', do: 'level' | 'false' | 'link' | 'sanctuary', ... }` (`engine/knowing.js` has the fields), not actions of their own as Decision 10 lists them: the atlas editor's action is the DM's already, with its
  label and its event. A linked object is named in the DM's words and need not be on the sheet (most are not). A pack cannot mark a place false yet.
- **Who goes.** Those named, within the spell's reach, of the party's side or bonded to the caster (Decision 9; wider than #1083's rule for a teleport within a map, which takes only the casting player's own). For anyone else, and for one that is
  down or incapacitated (as within a map), the player is told to ask the DM, whose casting is that word. Companions and mounts go with whom they belong to, wherever they stand, as on every arrival, and count toward the eight or the five.
- **Off Target, Similar Area** and twenty-one Mishaps in a row: nobody is moved. The DM is told the row, the miles and direction and, where the map above has a scale, the three pins nearest that spot, and sends them where they land. The players
  are told that it went astray and no more, the same words for each. The spec's "between places" (`s.journey.stopped: 'between'`) is not built.
- **In a fight** (the spec did not say): when nobody of the party who is up or dying stays behind, the fight ends (`ended`) and the table goes with them, the foes parked with the place. When some stay, those who go leave the order and stand
  at the place, and the fight goes on where it is; the table goes to them with `goTo` after. A foe the party sees leaves the same way and is told as `vanished`; one it does not know of is not taken out of a fight, and the DM is told.
- **On a journey** the whole party goes or nobody, and the journey is over.
- **Word of Recall.** A sanctuary is the spot the caster stood at (or its pin on a navigation map) when it cast the spell there with `designate`, or a place, entry or pin the DM set. They land on the nearest free cells to it, within the same map too, in a
  fight or not. Those set down beyond the arena of a fight leave its order, and it ends if nobody of the party who is up or dying stays in it (a Teleport to a space beyond the arena is refused, as Dimension Door is). With none, the slot is spent, nothing happens, and the DM is told.
- **What cannot be done there** (no map of the place, sixteen places kept, no room) is told to the DM alone, after the cast; they stay where they were, and the players are told that it has taken nobody anywhere yet and that the DM settles it.
- **The screen.** The cast's sheet asks where a Teleport goes (a space on this map, or a place by name, with its entries) and what a Word of Recall does, and who goes (everyone near who can, to begin with), for a Spell Scroll of either too. The DM's sheet also asks how well the caster knows the place, for that casting (`choice`; "As the table has it" to begin with); a player's does not. The line of what just happened to a hero says where they arrived, or what the casting came to (`why: 'teleport'` on those notes). There is no screen for `op: 'known'`.

## Build notes: what the road says (#2361)

- **A short way with a table is a journey (Decisions 1 and 6).** A way between two pins of one map of 8 hours or less is a step (`jump`), and a step rolls no table. A route whose table is rolled (`encounters.roll` set) is now offered as a journey however short (`travel.js` `rolls`); the engine already took one, and its rule is unchanged. "Go there" stays and says "no encounter checks" to the DM.
- **The table's form (Decision 13)** says how many checks the way gives at the usual pace (Normal, or the most the terrain allows), warns where it is none, and starts a new table at half the way where the way takes 4 hours or less.
- **The road has stopped (Decision 12, a change).** Players are now told that much: a view field `roadStopped`, sent whether or not they know the route, for the day's end, the DM's word and anything a check found, and shown on the road scene's head, the journey card and (aboard a vessel, where there is no road scene) the band over the map as "The journey has stopped. The DM is choosing what happens next." Never why, how many or what: foes, someone to meet and a check the DM rolls are the same bytes (`twin-travel-fight.test.js`). On the road `journey.stopped` says the same, so that the two together tell nothing more; off the road it is the day's end or the DM's word, as before. What this does tell, and did not before, is that a stretch ended early. `roadStopped` is not sent off the road for a fight. Aboard, a fight the DM calls after a check's stop takes it away only once players see something of it (a fight begins, a new foe is theirs to know) or they travel on (`journey.unshown`).
- **A pin's words and ways.** "Tap a pin to go there" is said only where there is a pin to go to (`travel.js` `homeTip`). "Take the party to <pin>" takes them to the pin tapped: `loadMap { node, pin }`. A pin's "Fight map at this pin" offers the ready maps as well; choosing one makes a place of it (with its near and far ends) under the map and binds the pin to it, as "Leads to" does, so it counts toward the places kept. A ready map's id is not stored on the pin: a saved world file holds only maps it carries.

## Build notes: a player's "Go there" (#2392)

- **Asked twice.** A player's "Go there" takes a second tap that says who goes and what time passes for the whole table (from a route they know: its own time, or "at least" Normal pace's time for its miles; where none says, that any time it takes passes). Player jumps stay allowed (Decision 4).
- **A way with a table.** A step rolls no check. Where a player's step goes along a route with an encounter table, the DM alone gets a By hand note: who went where, that no check was rolled, and that one Undo takes it back. What a player is sent is the same with the table and without (`twin-atlas-tables.test.js`).

## Build notes: vehicles that carry creatures (W11, #2365)

- **The data.** An object definition may say `carries: true`, with `deck` (a creature size: the deck is that size's footprint at the object's own cell, on either grid) and, for a boat, `floats: true`. A carrier blocks no movement. The game has a Cart and a Rowboat, both with a Large deck (ours, not SRD).
- **The action.** `setObject { object, to }`, the DM's alone (`engine/dm.js`; `engine/world.js` `driveObject`, `aboard`). No action cost, no distance limit, no collision damage. Every creature whose whole body is on the deck, at the deck's height, goes by the same step, a corpse too. It is refused, and nothing changes, when a deck cell would be off the map, on ground it cannot cross (or, floating, not on water), more than a step from level, cut by a wall, shared with a solid thing, another vehicle or a creature not aboard, or when a passenger in a fight would leave the arena. Only the destination is judged, not the way there.
- **In a fight.** Only a passenger carried in from outside the arena joins the order; a hidden one is left out and the DM is told. One already on the arena's ground and out of the order stays out.
- **Lasting areas.** As after a dismount: a passenger carried into one, or an area carried with a passenger onto others, goes off once, at the destination. The way there is not stepped (Spike Growth does nothing).
- **Off the deck.** A creature pushed or moved off is simply off it, and falls where nothing holds it. The deck has no height of its own, so a push off a cart on level ground is no fall (a push never carries a creature over a drop, as before).
- **Water.** A creature at the water's surface on a floating deck is not in the water (`space.js` `waterAt`).
- **What players are sent.** The vehicle's move is an `object` event (`verb: 'moved'`, `driven: true`) and each passenger's is `placed`, both filtered as any: a passenger they may not know of is not told (`twin-vehicles.test.js`).
- **On screen.** "Map, sight and light": the vehicle's row has "Move it"; the next tap on the map is where it goes. The deck is drawn as planks.

## Build notes: an ambush close by (#2367)

- `journeyFight` and `nodeAdd { site }` take **`close: true`**: the foes stand at most 30 feet from the first of the party in the marching order, whatever the encounter distance rolled (a nearer roll stands) and in place of the far end where none is rolled. The arena keeps its usual radius. Without `close`, Decision 7 is unchanged.
- The "Fight here" card asks "How far off they are" once foes are named: **Close, 30 feet** (chosen) or the distance as rolled (on a journey) or across the map. The SRD's encounter distance is the DM's to take with one tap.

## Build notes: the foes placed at the spot come along (#2405)

- `nodeAdd { node: { site: true } }` and `journeyFight` take **`take: [ids]`** (`takeOf`, `engine/travel.js`): creatures not of the party that stand on the place in play (a pin of a navigation map, the road of a journey). They are set down at the far end, or the encounter distance, as named foes are, and keep their id, name, Hit Points, conditions and whether they are hidden; who goes with one (a mount, its rider, a companion) comes too. They count toward `MOST_FOES`. Refused, with nothing changed: a bad id, one of the party or of its group, one that stands on another place, a dead one, more than 40. Aboard a vessel a fight on the deck takes nobody: they are there already. No state version changed.
- **Nobody taken along is lost.** The site keeps where each came from (`node.took`, the DM's; absent in an older save, which is as before: no state version). When the site is let go (left, `journeyResume` without `keep`, a teleport, `forgetPlace`) every living one still there goes back to that place, spot and pin as it is now; the dead, and the foes named for the fight, go with the site. A road the party has left keeps nobody: the DM is told by name. `keep` leaves them where they are.
- **A hidden one stays hidden.** It is set down after everything that is seen, so it moves no visible foe and gives no name a number (a named foe may then share a hidden one's name: the DM renames one). It shows no room, does not size the arena, and is left out of a fight that starts at the call, as a staged fight leaves another room's creatures out (`encounter.apart`); the DM shows it and brings it in. Where every foe is hidden no fight starts, and the DM is told.
- **A creature keeps to its pin (#2409).** `spawn` on a navigation map gives the creature the pin the party there stands at, when all of them stand at one; split, or at none, it has none. The chooser lists those at the fight's pin ticked, those at no pin unticked, and those of another pin not at all. The road and a scene map have no pins: all are ticked. What players are sent tells no pin but the party's. No state version changed: one added before this has no pin, and is listed unticked.
- A companion already dead at the spot stays where it lies when its master is taken (`takeOf`), and a rider on a living companion of a dead master is not offered: the engine would refuse it (#2409).

## Build notes: Fight here on the pin's own map (#2412)

- `enter` takes, from the DM, **`foes`, `take`, `hidden`, `start`, `close`** as `nodeAdd { site }` does (`foesOf`, `takeOf`, `placeFoes`): the same checks and limits. Without foes or creatures taken it is as before: nothing is placed and no fight starts. A player who sends any of the five is refused; so is any of them at a pin whose place is not a battle map. A place left long ago asks first (`stale`).
- The far end is the map's `far` entry or, where it has none or the party came in by it, the farthest cell from them.
- **Who is there already stays.** Nobody is moved. The arena is at least a hand-called fight's (radius 6) and holds the foes there that the party sees within that reach of anyone arriving or set down; as for a fight called by hand, one in a room not shown stays out until it is.
- **A hidden creature there** takes no cell and no name's number from one the players see (the DM is told if they share a cell), does not size the arena, and is left out of the fight, as one taken along is (#2405). A named foe may then share a hidden one's name.
- **The place is not thrown away** when the party leaves, so those taken along and the foes stay there. The card says "they stay there afterwards".
