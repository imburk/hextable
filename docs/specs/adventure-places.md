# Spec: a module's handouts, scenes and encounters, tied to places on its map

Status: draft by an agent, to be reviewed by the design owner. Issue #2022. P1 (the format, its checks and the order,
#2054), P2 (every row says where, Show on the map,
#2055), P3 (the Places part) and P4 (the marks) are built; see "Build notes". P5 is the lead's, in the owner's repo; P6 is not built. It adds to [adventure modules](adventure-module.md) (Decisions 2, 3 and 8) and changes none of its rules.

Style follows `adventure-module.md` and `turn-from-sheet.md`.

## What the owner asked

Isaac ran the Cliff Keep module alone on the live site on 20 December 2026 and read the Adventure box aloud as he met it
(request 5 of that rehearsal):

- "These things should be rooted in the map, and it should tell me where in the map they are."
- Of the handouts, read one after another from the list: "Tell me where it is." "I don't know when or where I'm supposed
  to do that." "It should say where they're located."
- Of the box as a whole: a list with no order and no place. He found the encounters only because the tab was pointed out
  to him ("that was not obvious").

So: a module's handouts, scenes, encounters and notes may name a place on its map. The Adventure box lists them by
place, in the order the party meets them, and says where each one is. A tap shows the place on the map. On the map the
DM sees a mark for each.

## Words used here

| Word | Means |
|---|---|
| **Place** | A spot on one map of a module: a region of the map, or one cell of one level. Not the *place* of `travel.md` (a whole map the party can be in); where the two could be confused this spec says "a place on the map". |
| **Item** | One encounter, scene, handout or note of a module. |
| **The DM's copy** | The module as the DM's screen holds it: the table server's `{t:"modules"}` and `{t:"module"}` frames, or solo the device's own store. Players are never sent it (`adventure-module.md`, Decision 8). |
| **Mark** | What the DM's screen draws on the map at a place that holds an item. |
| **The route** | The order the places of a module come in (Decision 3). |

## Where we are

What exists today, with the file and function so a builder can check.

| Piece | Today | Missing |
|---|---|---|
| **Notes** | `at: { map, region }`, required, a closed record (`adventure.js`, the `notes` part of `lintInner`). | A place that is one cell. |
| **Encounters** | `map` (required), `region` (optional); each creature's `at` is a cell `{ level, q, r }` or `{ region }` (`KEYS.encounter`, `KEYS.creature`). | Nothing: an encounter's place can be read from these. |
| **Handouts** | `id`, `title`, `text`, `asset` (`KEYS.handout`). No place. | Where it is found, and how. |
| **Scenes** | `id`, `title`, `image`, `present`, `notes`, `readAloud` (`KEYS.scene`). No place. | Where it happens; which handouts are handed over in it. |
| **Regions** | A map's `regions` list: `id`, `name`, `level`, `hexes`, `revealed`, `light` (`map.js`; `MAP_KEYS.region` in `adventure.js`). The list has an order: the order the author drew or wrote the rooms. | — |
| **The state** | Holds a module's *record* only (`emptyCampaign`, `freshRecord` in `engine/dm.js`: `staged`, `entered`, `opened`, `delta`). A handout or scene made from a module carries `from`, its campaign id (`handouts.js`, `scenes.js`). The module's text is not in the state. State version 35. | Nothing: see Decision 2. |
| **The Adventure box** | `packages/client/adventurepanel.js`, drawn into `#dm-adventure` on DM tools' Scenes and handouts screen. Parts: Here, Encounters, Scenes, Handouts, People, Maps, Next (`PART_ORDER`). **Here** lists the notes of the map in play, those whose region holds a party member first (`hereNotes`). **Go to** on a staged encounter selects one of its creatures and looks at it (`focus`). The entry card asks about a staged fight when the party walks into its region (`entering`, `askStep`). | Order; a place on every row; a way to look at a place that has no creature in it. |
| **The map** | The renderer looks at a creature (`focus(id)` in `render-three.js`); it has no call that looks at a cell. Labels over the map are page elements placed each frame (`#labels`, `labels.js`). Things name themselves under the pointer (#2023: `wallMarks`, the box app.js draws). | A look at a cell; marks. |
| **What players know** | `view.js` sends of `s.campaign` only each module's title and credits. `from` on handouts and scenes and `enc` on creatures are withheld (`view-fields.js`). `packages/server/test/twin-adventure.test.js` proves a module's contents change no byte a player is sent. | A twin test for the new fields. |

## Rules that bind this design

- **Everything goes through `apply()`**, and here nothing needs to: a place is the author's data, read from the DM's copy.
  This spec adds no action and no state.
- **The rules package is pure.** The format, its checks and the order of places are plain functions in `adventure.js`.
- **Players are sent only what their characters could know.** Where a handout is hidden is the DM's alone until the DM
  shows the handout, and after: the handout says nothing of where it was. See "Hidden information".
- **Only SRD 5.2.1 content in the repo.** The example is the invented *flooded mill*. Cliff Keep is the owner's private
  module; this spec gives its counts and shapes, none of its words.
- **Phones and tablets are first-class.** Every row and every mark is checked at 390 x 844 with touch.

## Decisions

### Decision 1: one way to name a place, on all four kinds

**Question.** How does an item say where it is?

**Options.** A: a region only, as notes do today. B: a region, or a cell of a level. C: also an object of the map (the
crate the slip is in).

**Choice: B.** A place is one of two closed records:

```
{ "map": "mill", "region": "cellar" }                    a room, a yard, a stretch of corridor
{ "map": "mill", "level": "ground", "q": 4, "r": 7 }     one cell: a desk, a crate, a statue
```

- **Notes**: `at` stays required and now takes either form.
- **Handouts**: `at`, optional. And `found`, optional: one line of at most 120 letters saying how the party comes by it
  ("In the desk drawer; a Search finds it"). It is for the DM, like a note's `dm`.
- **Scenes**: `at`, optional. And `handouts`, optional: the ids of up to 20 handouts handed over in the scene. A scene
  away from the map (a meeting before the party sets out) has no `at`; the handouts it lists are then "in the scene".
- **Encounters**: no new field. An encounter's place is its `region`, or else the place of its first creature (`at`, a
  cell or a region), on its `map`.

