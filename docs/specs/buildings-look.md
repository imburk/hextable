# How a building looks: walls, cut-aways and the grounds round it

Status: Draft (#2061); nothing built. Written after the owner's notes of 22 December 2026 on a private keep module (notes 1 to 3 and 11). Answers: how a building is drawn, one cut-away rule a player can predict, and the grounds outside a building. Build stages B1 to B6 at the end, one pull request each.

Read with [renderer.md](renderer.md) (Decision 1: floors are built from the map document) and [maps-and-objects.md](maps-and-objects.md) (walls are segments, the grid is derived from them). No private module's text, names or layout are in this spec; the keep is "the keep" below.

## What the owner saw, and what is true today

- **Note 1.** **"Cut-aways look like a creative choice and are inconsistent."** True. The cut-away (`floors.js` `cutaway`, `three-build.js` `cutSetFor`) works one wall **facet** at a time: a facet is lowered when the camera is on one side and there is floor on the other, and a facet seen within about 11 degrees of edge on (`edgeOn = 0.2`) is lowered if there is floor beside it at all. A wall traced along hex sides is a zigzag of facets at 60 degrees to each other, so as the camera turns, the facets of one wall flip between low and full height at different angles: one wall becomes a saw of high and low pieces. On top of that, #2032 and #2034 open every building at once when a hero is inside one, and an unexplored part is drawn as grey mist columns. Three rules interact; none of them is one a player could say aloud.
- **Note 2.** **"More visually stunning."** The keep is drawn with the same pieces as a dungeon: a flat colour per floor patch, walls as plain slabs with a post at every facet joint, a roof as one flat slab per hex column (the closed shell, #2034), and no ground beyond the last tile: the map stands in a dark void.
- **Note 3.** **"Is it this weird wall pattern? What is the plan for walls and hexes?"** The keep is **not** built of hex columns: its walls are already edge walls, line segments in feet (`map.walls`, 1958 of them on the keep). They were traced along hex sides, so every wall that does not run along a hex axis is a zigzag, and the renderer puts a post at each joint (`floors.js` `posts`). What *is* drawn as whole hex columns is (a) the closed shell (#2034): a roof slab and walls per column of the footprint, (b) the grey mist of an unexplored part, (c) stairs, entered as one raised tile per hex (`h: 2.5, 5, ...`), each drawn as a column. The map format already allows straight walls at any angle (`a`, `b` anywhere; a door may be traced with `seg`), and floors are clipped to them (Decision 1), so a straight wall gives a straight floor edge today. Nothing in the format needs to change for straight walls.

- **Note 11.** **"More grounds: a cliff top with the keep on it, the ocean below, some light animation."** Nothing beyond the map's tiles is drawn. Grass tiles exist only where the map has them; past them is the void colour and fog.

## Decision 1: walls stay segments; the keep's walls are straightened along the hex axes

**Rule.** A run of edge walls that zigzags along one of the three hex axes is replaced by one straight segment along the line through the middle of the zigzag. This keeps every step's barrier: on a hex grid a straight line half way between two rows of centres crosses every centre-to-centre line between the two rows and no line within a row, which is exactly the set of steps the zigzag blocked (`walls.js` `barriers` tests a step by the line between centres). The same holds for the other two axes by symmetry. A run that does **not** follow an axis (a wall at 90 degrees to a row, say) stays a zigzag in the rules; it may be drawn straight only where every hex keeps the side it had, which a tool can check and refuse.

**Cover can change (amended, #2067).** The barrier of every step is kept, but `sight.js` casts rays to a cell's corners to work out cover, and a ray that grazes a corner can cross the zigzag and miss the straight line, or the other way: B1 found 30 of 8190 pairs that differ in a test room. The straightened wall is then the rule, and the B2 tool reports how many pairs changed.

**How.** A pure function in `packages/rules/src/walls.js`, `straightRuns(walls)`, returns the straightened list and the ids it merged; a test proves it on every neighbour pair of a map (`barriers(before).blocked` equals `barriers(after).blocked` for move and sight, both directions, every level). It is offered as a map tool (the editor's "Straighten walls", and `node scripts/adventure.mjs straighten` for a module), never applied silently at load: the map document is what the DM wrote. Doors keep their `edge`; a door on a straightened run is drawn on the straight line (its `seg` is the straight line's piece between the door's two corners projected onto it), and the rules still read the door's own edge.

**Drawing.** With fewer, longer walls the posts are drawn only where two runs meet at an angle, and the wall top gets a coping strip (one slab a hair wider than the wall). A theme may give an outer wall a battlement (a row of merlons along the top of a wall with open air on one side): a pattern of boxes along the run, built once per run.

**Phone cost.** Lower than today. A straight run of 12 hexes is one slab instead of about 24 facets and 23 posts (two quads a side and a top instead of a slab per facet and a post per joint: roughly a twentieth of the triangles). Battlements add about 12 triangles per merlon; on a keep's outer walls (about 120 merlons) that is under 1,500 triangles, built once per wall change, drawn in the one wall mesh. No new draw calls.

**Not chosen.** (a) Drawing every wall straight in the renderer while the rules keep zigzags: a creature would be drawn standing in a wall where the two disagree. (b) Making the rules read the wall exactly as drawn and giving up on whole hexes: that is the square grid's half-cell problem again (`docs/specs/square-grid.md`), for no gain in play.

## Decision 2: one cut-away rule, by room and by run

**The rule, as a player would say it:** *"The walls of the room my hero is in, and every wall between the camera and that room, are cut down to knee height; every other wall stands full height. Turning the camera changes which side is cut only when it has turned past the middle between two sides."*

- **By room.** The room is the region of floor the selected creature stands on, bounded by walls and doors (`floors.js` already builds rooms as floor patches). Its own walls are low on the camera's half (the walls whose outward normal points toward the camera) and full on the far half, so the far walls frame the room.
- **Between.** A wall run of another room is low when it crosses the band from the camera's eye to the selected room's patch (the `occluders` test #2034 uses for creatures, run on the room's outline). Everything else stands at full height, roofs included.
- **By run, not by facet.** The cut is decided per straight run (Decision 1) or, for a zigzag that was not straightened, per chain of facets between two corners, using the chain's overall direction. A chain is cut or not as a whole: no saw.
- **Hysteresis.** A side changes only when the camera's yaw is more than 10 degrees past the angle where it would flip, so a small turn never flickers a wall.
- **Buildings.** Only the building the selected creature is in opens; the others stay closed (their shell). This replaces "once one is open every one is opened" (#2032), which the ceiling made necessary; with a cut by room the ceiling can stay per building.
- **Unexplored parts** stay mist (#2032, #2034), at knee height as now.

**Phone cost.** The cut set is recomputed when the selected creature changes room or the yaw crosses a hysteresis threshold, not each frame; on the keep that is about 200 runs against one room outline (under a millisecond). The wall mesh is rebuilt when the set changes, as it is now; fewer rebuilds than today because facets no longer flip one by one.

## Decision 3: grounds round a map are a backdrop, drawn from one optional field

**Format.** An optional map field, `backdrop`, presentation only (no rule reads it, players are sent it as they are sent the map's name): `{ land: { z, kind: 'grass' | 'rock' | 'sand' }, drop: { to, face: 'cliff' | 'slope' }, water: { z, kind: 'sea' | 'lake' }, sky: 'day' | 'clock' }`. Every part is optional. `land` extends the ground past the map's outer tiles at height `z` to the edge of the view; `drop` ends that land in a face down to `to` (a cliff) on the sides where the map's own tiles end at an edge marked open; `water` is a plane at `z`. `lintMap` checks it; a map without it is drawn as now. No state version change is needed, as the field is optional and old maps lack it; `migrate.js` gains nothing. Built in B5: the exact shape and its lint are in [maps-and-objects.md](maps-and-objects.md), "Amendment: a map's backdrop".

**Drawing.**
- **Land and cliff:** a ring mesh from the outline of the map's ground tiles outward (about 60 ft at a phone's view distance), and a rock face from that outline's open sides down to `drop.to`, broken into a few hundred quads with the value noise caves already use (`floors.js` `valueNoise`). Built once per map.
- **Sea:** one large plane with a vertex shader that moves a few low waves and a fragment shader that brightens their crests and fades to the fog colour; foam where it meets the cliff foot is a band of the same plane.
- **Sky and light:** the clear colour becomes a two-stop gradient on a full-screen quad drawn first; with `sky: 'clock'` it follows `lightAt(clock)` as the light does now. Slow cloud shadows are a texture-free noise term in the floor shader, moving a few feet a minute.

**Phone cost.** The renderer draws only when something changed (`dirty`), and a table with a model on it already redraws at 15 frames a second (`IDLE_MODEL_S`). Moving water and clouds make every frame a changed one, so they redraw at that same idle rate and no faster, stop while the page is hidden, and are off under a setting, "Moving scenery" (`on` by default on a computer, `off` when the quality governor has stepped down to its lowest pixel ratio). Geometry: the land ring and cliff about 3,000 triangles, the sea plane 4,096 (a 64 by 64 grid), the sky one quad: one draw call each, so three more draw calls in all. The shader cost is a few multiplies per vertex on the sea; the floor shader's cloud term is one noise lookup per pixel and is the one thing to measure on a mid phone before it is on by default.

## Decision 4: the keep itself

The private module needs nothing new from the game beyond B1 to B5: its author straightens its walls with the tool (B1), adds a `backdrop` (B5; the module checker must first list the field, see the amendment in [maps-and-objects.md](maps-and-objects.md)), and replaces stair columns with a traced ramp where he wants (a stair stays a run of raised tiles in the rules). These are module edits in the private repo, not game work.

A door that stands on a building's outer wall over a column with no floor of its own level (the floor beyond it is on another level, such as the head of a stair down) is drawn as a door into the open air. The map linter should say so: "A door opens onto no floor on its level; wall the far side or give it a floor." That is a warning in the map linter's advice list (`map.js` `mapWarnings`), built with B5 (#2067).

## Build stages

| Stage | What | Files | Done when |
|---|---|---|---|
| B1 | `straightRuns(walls)`: merge axis-aligned zigzag runs into straight segments; doors on them get a straight `seg` piece kept beside their `edge`; a test that `barriers` answers every neighbour pair the same before and after | `packages/rules/src/walls.js`, `packages/rules/test/walls.test.js` | The test passes on a generated map with zigzags along all three axes, a door on each, and a wall that must stay a zigzag |
| B2 | The tool: "Straighten walls" in the editor, and `straighten` in the module script | `packages/client/editor.js`, `scripts/adventure.mjs`, `scripts/smoke/editorbar.mjs` | A module straightened by the script lints and builds, every step's barrier is equal, and the number of cover pairs that changed is reported; the editor's button does the same on a phone and a computer |
| B3 | Drawing straight runs: posts only at corners, coping, a theme's battlements | `packages/client/three-build.js`, `packages/client/floors.js`, `packages/client/themes.js`, `packages/client/test/floors.test.js` | Screenshots of a straightened keep at 1280x800 and 390x844; no saw on any wall; frame time on the phone pass no worse than before |
| B4 | The cut-away rule of Decision 2: by room, by run, hysteresis, one open building | `packages/client/floors.js`, `packages/client/three-build.js`, `packages/client/render-three.js`, `packages/client/test/floors.test.js`, `scripts/smoke/walls.mjs` | A test turns the camera through 360 degrees round a room and finds each run changes state at most twice; the smoke pass walks a hero room to room |
| B5 | `backdrop` in the map format: lint, view, the spec amendment | `packages/rules/src/map.js`, `packages/rules/test/map.test.js`, `packages/rules/src/view-map.js`, `docs/specs/maps-and-objects.md` | A map with and without it lints; players are sent it; a bad one is refused with a sentence |
| B6 | Drawing the backdrop: land ring, cliff, sea, sky, the "Moving scenery" setting | `packages/client/grounds.js` (new), `packages/client/render-three.js`, `packages/client/settings.js` | Screenshots of the keep on its cliff at both sizes; with the setting off the page draws nothing while still; on the phone pass the frame time stays under the governor's step-down line |

B1 and B5 are rules-package work and can go in parallel; B3 needs B1, B4 is best after B3, B6 needs B5.

## Questions for the owner

1. Straighten only along the hex axes (rules unchanged), or also allow walls at other angles drawn straight where no hex changes side? The spec says axes first.
2. Battlements on every outer wall with open air on one side, or only where the map says so (a wall kind `parapet`)? A new wall kind is a format change.
3. "Moving scenery" on by default on phones? The spec says off at the lowest quality step only.
