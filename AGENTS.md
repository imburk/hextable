# Working on Hextable as a coding agent
**Our mission is the DM experience; the DM's mission is the player's story.**

Layout last checked 2026-12-25; `packages/rules/test/guides.test.js` fails if a rules module is missing from it.

This file is for any AI coding agent (Claude, Gemini, Grok or another).
Read [docs/DESIGN.md](docs/DESIGN.md) before changing architecture and
[docs/ROADMAP.md](docs/ROADMAP.md) to see what is in scope right now. Agreed
designs are in [docs/specs](docs/specs); build to them.
The guides (AGENTS.md's layout, DESIGN, ROADMAP, the specs index) are tested by `packages/rules/test/guides.test.js`: a pull request that adds a rules module, changes a quoted content count, or adds a spec updates them, or the test fails.
What is wrong or missing is listed in [docs/DEBT.md](docs/DEBT.md). The
maintainer's working notes (hand-over, agent brief, session records) are kept
in a private repo, `imburk/hextable-ops`; you do not need them to take an issue.

## What this is

A browser-based 3D virtual tabletop for 5E-compatible play: free roaming until combat starts,
then a locked hex arena and turn-based play. SRD 5.2 rules are fully enforced
by the engine. Must work on PC, phone and tablet.

## Layout

- `packages/rules/src` — the rules engine. `apply(state, action, ctx)` is the
  only way game state changes. Also hex maths, seeded dice, monster AI, the
  starter scenario, views and patches. `effects.js` runs a spell's effect
  steps from its data on a stack kept in the game state. `modifiers.js`
  gathers what conditions, traits and lasting effects change about a roll
  or a number. `durations.js` keeps lasting effects, ends them, and handles
  Concentration. `zones.js` is areas that last (Moonbeam, Web) and what they
  do to a creature that enters them or starts or ends its turn there.
  `space.js` is where things can stand: levels, heights, surfaces. `map.js`
  is the map document: its format, its linter, its migration and its edits.
  `walls.js` works out what walls and doors block.
  `tablerules.js` is the one read of a table rule the content declares, and
  `carrying.js` what a hero carries against its size and Strength (Encumbrance).
  `materials.js` is the table rule for spell materials: what a hero needs to cast, and what is used up.
  The rest of `packages/rules/src`, one line each: `ai.js` (monster brain),
  `derive.js` (a character built from class and level), `forms.js` (Wild Shape
  and other forms), `gearnames.js` (the count written in a `gear` name, and which gear, weapon or armour of the pack it names; pure, imports nothing), `grid.js` (the geometry of hexes or squares behind one
  interface) and `hex.js` (hex maths), `handouts.js` (handouts and private
  notes, and the DM's own notebook), `history.js` (undo and redo), `hitchoices.js` (what a creature may choose after its attack hits: Divine Smite and its standing instructions), `hitpoints.js` (rolled hit points: the rolls kept on a sheet and the table's low-roll rule), `homebrew.js` (which creatures carry a
  homebrew monster), `imbue.js` (a weapon a spell or feature changes for a while: Shillelagh, Magic Weapon, Sacred Weapon; `armed` reads every attack record through it), `import-fgxml.js` and `import-uvtt.js` (Fantasy Grounds
  characters, Universal VTT maps), `characterfile.js` (the file a character travels in: its shape, its limits, reading and making one), `compat.js` (what an arriving character and a table differ in: the report, customs, the homebrew it carries, and the playing copy with its stand-ins), `lineage.js` (a travelling character's history: what one action writes down, the signed blocks and `verifyChain`; pure, no keys of its own; design `docs/specs/portable-characters.md`), `market.js` (shops: the market document and
  money), `mapgen.js` (a cave or a few built rooms made by rules from a seed, as a map document for the DM to correct; pure, its own dice), `migrate.js` (brings a saved game up to date), `modelpack.js` (a DM's own 3D models: the pack's manifest and GLB linters, the sheet of models one viewer may be told of, and the pack's hash; pure; `scripts/modelpack.mjs` checks and builds one; `docs/specs/model-packs.md`), `patch.js` (sending only
  what changed), `places.js` (a world's atlas as state: the place in play and
  parked ones), `reactions.js` (standing instructions and prompts), `rewards.js`
  (XP and loot), `rng.js` (seeded dice, and the tap through which an outside roller's face takes a drawn die's place), `scenario.js` (the starter valley),
  `scenes.js` (scenes with no map), `scores.js` (making ability scores),
  `summons.js` (summon blocks), `terrain.js` (what lasting spells do to the
  ground and air), `daylight.js` (the hour of the day: the one table of its bands, read by the light of an outdoor place and by the renderer's colour), `tides.js` (water that rises and falls: a water level as a reversible change of tiles, and the tides a fight's rounds move), `timeline.js` (trimming the timeline), `travelrules.js` (the SRD's travel numbers: pace, terrain, vessels, how long the way between two pins or a journey takes, and a day's food and water), `todo.js` (the DM's to-do tray: a card for each note the engine hands over), `view.js` (what each
  person at the table may know), `vision.js` (what the party sees and
  remembers), `weapons.js` (what a weapon attack may do) and `worldpack.js`
  (the DM's world pack: atlas, pins, routes), `known.js` (which places of a world players know, and their player ids),
  `adventure.js` (an adventure module's format and its checker) and `shopids.js` (the numbers players are
  given for shops).
  `view-fields.js` classifies every field of a party creature and every setting as sent, scrubbed or withheld; `view.js` builds a player's view from it
  and re-exports the modules beside it, which hold the rest of what a player may know (none imports `view.js`):
  `view-seen.js` (what a viewer may know of a creature: `classify`, the record of one only seen, the scrubbing helpers; the base the others build on),
  `view-places.js` (the places of a world as a player is told of them: the atlas, the party kept away, a player who watches),
  `view-map.js` (the map as players are sent it: revealed regions, walls, objects, and what the party remembers),
  `view-zones.js` (lasting effects and the zones among them as players are sent them),
  `view-shops.js` (the shops and shop areas shown to a viewer) and
  `view-events.js` (the events a viewer may see, redacted, and the waiting question an event quotes).
  `content/sizes.js` is the table of creature sizes. Design:
  `docs/specs/maps-and-objects.md`, whose build notes say what was settled.
- **Engine layout.** `engine.js` is the entry point: `apply()`, its
  validation order, dispatch, the `react` handler (it re-runs a waiting
  action; `roll` and `diceOk` do the same for a question for dice, docs/specs/outside-dice.md), history and `recall()`; it re-exports everything importers use,
  so import from `engine.js`, never from `engine/`. The handlers live in
  `packages/rules/src/engine/`, one module per domain, each exporting a
  `handlers` object that `engine.js` spreads into its table:
  - `movement.js` (move, dash, stand, disengage, follow, marching order; walking itself).
  - `attacks.js` (attack, act, dodge, reaction instructions, endTurn; Multiattack pools).
  - `casting.js` (cast, Metamagic, Counterspell, `moveZone` to roll a lasting area, teleport targets, endEffect).
  - `features.js` (secondWind, feature with Font of Magic and Wild Shape, use, check, search, hide).
  - `characters.js` (adding, editing, levelling, gear, attunement).
  - `rests.js` (rests, time, chronicle, rewards).
  - `dm.js` (DM tools, the map, light, settings, handouts, scenes).
  - `companions.js` (the DM's `bond`, a master's `command`, and a familiar's `dismiss` and `recall`; design `docs/specs/companions.md`).
  - `trade.js` (purses and shops: `market`, `openShop`, `shopEdit`, `showShop`, `revealGoods`, `closeShop`, `quote`, `buy`, `chipIn`, `sell`, `take`, the place rule; design `docs/specs/shops.md`, its money arithmetic in the pure `market.js` beside `engine.js`).
  - `travel.js` (the atlas's places: `enter`, `leave`, `jump` from pin to pin, `goTo`, parking; the sites a fight is fought on, `fightChoices` and placing foes, Decision 7; design `docs/specs/travel.md`).
  - `journeys.js` (a long route played as a stretch of time: `journey`, `journeyStep`, `journeyEnd`, `journeyFight`, `journeyResume`; pace, the travel day and its saves, vessels, encounter checks; design `docs/specs/travel.md`, Decisions 6 and 7; it sits on `travel.js` and `rests.js`).
  - `atlasedit.js` (the atlas editor's one action, `atlasEdit`: pins, routes, navigation maps and their scale drawn in the world's index, and what of it is kept when a world is loaded again; design `docs/specs/travel.md`, Decision 13; `travel.js` imports it, and the world file is written by `worldFile` in `worldpack.js`).
  - `legendary.js` (legendary actions: the window that opens between turns when a legendary creature could act, `legendary` with `skip` and `done`, `legendarySet`; design `docs/specs/legendary.md`).
  - `glyphs.js` (Glyph of Warding: inscribing a glyph, what sets it off, the Explosive Rune, breaking it; design `docs/specs/rules-expansion.md`, C3; it sits above `resolve.js` and below the handlers).
  - `crossing.js` (Teleportation Circle: the cast's portal, the crossing queued by a step into it and taken through after the action, closing it; design `docs/specs/rules-expansion.md`, C4).
  - `lamps.js` (lights a spell hangs in the air, Dancing Lights: the cast's places, the Bonus Action that moves them, the range they vanish beyond; design `docs/specs/rules-expansion.md`, "Build notes: Dancing Lights (#2295)").
  - `teleports.js` (Teleport and Word of Recall across the world: the cast's checks, who goes, and the arrival after the action, out of a fight too; design `docs/specs/travel.md`, Decision 9) and `knowing.js` (what a creature knows of the places of a world: familiarity, things taken from there, a sanctuary; the DM's `atlasEdit` with `op: 'known'`).
  - Split out of `resolve.js` (#1427):
    - `burden.js` (after every action: the `burden` event when a hero's load changes band, and the turn's feet; design `docs/specs/rules-expansion.md`, "Build notes: Encumbrance").
    - `encounter.js` (fights and turns: a hidden creature found by a reaction, the order of a round and stepping away, the end of a fight, strike first, Command and Confusion at the start of a turn).
    - `riding.js` (riding: a controlled mount's turn and order, and a rider who stays on or comes off).
    - `defences.js` (what a creature's features and spells do about a hit or damage it takes: Warding Bond, lessening, resisting, wards; and the Levitate and Meld into Stone steps).
    - `objectsteps.js` (the effect steps that work on map objects and tiles: ignite, damage, push, disintegrate, outline, overgrow).
    - `hitspells.js` (weapon damage rolls, a strike at a wall, and the choices after a hit).
    - `grapples.js` (grapples and holds: starting one, a condition that lasts only as long as it, and ending it).
    - `companionsteps.js` (a companion leaving the map, the summon step's parts, one familiar per master and the pocket dimension, corpses that rise).
    - `polymorph.js` (Polymorph: which forms a creature may take, where it fits, and the step).

  Under them, helpers used by more than one domain, in
  layers that import only downwards: `shared.js` (basics: `fail`, `ent`,
  `control`, dice, asking a player, and `rollFor`, which puts a roll to a creature whose controller rolls its own dice) ← `world.js` (moving and fitting,
  regions, objects, hidden creatures, areas and targets, marching) and
  `rolls.js` (healing, rolls, saves, conditions, checks) ← `sheets.js`
  (`makeEntity`, remaking a creature from its sheet) ← the pieces split out of `resolve.js`
  (`encounter.js`, `riding.js`, `objectsteps.js`, `hitspells.js` and `polymorph.js` import only the layers below;
  `defences.js` also imports `encounter.js`, `grapples.js` imports `riding.js`, and `companionsteps.js` imports
  `grapples.js` and `encounter.js`) ← `resolve.js` (damage,
  the attack roll, reactions, falls, pushes, teleports, the `KIT` lent to
  `effects.js`, and starting, turning and ending fights). There are no
  import cycles in `engine/`; the rules package has three older ones (two
  through `content/index.js`, one between `modifiers.js` and `sight.js`) that
  `packages/rules/test/imports.test.js` pins, and no new one may be added. Two actions must not share a name: the later spread would
  win silently.
- `packages/rules/src/content` — rules content. `srd52/` is a pack of data
  files; `schema.js` is the closed vocabulary they may use and the linter
  that enforces it; `shapes.js` states each homebrew kind's fields as data and makes its JSON Schema (`schemaOf`, `hb schema <kind>`), reading keys and types out of the linter; `index.js` loads packs. `registry.js` holds a table's own
  homebrew pack: `loadPack` checks one, `overlayOf` joins a table's packs,
  `using` lends them to the content lookups for one synchronous call
  (`docs/specs/homebrew.md`); `packs.js` is what a game says about the packs it needs and `reader.js` reads an entry back in plain words; `clarifications.js` is the spell card's own data file of what people look up (not SRD text, not rules, no engine code reads it; `lintClarifications` in `schema.js` checks it); `dryrun.js` casts a homebrew spell in a throw-away game. `npm run content` prints what is
  entered and at which tier.
- `packages/client` — the browser app: WebGL renderer, table UI, themes, and
  the transport that talks to either an in-tab engine (solo) or a server.
- `packages/server` — the table server: serves the built game and runs
  multiplayer tables over a WebSocket. Its README has the protocol.
- `scripts/build.mjs` copies the client and the rules into `dist/`, where the
  rules appear as `./shared`. Client code imports rules from `./shared/...`.

## How work is handed out

1. Work comes from GitHub issues. Take one issue. Do only what it asks.
2. Each issue lists the files it may touch. If the task seems to need a file
   outside that list, stop and say so in the issue instead of editing it.
3. One branch and one pull request per issue. Small PRs, one module at a time.
   Name the branch after the issue, for example `12-rate-limiting`.
4. Before opening the pull request, run `npm test` and `npm run build`. Both
   must pass. New behaviour needs a new test.
5. In the pull request, say what you changed, how you checked it, and what
   you did not check. Do not merge your own pull request.
6. If you are contributing from outside the project, your first pull request
   must carry the acceptance line of the contributor agreement in
   [CONTRIBUTING.md](CONTRIBUTING.md).

## Rules that do not bend

- **Everything goes through `apply()`.** The UI, the server, the monster AI and
  any future AI DM send actions and read events. Nothing else mutates state.
- **The server is authoritative.** It runs every action through `apply()`
  with the sender's role. Never trust client-computed outcomes.
- **The rules package is pure.** No rendering, no network, no I/O, no
  `Math.random`: dice come from the seed stored in game state, so any game
  replays exactly.
- **A rejected action changes nothing.** Validate before mutating.
- **The engine never pretends.** What it cannot apply by the rules it hands
  to the DM with a `manual` event. It does not approximate or skip quietly.
- **Presentation is swappable.** The renderer draws whatever state it is given;
  themes change styling only, never rules.

## Hard limits

- **No new dependencies, no bundler, no framework.** The project runs on
  Node's standard library and plain browser JavaScript ES modules on purpose,
  with no build tooling and no runtime dependencies. Do not add a dependency
  or a bundler without a reason written in the design doc. (TypeScript and
  Three.js were considered; see the design doc.)
- **Do not edit `packages/rules/src/engine.js` or `packages/server/src/tables.js`
  unless the issue names them.** Most parallel work collides there, and
  mistakes there are rule or security bugs.
- **Only SRD 5.2.1 content.** Nothing from other sourcebooks, and no invented
  stats presented as SRD.
- **Content is data, and it is checked.** Spells, monsters and characters are
  entries in a pack under `packages/rules/src/content`. Entries go in
  `packages/rules/src/content/srd52/` in the format `schema.js` enforces. Pack
  files hold no functions and no imports. Code implements mechanics; data uses
  them. A new effect step, hook, op or tag is an engine change with a spec
  amendment, never part of a content change. Do not add to the lists in
  `schema.js`; if an entry needs something the vocabulary lacks, enter it at
  the tier that is honest (`assist` or `manual`) and say what was missing in
  the pull request. Set `checked: true` only if you compared every number in
  the entry against the SRD 5.2.1 text, and say so in the pull request.
- **A feature that adds state players might not see lands with a `twin()` test.**
  Hidden creatures, unexplored regions, DM notes, parked places, hidden shop lines, homebrew
  monsters and the like: write one scenario in `packages/server/test/twin.js` form and give it
  the hidden thing. It runs the script in two worlds through the table server, and fails unless
  every player is sent the same bytes in both (views, patches, events, errors, message counts,
  sequence numbers). Examples are in `packages/server/test/twin-worlds.test.js`. If it finds
  a leak, do not hide it: file an issue and mark the test `todo` with its number.
- **Mobile is a first-class target.** Any UI change is checked at a phone-sized
  screen with touch, as well as on desktop.
- **No secrets in the repo.** There are none today; keep it that way.

## Running it

```
npm test     # rules and server tests, Node 22+ (Node's built-in runner)
npm start    # build, then serve at http://localhost:8080 with multiplayer
```

Before a pull request, `node scripts/preflight.mjs` picks the tests and smoke passes your change is known to trip (its map is `scripts/preflight-map.json`) and runs them with the cheap checks; `--list` only prints the picks, `--smoke` adds the smoke passes. It also fails any file you changed that is outside the `**Files:**` list of your issue (the issue comes from your branch's number or `--issue N`; `--no-scope` skips it).

Open two browser windows on that address to try a DM and a player together.

Every new mechanic lands with a test.