C is left out: an object's cell says the same thing, and the linter can check a cell today. A place that follows an
object when it is pushed is question 6.

**The checks** (`lintInner`). The map is a map of this module. A region is a region of that map. A level is a level of
that map; `q` and `r` are whole numbers; the level has a tile at that cell ("there is no floor at 4,7 on level
ground"). `found` is one line of plain text (the budget pass already refuses control characters and direction overrides
in every string; `found` is not one of the long texts, so a line break is refused too). A scene's `handouts` are handouts
of this module, none twice.

**What it tells the author.** The lint result gains `unplaced`: the handouts and scenes with no place and no scene that
lists them. It is advice, not a problem: the module is still accepted. `scripts/adventure.mjs` prints the list when it
assembles a module.

### Decision 2: no new format number, no new state, no migration

**The format.** Every new key is optional. `ADVENTURE_V` stays 1, as it did when A18 added a module's packs, starting
objects and clock: a module without the keys reads exactly as before. A build older than this one refuses a module that
uses them, by name (`handouts/ledger: "at" is not a field a module has here.`), because every record is closed. That is the
right answer from an old build, not a quiet drop.

**The hash.** A module that gains places has a new hash, so it is a new edition. A table that runs the old edition takes
the new one through `rebaseOnto`, which already carries progress and edits across editions. Nothing staged, opened or
edited is lost: no id changes.

**The state.** Nothing is added. A place is read from the DM's copy of the module; a handout the table made from a
module is tied back to it by `from`. The state version stays 35 and `migrate.js` is not touched. `PREP_FIELDS` (what the
DM may edit of an item at the table) is not widened: moving a place at the table is question 5.

**Why not put the place in the state** (on `state.handouts[]`, say)? It would be a new hidden field in every game, with a
migration, for something the module already says. The one case that needs it is a handout the DM writes at the table
with no module behind it; that is question 5 and stage P6.

### Decision 3: the order the party meets them is the route, and the route is the map's own

**Question.** Which order?

**Options.**
- A. The order of each section in the file (today): four lists, no place.
- B. A number the author gives each item. Two numbers to keep in step with the map; nothing checks them.
- C. **The map's order**: the start map first, and in each map its `regions` list as it stands.
- D. Walking distance from where the party starts, worked out through doors and stairs. It has no good answer for a
  locked door, a secret door or a stair that goes both ways, and it changes when the DM opens a wall.
- E. The order the table reveals regions. That is where the party has been, not where it goes next; it cannot order
  what is ahead.

**Choice: C, with an optional list to correct it.** An author already numbers rooms in the order a party walks them, and
writes or draws them in that order. Cliff Keep's 46 regions stand in its map exactly so: outside the gate, the gate
passage, the yard, and on down to the sea cave. No new data is needed for it.

Where a map's regions are not in walking order (a traced map, regions drawn as they came to mind), the module may say:

```
"route": [ { "map": "mill", "region": "yard" }, { "map": "mill", "region": "loft" }, { "map": "mill", "region": "cellar" } ]
```

`route` is a new optional section: at most 500 regions (a map's own cap), each a region of a map of this module, none
twice. Regions it leaves out follow, in the map's order.

**The order, exactly** (`byPlace`, below):

1. **Before the map.** The start's scene (`start.scene`) when it has no `at`, and the handouts it lists.
2. **The places of the start map**, then of each other map in the order `data.maps` holds them. Within a map: the
   regions named in `route`, in that order; then the rest in the order of the map's `regions` list. A cell belongs to
   the first region of its level that holds it. A cell in no region is a place of its own, after the regions of its
   level, by `q` then `r`.
3. **No place given.** Every other item with no place, in the file's order. The box says so in those words: an author
   who sees the heading knows what to add.

Within one place: notes, then encounters, then scenes, then handouts; each kind in the file's order. A handout is
listed once: at its `at`; else under the first scene that lists it; else in group 3.

**Two pure functions in `adventure.js`** (the client already imports `itemOf` from it):

```
whereOf(module, section, item, opts)   -> { map, level, region | null, cell | null } | { scene } | null
byPlace(module, record, opts)          -> [ { key, kind: 'before' | 'place' | 'none', map?, level?, region?, cell?,
                                              name, levelName, anchor: { level, q, r }, items: [ { section, id } ] } ]
```

`record` is the table's record of the module, so an item the DM took out (`prep`, `removed`) is left out, as `itemOf`
does. `opts.maps` is `{ [map id]: map document }` for maps the caller holds live: the desk passes `state.map` for the
map in play (`state.map.from`), so a region the DM redrew at the table is read as it now stands. A region that is gone
from the live map leaves its items in group 3 with the words "its room is not on the map now". `anchor` is where a mark
stands: for a region, the cell of the region nearest the middle of its cells; for a cell, that cell.

**What moves with play, and what does not.** The order never changes while the DM reads it. What changes is how each
place stands, worked out on the DM's screen from the DM's own state:

| A place is | When | The box shows it |
|---|---|---|
| **here** | someone of the party stands in the region (the rule `hereNotes` has), or within 2 cells of a cell that is in no region | open, at the top of the screen, marked "The party is here" |
| **ahead** | the region is not shown to the players yet (`revealed` is not true) | folded, in its place in the order |
| **behind** | shown, and nobody of the party is in it | folded; ticked when every item in it is used |

An item is used when: an encounter is `done` (`encounterState`), a handout has been shown to anyone (`state.handouts`,
found by `from`; solo, where there is nobody to show it to, has been made), a scene has been opened (the record's `opened`). A note is never "used". The first place that is ahead
is marked **Next**.

### Decision 4: the desk

**Every row says where.** In every part of the box, an encounter, scene, handout or note gets a second line: the place's
name and its level ("Cellar · Cellar level"), then for a handout its `found` words. An item in a scene says "In the
scene: At the mill gate". An item with no place says "No place given". This alone answers "it should say where they're
located", and it is stage P2.

**Show on the map.** Each placed row has one button, **Show on the map** (the encounter's **Go to** becomes this, and
still selects a staged creature when there is one). It sends nothing: it changes only what the DM's own screen looks
at. It lifts the floors above the place's level out of the way (what selecting a creature there does today, `setCeiling`),
turns the view to the place, and lights the region's cells or the one cell for two seconds. It is not the ping: a ping
is shown to players.

- **On a computer or a tablet on its side** (the drawer's `WIDE` rule, 900 px): DM tools stays open in its column and
  the view is moved so the place is in the part of the map the column does not cover (`clearMap`).
- **On a phone or a tablet upright**, where DM tools covers the map: DM tools closes, the place is shown, and a chip by
  the die reads "Back to Adventure". It reopens the box at the row the DM left. The chip goes when the DM taps it, opens
  any menu, or the party's next action plays.

If the place is on a map that is not the one in play, the button reads **Go there first** and is the existing
`stage { begin, map }` behind its usual ask; it does not move the party by surprise.

**By place.** The box's first part becomes **Places**, in place of **Here** (stage P3). It is the list of Decision 3:
one heading for each place, in route order, the place the party is in open and scrolled to, the rest folded to one line
("3. Loft · ahead · 1 fight, 1 handout"). Under an open heading are the place's items with the buttons they have today
(Read aloud, Stage, Start the fight, Open, Show to…, Edit). The parts by kind (Encounters, Scenes, Handouts, People)
stay, for the DM who wants every handout in one list (question 3). `partOpen` opens Places first when the module's map
is in play.

**On arrival.** The entry card the box already raises for a staged fight (`entering`) also names what else is in the
place the party just walked into and has not been used: "Found here: A torn ledger page" with **Show to…**, "A scene
here: …" with **Open**. One card for a place, asked once for each time the party comes in, and never while a fight is
on (`askStep`'s rules, unchanged). It is not a to-do card: the to-do tray (`todo.js`) is kept in the state and made by
the engine, and the engine does not hold the module.

**Sizes.** Every button 44 px high; no sideways scroll at 390 px; the folded line of a place is one line, cut with an
ellipsis, at any text size.

### Decision 5: the marks on the map

The DM's screen draws one mark at the `anchor` of every place of the map in play that holds an item.

- **What it is.** A small page element over the map, placed each frame like a creature's label: one symbol for each kind
  the place holds (note, fight, scene, handout, from `symbols.js`) and a count where a kind has more than one. A place
  that is behind and all used is drawn faint. The place the party is in is drawn lit.
- **Naming.** Under the pointer, or under a press of 400 ms on a touch screen (the #2023 box), a mark says its place and
  what is in it: "Cellar: The cellar (note), Rats in the cellar (not yet), A torn ledger page (not shown)".
- **A tap** opens the Adventure box at that place (Places, the heading open). A mark is a button, 44 px to the finger
  whatever its drawn size, so the tap never reaches the map and never walks a hero.
- **When it gives way.** A mark is never drawn over a creature's name (`labels.js`: a mark ranks below every name and
  pill). While a fight is on, an action is armed or the map editor is open, marks are drawn small and take no taps.
  Marks of a level lifted out of the way are not drawn, as its creatures are not.
- **The switch.** "Marks on the map", in the head of the Adventure box, kept on the device, on at first: one tap makes
  a screen shared with the table clean. Marks are never drawn in the players' look (`playersLook` in
  `render-three.js`: the map as players are shown it).
- **Things that hold something.** Where a cell place is the cell of a map object, the object's own name under the
  pointer gains, for the DM, what is there: "Crate · A torn ledger page is found here".

Marks are worked out by a pure `marksFor(byPlace's answer, state)` in `adventurepanel.js` and handed to the renderer
as plain data: `setPlaceMarks([{ key, level, q, r, symbols, words, faint, lit }])`.

### Decision 6: the private Cliff Keep module

The module (in the owner's private repo, never in this one) holds 1 map of 9 levels and 46 regions, 6 encounters, 3
scenes, 5 handouts and 27 notes.

- **Notes and encounters** are placed already: every note names a region, every encounter a region. They need no
  change, and its regions stand in walking order, so it needs no `route`.
- **Handouts.** One is handed over in the opening scene: that scene lists it (`handouts`). Four are found in rooms: each
  gets `at`, by region, or by cell where it is in one piece of furniture (the map has the object; its cell is the
  place), and a `found` line taken from what its room's note already says.
- **Scenes.** One happens outside the gate and one at the last room: each gets `at`, a region. One is away from the map
  and stays without a place; if it is not the start's scene it lists under "No place given", which is true.
- That is 4 places, 3 scene fields and 4 lines of words: a new edition of the module, made in the private repo by the
  lead after P1 is merged, checked with `node scripts/adventure.mjs`, and taken by the owner's table through the
  ordinary new-edition path. It is not an issue of this repo.

With that, the Places list of Cliff Keep has about 27 headings on one map; the owner's four questions of 20 December
each have a line that answers them.

## Hidden information

A place tells a player where to look. Nothing of it may reach one.

| New thing | Where it lives | Who is sent it |
|---|---|---|
| `at` on a handout, scene or note; `found`; a scene's `handouts`; `route` | The module file, so the DM's copy | The DM alone, in the frames that already carry the module (`{t:"modules"}`, `{t:"module"}`); solo, nobody |
| `unplaced` | The lint's answer | Whoever linted: the DM, or the author's script |
| The order, how a place stands, the marks, the arrival card | Worked out on the DM's screen | Nobody |
| Show on the map | The DM's own view | Nobody: no action is sent |

Nothing is added to the state, to a view, to a patch or to an event. The handout the table makes from a module's
handout is made by the `handout` action as today, from `title`, `text`, `asset` and `from`; `found` and `at` are not
among what the box sends (`handoutSteps`), and a test pins the keys it sends.

**The twin test** (`packages/server/test/twin-places.test.js`, in the form of `twin-adventure.test.js`). Two worlds get
a module with the same title and credits through the server's own path. In the hidden world every handout has `at` and
a `found` line holding a canary, a scene has `at` and lists a handout, a note is at a cell, and there is a `route`. In
the plain world the module has none of them. In both, the party walks into the marked region and out again, the DM
shows a handout to one player, opens the scene, stages an encounter and edits an item. Every player must be sent the
same bytes in both worlds: views, patches, events, errors, message counts, sequence numbers. The test asserts its hidden
case happened (the DM's frame of the hidden world holds the canary) and it fails without its guard: the builder shows
it red once by sending the module frame to a player, and says so in the pull request.

**The smoke pass** searches the other players' whole state and page for the canary `found` words and for a mark
(`.place-mark`): none.

## Build stages

Each stage is one pull request by one worker. Every one: the test files named, `npm run build`, `node
scripts/preflight.mjs` (with `--smoke` for a client stage), and for a client stage pictures at 1280 x 800 and at 390 x
844 with touch, looked at. P1 first; P2, P3 and P4 in that order (all three change `adventurepanel.js`).

**P1. The format, its checks and the order** (rules; medium).
- Files: `packages/rules/src/adventure.js`; `packages/rules/test/adventure.test.js`, `adventure-example.test.js`, a new
  `packages/rules/test/adventure-places.test.js`; `examples/adventures/flooded-mill/adventure.json` and
  `packages/rules/test/fixtures/adventure-flooded-mill.json` (the ledger page and the gate scene placed, one `found`
  line); `scripts/adventure.mjs` and `packages/rules/test/adventure-script.test.js` (the `unplaced` lines);
  `docs/adventures.md` (how an author places an item); a new `packages/server/test/twin-places.test.js`;
  `scripts/preflight-map.json` (the new tests against `adventure.js`); this spec's build notes.
- Build: `KEYS.handout` gains `at` and `found`, `KEYS.scene` gains `at` and `handouts`, the section `route`,
  `ADVENTURE_LIMITS.found` (120) and `route` (500); one `place()` check used by notes, handouts and scenes;
  `unplaced` on the lint result; `whereOf` and `byPlace`, exported. No engine file, no view file, no `migrate.js`.
- Tests: each new key accepted and each wrong form refused with its sentence (a map not in the module, a region not of
  the map, a level not of the map, a cell with no floor, `found` with a line break, a scene's handout not in the module
  or twice, a region twice in `route`); a module with none of the keys lints to the same answer as before (the fixture's
  golden); `byPlace` on the example, with and without `route`, with a cell in a region and one in none, an item the DM
  took out, a live map whose region is gone; the example still lints clean and its hash is re-recorded where a test
  pins it, with a comment saying why. The twin test of "Hidden information".
- Not checked by this stage: anything on the screen.

**P2. Every row says where, and Show on the map** (client; small to medium).
- Files: `packages/client/adventurepanel.js`, `adventurepanel.css`, `render-three.js`, `renderer.js`, `app.js`,
  `index.html` (the chip), `packages/client/test/adventurepanel.test.js`, `scripts/smoke/adventure.mjs`.
- Build: a pure `whereLine(place, item)` and the second line on the rows of Here, Encounters, Scenes and Handouts; the
  renderer's `lookAt({ level, q, r }, hexes)` (the view's goal and the two-second light; `EmptyRenderer` and the
  waiting renderer in `renderer.js` answer false and queue it, as they do `focus`); **Show on the map** and **Go there
  first**; the wide and the covered behaviour of Decision 4; the "Back to Adventure" chip. The button checks `busy()`
  first, as every control of the box does.
- Tests: `whereLine` for a region, a cell in a region, a cell in none, a scene, no place, a region gone; `handoutSteps`
  sends only `title`, `text`, `asset` and `from`. Smoke (`adventure`, wide and phone with touch): the ledger's row
  names its room; Show on the map leaves the box open on the wide screen and shows the chip on the phone; the chip
  brings the box back at that row; the other player's page has none of it.

**P3. The Places part** (client; medium).
- Files: `packages/client/adventurepanel.js`, `adventurepanel.css`, `packages/client/test/adventurepanel.test.js`,
  `scripts/smoke/adventure.mjs` (it opens the part `here` by name), `docs/specs/adventure-module.md` (one line in
  Decision 8: Here is now Places).
- Build: `PART_ORDER` with `places` for `here`; a pure `standing(state, alias, place)` (here, ahead, behind; used;
  next) and `placeRows(byPlace's answer, state)`; the folded line; the open place scrolled to when the box opens and
  when the party changes place, never while the DM's finger is on the list; the arrival card's new lines.
- Tests: `standing` and `placeRows` for the example through a walk (yard, cellar, loft), a fight done, a handout shown,
  a scene opened, a module with no places at all (one heading, "No place given", and the parts by kind as before).
  Smoke: the order of the headings is the route; walking a hero into the cellar opens Cellar and marks it; the arrival
  card names the ledger and Show to… shows it.

**P4. The marks** (client; medium).
- Files: `packages/client/adventurepanel.js`, `render-three.js`, `renderer.js`, `labels.js`, `app.js`, `symbols.js`,
  `style.css`, a new `packages/client/test/placemarks.test.js`, `packages/client/test/labels.test.js`,
  `scripts/smoke/adventure.mjs`.
- Build: `marksFor`, `setPlaceMarks`, the mark's place in `keepNames`, its words in the #2023 box, the tap, the switch,
  the small form in a fight and while aiming, nothing in `playersLook` or the editor, the object's extra words.
- Tests: `marksFor` (one mark for a place, symbols and counts, faint and lit, none for a level out of view or a map not
  in play, none with the switch off); a mark gives way to a name. Smoke at both sizes: the marks are there for the DM,
  a tap opens the place, a tap on a mark moves nobody, no mark in the players' look, no `.place-mark` on a player's
  page.

**P5. Cliff Keep placed** (private repo; small; the lead). Decision 6. After P1.

**P6. Not in this build** (needs the owner's yes to question 5). The DM drags a mark or places a handout of his own:
`prep` takes an `at` for a module's item, and a table-made handout may hold `at`. That is new state the players must not
see: a state version, a migration, the field classed `withheld` in `view-fields.js`, and a twin test of its own.

## Risks

- **Two meanings of "place".** `travel.md` and `places.js` mean a whole map. Code here says `where`, `byPlace` and
  `mark`, never a bare `places` module; the box's heading "Places" is the owner's word and stays.
- **A map whose regions are in no useful order.** The route is then wrong until the author writes `route`. The box
  still says where everything is; only the order is poor. `docs/adventures.md` tells authors to check the order.
- **The map changed at the table.** A region the DM deleted takes its mark with it; its items say so and fall to "No
  place given". A region redrawn keeps its id, so its items follow it.
- **Marks in the way.** 27 places on Cliff Keep, but on 9 levels, so a handful in view at once. They rank below every
  name, go small in a fight, and have a switch.
- **A screen the players can see.** A DM who shares his screen shows the marks. The switch hides them. The risk is
  named in `docs/adventures.md`.
- **An older build.** It refuses a module with the new keys, in a sentence that names the key. The live site runs one
  build, so this bites only someone who keeps an old copy.
- **A handout by cell in a thing that is pushed.** The place stays where the author wrote it. Question 6.
- **`adventurepanel.js` is 623 lines and three stages change it.** They run one after another, never side by side.

## Questions for the owner

Work proceeds on the default unless he says otherwise.

1. **The order.** The map's own room order, with an optional `route` list in the module to correct it. *Default: yes.*
   The other way is to work it out by walking distance from the start, which goes wrong at locked and secret doors.
2. **Should the list move as the party moves?** *Default: no.* The order stays put; the place the party is in opens and
   comes to the top of the screen; what is finished folds with a tick.
3. **Keep the lists by kind** (Encounters, Scenes, Handouts, People) beside Places? *Default: keep them, Places
   first.* If Places does the job at the table they can go in a later change.
4. **Marks on the map: on at first?** *Default: on, for the DM only, with a switch in the box.*
5. **Moving a place at the table, and a place for a handout you write yourself.** *Default: not in this build* (P6: it
   is new hidden state). Until then a place is changed in the module, and a table-made handout has none.
6. **A place that follows a thing** (the slip stays in its crate when the crate is pushed). *Default: no; a place is a
   room or a cell.* It can be added later as a third form without breaking a module.
7. **On arrival.** When the party walks into a room that holds a handout or a scene, the card that already asks about a
   staged fight names them too, once, never during a fight. *Default: yes.*
8. **Things that hold something** say so to the DM under the pointer ("Crate · … is found here"). *Default: yes, with
   the marks (P4).*

## Build notes

### P1: the format, its checks and the order (#2054)

Built as written: `handouts[].at` and `found`, `scenes[].at` and `handouts`, the section `route`, `notes[].at` by region
or cell, `ADVENTURE_LIMITS.found`, `route` and `sceneHandouts` (20), one place check, `unplaced`, `whereOf`, `byPlace`,
the example placed (gate scene in the yard, ledger page in the cellar with a `found` line). What was settled:

- **`unplaced`** is `[{ section, id }]`, scenes first, then handouts, each in file order. A scene with no `at` is listed
  even when it is the start's scene. `lint`, `read` and `build` print one line each: `handouts/ledger: no place given.`
- **`whereOf`** takes `opts.record` as well as `opts.maps`, so a scene the DM took out hands nothing over. `level: null`
  in its answer means the map no longer has that room (the region is gone or has no cells, or the level is gone). A cell
  in a region answers with both `region` and `cell`; its place in `byPlace` is the region's.
- **"The first scene that lists it"** is the first in the file, also when a later one is the start's scene.
- **`byPlace`**: `levelName` and `anchor` are `null` for `before` and `none`. A cell in no region is named "A spot at
  q,r". A level with loose cells and no region of its own comes after the map's regions. An item whose room is gone
  carries `why: 'its room is not on the map now'`. `anchor` is the region's cell nearest the mean of its cell centres
  (of two as near, the lower q, then r), in whatever grid the map is on.
- **A lean copy.** `rewriteAssets` leaves a handout with neither text nor picture out of the kept data (as before); it
  now takes that id out of every scene's `handouts` too, so the kept data still lints.
- **The twin test** (`twin-places.test.js`) was shown failing with the module frame sent to every approved member
  (`tables.js`, `addModuleTo`, the role test removed for one run): both players differed at `module.hash`.

### P2: every row says where, and Show on the map (#2055)

Built: `whereLine(place, item)` and `rowPlaces(state, alias, module, record)` in `adventurepanel.js`, the second line on
the rows of Here, Encounters, Scenes and Handouts, **Show on the map** and **Go there first**, the renderer's
`lookAt(at, hexes, rect)`, and the chip **Back to Adventure**. What was settled:

- **The line.** `Cellar · Cellar level`, then ` · ` and the `found` words. A handout a scene hands over reads
  `In the scene: At the mill gate`, and has the button when that scene is placed.
- **An open scene** covers the map, so Show on the map first does what the scene's own Map button does.
- **The lifted floors** stay lifted until another creature is selected, the map changes, the view is called back
  (Space, Go to active) or the party acts. A building nobody is in is opened when the place is inside it.
- **The usual ask** of Go there first did not exist (the Maps part's Go there sends at once), so the button asks by a
  second tap: "Tap again: the party goes there".
- **The chip** is in `#chips` beside the die; it also goes when the map or the table changes.

### P3 and P4: the Places part and the marks (#2022, one branch)

Built: `PART_ORDER` with `places` for `here`; `placeOpts`, `itemUsed`, `standing`, `placeRows`, `arrivals` and
`marksFor` in `adventurepanel.js`; the renderer's `setPlaceMarks` (and `onPlaceMark`, `onMarkHover`); a mark in
`keepNames` (`TIER.mark`, the answer's `marks`); the `note` and `scene` symbols and `MARK_SYMBOLS`; the switch. What was
settled:

- **How a place stands, where the table did not say.** A place on a map not in play is `behind` once the party has been
  on that map (the record's `entered`), else `ahead`. A cell in no room that the party is not within 2 cells of is
  `behind` once its fights, scenes and handouts are all used, else `ahead` (nothing in the state says a cell was shown).
  `here` reads the region a member stands in by the level he stands on (`regionAt`), not by the column alone.
- **Used and ticked.** A scene is used when its id is in the record's `opened`. A place is ticked when it holds at
  least one fight, scene or handout and all of them are used; a place of notes alone is never ticked. A mark is faint
  when its place is behind and ticked; lit when the party is there (then never faint).
- **The folded line** is `2. Cellar · ahead · 1 note, 1 fight, 1 handout`; a room whose name starts with the author's own number (`9. The Reading Room`, `R2 The Memory Floor`, as Cliff Keep's) shows his number alone; the groups before and after the map are not
  numbered and have no standing (`No place given · 1 scene, 1 handout`). A module with a single heading opens it.
- **The heading's fold** is the DM's until the party changes place: then the folds of that module are forgotten and the
  place the party is in is opened and scrolled to. The box opening is seen by a `ResizeObserver` on the box (it is drawn
  inside DM tools, hidden while the menu is shut).
- **The arrival card.** One card for a place: `entering`'s fight and `arrivals`' found lines share `placeKey`; Not yet
  puts the whole place away for that entry. A handout shown from the card leaves the card (it is used); the fight stays.
- **Marks.** Words are `Cellar: The cellar (note), Rats in the cellar (staged), A torn ledger page (not shown)`. A mark
  is drawn only where it meets no kept name, no drawn pill and none of a label's parts or bars; it takes nothing from
  any label. In the editor marks are drawn small and take no taps (Decision 5), not left out (the build list's word).
  A cell place's `found` words are added to a thing in that cell under the pointer ("Chest · A torn ledger page is
  found here"); a thing's `#2023` answer now carries its tag for this.
- **A bug found on the way.** The solo box never had its module: `readStore` opened a database named by an unset
  `alias`. It opens `hextable-modules`, the store `transport.js` keeps.
- **The smoke pass** (`adventure`, both sizes): Places in route order with the yard open; the ledger shown to Pia from
  the arrival card in the cellar, Cellar open and marked, its mark lit; three marks for the DM, a tap on one opens
  Places there and moves nobody, the switch takes them away and brings them back, none in the players' look, none on
  either player's page.

### The staged start takes the encounter's own (#2093, KT54)

A party at the great hall's doors, the hall not yet shown, and Start the fight from E2's card (past "Starting shows
the 6 hidden ones to the players") began a fight of the heroes alone. The rules now:

- **A staged start shows the rooms the encounter's own creatures stand in** (in the arena, on whatever level they are)
  before the fight starts, in the same action, and takes them in, revealing the hidden ones as every call does. The
  creatures of those rooms that are not the encounter's own come in by the room, as with the room already shown. A room
  of the module's list with none of the encounter's own in it is not shown. A hidden creature in those rooms that is not
  the encounter's own is the DM's: it stays hidden and out (in `apart`, neither named nor counted). `encounter.apart` is
  otherwise only for creatures that are neither the encounter's own nor of its rooms. A refused start shows nothing
  (engine `dm.js`, `showOwnRooms`). The card names the rooms it will show as well as the hidden ones ("Starting shows
  the 6 hidden ones and 4. Great hall to the players.", `startAsk`), and asks even with no hidden one when it shows a room.
- **Showing a room during a fight brings in the foes a module staged hidden there** (`enc`), as the DM's note at the
  call ("Show … and they join the fight at once") says, whether the DM shows the room or the party walks in. One the DM
  hid himself stays his own: one spawned hidden, and a staged one he hid again with Hide (`dmHid`, set by `reveal` with
  `hidden: true`, taken off when it is shown; withheld from players). One a staged fight left apart is offered, not
  joined, as before (engine `world.js`, `revealRegion`).
- **The two cards' buttons differ:** the foes' card says "Bring the 6 foes in" ("Bring the foe in" for one); the heroes'
  card under it names them, "Bring Sanator and Jed in".
