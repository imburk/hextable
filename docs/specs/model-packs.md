# Spec: model packs

Status: draft by an agent, for the design owner. Issue #1826. Nothing is built; no code is written by this spec. Stages M1 to M3 below are the
first version (three small jobs), M4 is optional. Builds on [renderer](renderer.md) (Decision 4, R12), [homebrew](homebrew.md) (where a table's data
lives), [hidden information](hidden-information.md) and [adventure modules](adventure-module.md) (the zip).

The owner has 341 GLB models of his own (his notes: about 300 KB each, 400 KB at most; one 23-bone rig and seven clips, Idle, Walk, Run, Attack,
Cast, Hit, Die; four art styles of the same set, so about 85 files make one table's look). They are private: never in this repo, in a build or on
GitHub Pages. A **model pack** is the DM's own file that gives a table those models. The server and the players' browsers get them from the DM,
for the creatures on the table only. This spec is the "pack loaded from outside the repo" that `renderer.md` ("Where models come from") left for later.

## What is true today (all from the code)

- A theme carries one pack, `STARTER_MODELS` (`packages/client/themes.js`), eight shipped CC0 files in `assets/models/`, served from `dist/models/`
  (not `dist/assets/`, which the server keeps for a table's files: `scripts/build.mjs`). Its shape: `{ base, rigs, models, byId, byType, byClass }`.
  `modelFor(pack, e, typeOf)` in `packages/client/models.js` picks by the creature's `tpl`, then its type, then `look.model`, then class. **There is
  no `byObject` and no model for a map object**: `three-build.js` draws a door as a slab and any other object as a flat marker.
- `Models` (`models.js`) loads a file the first time a creature wants it, by URL through `GLTFLoader`, and keeps it until the theme changes. It never
  frees one. A failed load is quiet and the creature stays a pawn. A texture goes through an image element because the page's CSP is
  `connect-src 'self'; img-src 'self' data: blob:` (`packages/server/src/index.js`).
- `view-fields.js` sends `tpl`, `look`, `name`, `size` of every creature a viewer may see, and nothing of a hidden one. So a viewer's own view
  already says which creatures a model could be drawn for.
- Files for a table: `assets.js` and `assets-http.js` take PNG, JPEG and WebP only (5 MB a file, 50 MB and 200 files a table, 2 GiB on the server,
  `limits.js`). A player may fetch what `assetRefs(viewOf(table, member))` names, cached per table `seq` (`mayRead`); every refusal is one 404; the
  token travels in `X-Hextable-Token`, never in a URL. Modules (`adventure-http.js`) are a zip read whole in memory, 100 MB, with `modulezip.js`;
  that wrapper has `module.json`, `adventure.json` and `pictures/` hard-coded as the only entries (`roleOf`), 320 entries at most.
- `governor.js` steps pixel ratio and shadows only. `renderer.md` ("What is cut first", 7) says models beyond the nearest twelve become pawns;
  nothing in `render-three.js` or `governor.js` does that. R12's notes say frame cost of skinned models on a phone was never measured.

## Measurements (throw-away script over `assets/models/`)

| File | KB | Triangles | Vertices | Joints | Texture |
|---|---|---|---|---|---|
| KayKit Barbarian, Knight, Mage, Rogue | 342-409 | 5,800-7,562 | 5,328-6,422 | 23 | one 1024 x 1024 PNG inside, 13-15 KB |
| KayKit Skeleton Minion | 319 | 5,288 | 4,858 | 23 | one 1024 x 1024 PNG inside |
| Quaternius Blob Orc, Big Orc | 122, 433 | 2,296, 7,344 | 1,771, 4,412 | 4, 43 | one 1024 x 1024 atlas **outside** the file (`uri`) |

A 1024 x 1024 picture of 14 KB is 4 MiB decoded (5.3 MiB with mipmaps): the texture is about 93 % of a model's GPU cost (a hero's 6,000 vertices at
56 bytes are 0.34 MB). So **about 5.7 MB a model, and the phone's 64 MB texture budget (`renderer.md`, "Phones") holds about eleven**, which is
the same number as that table's twelve skinned creatures. The shipped heroes already break the 300 KB / 3,000-triangle starter rule of `renderer.md`
(340-410 KB, 5,300-7,600 triangles), so the limits below are not that rule.

## Decision 1: the pack file

A zip read by the vendored zip.js through `modulezip.js`, flat, lower-case names `[a-z0-9._-]`:

```
models.json     the manifest, at most 256 KB
<name>.glb      one file per model (and per shared rig)
```

```json
{ "format": "hextable-models", "v": 1, "id": "bestiary-kaykit", "name": "Bestiary, KayKit style", "version": 1,
  "defaults": { "clips": { "idle": "Idle", "walk": "Walk", "run": "Run", "attack": "Attack", "cast": "Cast", "hit": "Hit", "die": "Die" } },
  "rigs": { "medium": "rig-medium.glb" },
  "models": { "wolf": { "file": "wolf.glb", "scale": 1, "turn": 0, "height": 0 }, "chest": { "file": "chest.glb" } },
  "byId": { "wolf": "wolf", "dire-wolf": "wolf", "hb-isaac-gloom": "gloom", "gargoyle": ["gargoyle", "gargoyle-owl"] },
  "byType": { "beast": "wolf" }, "byName": { "Mira Vale": "mira" }, "byObject": { "chest": "chest" } }
```

- It is the shape of `STARTER_MODELS` (so `Models` and `clipFor` run it unchanged) plus: `defaults` (clips and speeds written once, not 341 times),
  `byName` (one character: the creature's name, compared lower-case, `kind: 'pc'` only; no state change, no new id), `byObject` (a map object's
  `def`, stage M4) and, per model, `scale`, `turn`, `height`. Many ids may name one model (the owner reuses a dragon for several).
- `byId` takes SRD ids and homebrew ids (`hb-<pack>-<id>`) alike; it is checked as text, never against content (a homebrew id may not be loaded).
- A line of `byId` may be a **list of 1 to 8 models** (#2423; no other table takes one): each creature takes one by its own id ("Several models for one monster", below).
- A model's `actions` (#2423): action id to clip name, 200 lines at most ("Named actions", below). A model's `deck` (#2423): feet, 0 to 10, read on a vehicle's model ("The height of a deck", below).
- `scale` (0.5 to 1.5, default 1) trims the fit of `fit()` in `models.js`; it never changes the footprint, picking or reach. This amends Decision 4's
  "the size wins": the fit still wins, the trim is inside it. `turn` is degrees (-180 to 180) added to the creature's heading, for a model that
  faces the other way. A map object's own `turn` (#2415, `maps-and-objects.md`) is added to it. `height` is feet (0 to 30) it floats above where it stands (the existing `lift` of a rider is another thing).
- Limits (one table in `modelpack.js`, `MODEL_LIMITS`). **Zip**: 450 entries (341 plus rigs and room), 200 MB, unpacked 200 MB (the owner's own 400 KB
  budget times 341 is 136 MB, plus half), a name of 100 bytes, as `ZIP_LIMITS`; the module's 320 entries and 100 MB cannot hold it.
  **One GLB**: 4 MB (ten times the largest shipped; the owner's are under 0.4 MB), 20,000 triangles (refused; above 8,000, more than any shipped
  model, the report says "heavy"), 128 joints (shipped most 43), 600 nodes, 64 meshes, 16 materials, 8 images of 2048 pixels a side at most, 64
  clips and 100,000 animation samples, and a GPU estimate (decoded images with mipmaps plus 56 bytes a vertex) of 24 MB, with a "heavy" report
  above 8 MB. **Manifest**: 450 models, ids of 80 characters, 20 clips. A model that fails is **left out and named**; the pack loads without it.

## Decision 2: where the pack lives

- **Solo**: in the DM's browser. A new IndexedDB `hextable-models` (as `localAssets()` in `assets.js` keeps pictures): a record per file by SHA-256
  and one for the manifest; `navigator.storage.persist()` asked on the first load, as the module store does. Read with `modulezip.js` (stage M1
  adds `kind: 'models'`: the same directory pass, ratio and time checks, its own entry roles and limits), one entry inflated at a time and
  checked, so the peak is one model plus the zip. The zip itself is not kept. The DM's panel shows the pack's name, its report (kept, left out and
  why, heavy ones) and Remove. The Models setting (`?models=off`, `hextable.models`) gets a control, since the owner's pack is heavier than the starter's.
- **Hosted**: the zip never goes to the server. The DM's browser holds the pack as above and sends two things over HTTP, from a live DM seat, on a new
  route family `/modelpack/<code>` (not `/models/`, which the static site owns):
  `PUT /modelpack/<code>` the manifest with each model's `sha256` added (one JSON, 256 KB), `GET /modelpack/<code>` (DM only) the manifest and which
  hashes the server holds, `PUT /modelpack/<code>/<sha>` one GLB, `DELETE /modelpack/<code>`, and `GET /modelpack/<code>/<sha>` for members (Decision 4).
  The server keeps them beside the table, as modules are kept (`createModuleFiles` in `adventure-http.js`): `DATA_DIR/<code>.models/manifest.json` and
  `<sha>.glb`, so archiving (`store.js` moves every `<code>.*`) and deleting a table take them, and `index.js` clears leftovers at start.
- **Which files the DM sends.** After each update the DM's browser takes its own sheet (Decision 4), which names every creature in the state,
  hidden ones too, and `PUT`s the files the server lacks, one or two at a time, from its own store. A creature added by the DM or the monster AI has
  its model on the server before it is shown, so there is no wait when it is revealed. A table uses about 30 files, 10 MB. Nobody but the DM can
  put a file; a `PUT` must name a hash that is in the stored manifest, and the body must hash to it.
- **Limits** (`limits.js`, same pattern and env names): 4 MB a file, 128 MB and 450 files a table, 1 GiB for the server's model files, its own upload
  rate (300 an hour for an address: the 30 per 10 minutes of `uploads` cannot send a session's models), the two at once per table of
  `tableUploadsAtOnce`, the body deadline and minimum rate of `uploadBodyMs` and `uploadMinBytesPerSec`. `backup.js` skips `*.models/*.glb` (the DM's pack
  is the original; the manifest is copied).
- **Saved table** (`POST /table-import`, `table-import.js`): `TOP_KEYS` gains `modelPack: { id, name, version, hash }`, **no files**. `hash` is SHA-256
  of the canonical manifest with the file hashes in it (`canonical` of `content/packs.js`). Opened elsewhere, the DM's panel says "saved with
  <name>; load it to see its models" and, on load, whether the hash is the same or another edition. It is never a refusal and the state is untouched:
  a model pack changes how a game looks, never its rules, so there is **no state field and no migration**. A solo game and its export do the same.
- **Adventure module**: carries no model. Optional, stage M4: `needs.models: [{ id, hash? }]` beside `needs.homebrew` (`adventure.js`, `KEYS.needs`), advisory,
  the report only says which pack the author used.

## Decision 3: safety (a DM's GLB is untrusted input for players' browsers)

One pure function, `lintGlb(bytes, limits)` in a new `packages/rules/src/modelpack.js`, run in three places: by the DM's browser on load (so a bad
file never leaves the machine), by the server on every `PUT` (authoritative; a refusal stores nothing, 422 with the sentence), and by **every
browser on the bytes it fetched, before `GLTFLoader.parse`** (the server may be somebody else's, and a file is checked once per load, in milliseconds).
It refuses, with a sentence:

- the header: `glTF`, version 2, the length field equals the bytes, a JSON chunk first (1 MB at most) then at most one BIN chunk, both 4-aligned, nothing after;
- JSON that does not parse, or has a field outside its own closed vocabulary where the loader would act on it;
- **any `uri`** in `buffers` or `images` (the shipped Big Orc has one for its atlas: ours, shipped, not subject; a pack file must embed it), `cameras`, `KHR_lights_punctual`,
  and in `extensionsRequired` anything but `KHR_mesh_quantization`, `KHR_texture_transform` and `KHR_materials_emissive_strength`; Draco, meshopt and
  KTX2/Basis (`GLTFLoader` here has no decoder; the file would fail late);
- accessors, buffer views, skins, animation samplers and images that point outside the BIN chunk, with a count or size that does not fit; counts over the limits above;
- an image that is not PNG, JPEG or WebP **by its bytes** (the `sniff` of `assets.js`), or whose header says more than 2048 x 2048. The decoded size is what a bomb abuses, and it is read from the header, not decoded;
- names (nodes, clips) over 64 characters or with control characters.

The server serves a file as `model/gltf-binary` with `x-content-type-options: nosniff`, `cross-origin-resource-policy: same-origin` and the sandbox CSP
of `assets-http.js`. Index values out of range are not checked: WebGL refuses such a draw itself. **Falling back**: a file refused when the pack
loads is not in the manifest, so resolution goes on to the theme's pack, then the pawn; a file refused at the server or in a browser, or that fails
to load, is a pawn for that creature, as a failed load is today (`Models.want`), and is not tried again that session. The zip is read by the
checks of `modulezip.js` (names, ratios, ZIP64, time); nothing in it is run.

## Decision 4: what players may learn

A pack's list must not tell players what the DM has prepared, and the manifest never leaves the server (only the DM's `GET`). So **the server decides,
per member, from that member's own view**, and the player's browser never sees the manifest, the pack's name, a file name, a model count or an id it
was not already sent:

- `sheetOf(manifest, view, typeOf)` (pure, `modelpack.js`) takes the viewer's view (`tables.viewOf`), runs the order of Decision 5 on each creature
  record **as the viewer has it** (`tpl`, `name`, `kind`, `form.block` as sent) and on each map object, and returns `{ models: [{ ref, scale, turn,
  height, clips, speeds, rig }], rigs: [ref], by: { entityId: index }, objects: { objectId: index } }`, where `ref` is the file's SHA-256. A hidden
  creature, one out of sight, or one the view scrubs is not in the view, so it is not in the sheet. What a sheet says of a creature is a function of what
  the viewer already knows of it (`tpl` already reaches players: DEBT T45 says the same of homebrew ids).
- The server sends `{ t: "models", ... }` to a connection after an `update`, only when its sheet differs from the last it sent (kept like `sent` in
  `tables.js`), and **outside the `seq` numbering** of updates, as `packs` and `modules` frames are, so a changed number is no signal. The DM is a member
  with a view of everything; a DM on a device without the pack is served the same way.
- `GET /modelpack/<code>/<ref>` answers a member 200 only if `ref` is in that member's current sheet (worked out once per `seq` and view, as `mayRead`
  does) or the member is the DM; every other case is the one 404 of `assets-http.js`. Pending members get nothing. The file is content-addressed, so
  `cache-control: private, max-age=31536000, immutable`. A phone fetches a model when its creature first comes into view and draws the pawn
  meanwhile (about 0.3 MB; no prefetch, because a prefetch is exactly a list).
- **Test** (`AGENTS.md`, "state players might not see"): `twin()` scenarios with a hidden creature that has a model of its own, and one that shares a
  model with a visible one; in each of alive, dead and gone. Every player must be sent the same bytes, the same `models` frames and the same 404s in both
  worlds, and the test fails without the per-view filter (try it). Another asserts a player's `GET` of the hidden creature's `ref` is the 404 of a missing file.

## Decision 5: how it meets `themes.js`, `models.js`, `assets.js` and the governor

- **Whose model wins.** The table's pack, as a whole, then the theme's pack, then the pawn. Within a pack the order is the existing one with `byName`
  first for a character (name, then `tpl`, then type, then `look.model`, then class); a creature in a form keeps the rule of `modelFor`: its form's
  monster only, never its own model. A DM who loaded a pack has chosen it; mixing the two packs by specificity would make a goblin a different art
  style from a wolf. A theme only ever changes colours, so changing theme does not change a model (`setTheme` today drops loaded models; the table's
  pack is kept in a second `Models` beside the theme's). `byObject` is new to both packs; `themes.js` has none, so an object has a model only from a table pack, else the flat marker.
- **`models.js`.** `Models` gets a `source(file) -> ArrayBuffer` (solo and a DM with the pack: IndexedDB; otherwise `fetch` with the token header) and
  parses with `GLTFLoader.parse`, after `lintGlb`; `modelFor` is given the sheet (`by[e.id]`) first. The renderer's `puppet()` in `render-three.js`
  applies `scale`, `turn` and `height`. `Models` frees a model that no creature uses, least recently used first, when the estimate of what it holds
  passes 48 MB on a phone and 192 MB on a desktop (three quarters of the `renderer.md` budgets of 64 and 256; the rest is terrain, atlas and shadows).
- **Governor.** A cap on creatures drawn as models, nearest to the camera's focus: 12 on a phone, 40 on a desktop (the `renderer.md` table; its cut 7 is
  built here). `shadowLevels` in `governor.js` gets one last step under the lowest pixel ratio that halves it. The beats and health bars are never cut.
- **Not changed**: `assets.js` (pictures only; model files have a store of their own), `view.js`, `view-fields.js`, the state, `themes.js` data, `apply()`.
  The pack is in no `state`, no undo patch and no event.

## Decision 6: open and closed hands, and what they hold (#2128)

Isaac, 24 December 2026. The page for whoever makes the models is [hands-and-held-items.md](../art/hands-and-held-items.md). Each hand of a figure is open or closed, left and
right separately: two shapes, no finger bones, no blend. A held item is fixed to the hand and moves with it.

### The hero's file

- Four more mesh nodes in the figure's GLB, these exact names, lower case: **`hand_open.l`, `hand_closed.l`, `hand_open.r`, `hand_closed.r`**. `.l` is the figure's own left. The name
  that counts is the **node's** (the object's name in Blender, not the mesh data's), once in the file: `hand_open.l.001` is not read.
- Each is skinned to the figure's one skeleton, as its other parts are, and uses the figure's own material and picture. The arm ends at the wrist: no other mesh holds a hand.
- Bones `handslot.l` and `handslot.r`, children of `hand.l` and `hand.r`, as in KayKit's Rig Medium. Clips move the bones and never name a hand mesh.
- All four are drawn in the file; the game shows one a side. The hidden two still count in the triangle and memory limits.
- A side with both shapes switches. **A side with one shape, or with the hand still part of the arm, uses it for open and closed alike** (Isaac, 24 December), and a held item is still fixed to its `handslot` bone.
  A figure with no such bone holds nothing. The starter pack has no item files, so its figures look as they did.

### The held items' files

- **Separate files**, one GLB for each item, in the same pack: one longsword serves every hero, and a hero's file does not grow with the weapon list. Any file name; no skeleton, no clips.
- Listed in `models` like any model (`file`, `scale`; `turn`, `height`, `clips` and `rig` are not used for one), and named by a new table, `byItem`:

```json
"models": { "sword-long": { "file": "longsword.glb" }, "shield-round": { "file": "shield.glb" }, "torch": { "file": "torch.glb" } },
"byItem": { "longsword": "sword-long", "shield": "shield-round", "torch": "torch" }
```

- The keys of `byItem`: a weapon's id in the game (`longsword`, `hand-crossbow`, `hb-<pack>-<id>`), `shield`, `torch`, `lamp`, `hooded-lantern` (hood up or down). A magic weapon may have its own
  line, `item-` and the magic item's id in the game (`item-sun-blade`); without one it is drawn as the weapon it is made from. (The key the engine gives a magic weapon in `e.hands`, `item-i1`, is only
  its place in that character's list; no line uses it.) An item with no line: the hand closes and nothing is drawn in it.
- **Where it sits.** The file's origin is the middle of the grip and goes on the `handslot` bone. Units are the figure file's own (a KayKit hero is 2.2 to 2.65 units tall); the item gets the
  hero's own size on the map and no other (`scale` trims one item). The grip is a cylinder of **1.8 cm radius** along Y; model `hand_closed` round that.

| Axis of the item's file | Points |
|---|---|
| +Y | out past the thumb: the blade, the head of a mace, the flame |
| +X | for a weapon, the way its edge faces (away from the palm's heel, towards the knuckles), as held in the right hand |
| +Z | out from the back of the hand: a Shield's painted face |

  Measured on the Knight with KayKit's rig: +Y and +Z point the same way for both hands, +X does not (in the left hand it points to the heel). So the game turns a weapon half round its Y axis in the left
  hand, and never a Shield. Make every weapon as for the right hand and the Shield as for the left. In glTF +Y is up; Blender's exporter turns its own Z into it, so there the blade stands along Z.

### Which hand holds what

`e.hands` is a list of at most two weapons and says nothing of left and right; the rules do not need it and the state does not change. The renderer decides, by one pure rule:

1. A Shield (`e.shield`) is in the left hand.
2. A weapon stays in the hand it was drawn in for as long as it is held. A new one goes to the right hand if that is free of weapons, else the left. A creature seen for the first time: the first of the
   list right, the second left. A weapon in the left hand moves to the right, if that is free, when a Shield is taken up.
3. A lit Torch, Lamp or Lantern goes to the left hand if it is free, else the right; with both in use it is not drawn.
4. A Two-Handed weapon is in the right hand alone and the left is open (`hands.md`, Decision 2: holding one costs one hand). A hand that grapples is open.

A hand is closed when it holds one of these and open when it does not. A creature in another form holds nothing. Being the renderer's own, the side is not saved: after a reload rule 2 starts again.

### What players learn

Nothing new. The rule reads only the creature's record as this viewer has it, and only one that has `hands`, which players are sent for the party's creatures alone (`hands.md`, Decision 10). Any other
figure stands with open, empty hands on a player's screen, whatever it holds, and so it does on a DM's screen that looks as the players do. The DM's own screen shows what a foe built from a sheet holds. The sheet a player is sent (Decision 4)
gains `items: { key: index }`, made from that player's own view: what the party's creatures carry, so a weapon drawn is there at once, and never a file only a foe's weapon needs. A `twin()` test holds it.

### Build notes (#2128)

- **Measured on the four KayKit heroes, from the `handslot` bone, along its axes** (the figures are 2.2 to 2.65 units tall): the fist is 23 to 26 cm along Y (12 to 13 cm each way), 17 to 19 cm along X, and
  reaches **16 cm (the Rogue 18 cm) along +Z** and 6 cm along -Z. So a **Shield's board must stand at least 19 cm out along +Z** from the grip, or the fist comes through its painted face; a grip shorter
  than 26 cm is wholly inside the fist; and a guard or a blade that begins nearer than 13 cm is partly hidden. The 1.8 cm radius is as asked; a KayKit fist is solid, so any thin grip looks held.
- **Clips.** A clip may turn a `handslot` bone, and may not move it: KayKit's Death_A slides both bones out of the hands (46 cm and 29 cm), as if what was held flew off. The loader leaves the
  `handslot` bones' translation tracks out (`models.js`, `SLOT_MOVES`), so an item stays in the fist in every clip.
- **Which way round.** Only a Shield is made for the left hand. A light in the left hand is turned half round, as a weapon is.
- **Size.** An item's metre is the figure's own unit, also when the figure's bones are under a scale (`Puppet.slotScale`).
- `handslots.js` is fetched when the first model is drawn. The table's items are held by the theme's figures too, so a pack of items alone works with the shipped heroes.
- **The sheet.** `items` is there only when there is one, and `sheetOf(..., { foes })` is true for the DM's own screen alone; left out it is the players' answer, the party's side only. The DM's upload loop
  (`app.js`) asks with it left out, so a file only a foe's weapon needs is not put on the server: a DM on a second device, without the pack, sees that foe's fist empty.
- **Hosted tables.** The `models` frame (`tables.js`, `tellModels`) carries `items` when the sheet has it, and no key when it has none, so a pack with no items sends the frame it always did.

### Weapon attacks (#2208)

- **The manifest.** `attacks` (the pack's, and a model's own, whose lines win): weapon id or `unarmed-strike` to a clip name or `{ one, two?, thrown? }`, 200 lines at most. A model's `moves` names a line of `rigs`
  with more clips; `phone: { attack }` is a phone's one clip. The pack's `phoneItem` names a model. A pack without these keys has the same hash, sheet and frame as before. A `moves` file that is refused leaves its
  model without it (`packReport`'s `noMoves`).
- **The event.** `attack` carries `weapon` (the record's weapon, so a magic weapon is the one it is made from; `unarmed-strike`) and `use` (`one`, `two`, `thrown`). A spell attack and a stat block's attack carry neither.
  **A viewer who does not hold the attacker's record** is sent them only where the attack's name already says the weapon (it holds the rules' own name of it, or is Unarmed Strike): `Longsword +1` yes, `Sun Blade` and any
  homebrew weapon no (`view-events.js`, `weaponTold`). The client reads a stat block's weapon from the attack's name (`weaponNamed`): a Skeleton's `Shortbow` plays `Bow`, and nothing more is sent for it.
- **The sheet.** A model's line gains `attacks` (merged), `moves` (an index in `rigs`) and `phone`, each only when there is one. A player's `attacks` has the rules' own weapons, `unarmed-strike` and what the party carries, so a
  line for a homebrew weapon only a foe holds is not told. `phoneItem` travels as `items['*']`, so the `models` frame needs no new key; it is there when a creature whose hands are told carries a weapon.
- **Drawing.** `strikeOf` (modelpack.js): a model with none of the three keys plays `shoot` or `attack` as before. On a PC the weapon's line, else the closest move by `ATTACK_MOVES`, else `attack`. A phone reads no line of `attacks`: an attack at a far target (more than one space away) is the model's `shoot` beat (its `shoot` clip, else `attack`) with what flies for it, as on a model
  with none of these keys, and `phone.attack` does not decide it; a near one plays `phone.attack`, else `attack` (#2424). It puts `items['*']` in a hand for any weapon and never asks for a `moves` file. A PC asks for `moves` after the model is drawn; until it has come the closest clip of the model's own plays.
- **The checker** lists, for each figure, the moves its lines ask for that it lacks and what plays instead, and a `phone.attack` that is not in its main file.

### Named actions (#2423)

- **The line.** `"actions": { "claw": "Claw", "poison-breath": "Breath" }` on a model. The key is the action's id in the stat block. The checker **warns**, and never refuses, where no creature that `byId` gives the model
  has that id (`actionWarnings`; a model that serves a homebrew creature, or none by `byId`, is not judged), and lists the clips its lines ask for that the figure lacks.
- **The order** (`strikeOf`): for an attack, the line of `attacks` for the weapon it names, then `actions`, then the `'*'` of `attacks` (for an attack that names no weapon), then as without lines. A clip the figure lacks is
  replaced by the closest move (`ATTACK_MOVES`); where there is none the line is passed over. On a phone no line of `actions` picks the clip either: an attack is as for `attacks` (far: `shoot`; near: `phone.attack`, else `attack`), and an `act` plays `phone.attack`, else `attack`.
- **Which events carry an action to a player.** Two, and both by its **name**, never its id: `attack` (`actor`, `target`, `name`), one for each attack roll of an action; and `act` (`actor`, `name`, `hexes`, `targets`), for an
  action whose first step is no attack roll (a breath, a gaze, a Constrict). An event of a creature the party does not know of is not sent at all, so nothing plays; `legendary` names the option and the `attack` or `act` that
  follows plays it; `std` (Multiattack) plays nothing. No engine or view change was made. The client reads the id from the name on every screen, the DM's too (`actionNamed`: lower case, apostrophes dropped, the rest hyphens),
  which is every SRD monster action's id (a test holds it). A homebrew action whose id is not its name so written is keyed by its name so written.
- **A save.** An `act` plays its clip only where the model has its line (before this nothing played for an `act`). With a `hit` time the numbers wait for the blow, and an action with no area then has a beat (`timeline.js`);
  with none, an action with no area starts its clip and what follows is not delayed.
- **What a player is told.** The sheet's `actions`: the DM all of them; a player the ids of the SRD monsters' actions and of the party creatures' own. So a line for a homebrew foe's own action is not in a player's sheet, and
  that player's screen plays the plain attack for it while the DM's plays the line.

### Several models for one monster (#2423)

The model of a list is the one at `n % length`, where `n` is the number the creature's id ends in (`m5`, `m6`, `m7`: creatures made together take the list in turn); an id with no number is summed. It is the same on every
screen and after a reload, and nothing is added to the state. The sheet names only the model picked, so a player learns neither what else the list holds nor how many (a twin test and a sheet test). A model that fails to load
leaves its list (`packReport`), which changes which model some creatures take. **A DM picking by hand is not built.** It needs: a field on the creature (which model of its list), an action for the DM to set it and a
migration-free default of none; the field sent to players with the creature only as the sheet needs it (the server reads the players' view); `sheetOf` reading it before the id; and a control on the creature's card that
names the list's models, which only a browser that holds the pack (or the DM's `GET` of the list) can draw.

### The height of a deck (#2423)

`"deck": 0.7` on the model of a vehicle (an object that `carries`: a cart, a rowboat): every screen that draws the vehicle **as that model** draws each creature aboard it that many feet higher, a rider on a mount aboard too.
Aboard is the rules' answer (the whole body on the deck's cells at its height); a creature walking is lifted while the cell it is drawn over is a deck cell. Drawing only. A screen that shows the marker instead (a phone
whose creatures hold its whole share, or Models off) lifts nobody: its planks are on the floor. The feet are the table's, not multiplied by the model's `scale`.

### Stances and hands (#2212)

The rest of the body follows the weapon. It is drawing only: the rules and the state do not change.

- **Fists.** While a clip named `BigSlash`, `BigSmash`, `Spear`, `Sweep`, `Staff`, `Bow`, `Crossbow`, `Blowgun` or `Punch` plays, the left hand is closed whatever it holds; in `Punch` both are (`models.js`, `FISTS`). After the clip
  each hand is as before. It goes by the clip's own name, on a phone too.
- **`stances`** is a table on a model: `{ long?, longShield?, one?, two? }`, each `{ idle?, walk?, run?, except? }`, the clips from the model's file or its `moves` file. The line (`handslots.js`, `stanceOf`): a weapon in each hand
  `two`; a spear or trident with a Shield `longShield`; a quarterstaff, glaive, halberd, spear, trident, pike, lance, bow, light or heavy crossbow, musket, greatsword, greataxe, greatclub or maul `long`; any other weapon
  (a hand crossbow too), or bare hands, `one`. `except` is a list of weapon ids (the weapon a magic one is made from) that keep the ordinary clips; on `two` either hand's weapon counts. A model with no `longShield` line uses its `long` line, and one
  with no `two` line its `one` line, `except` and all. Any other missing line, a missing beat (also in a line that is there: it takes nothing from another line) and a clip
  the figure does not have (yet) play the ordinary clip. A phone keeps the ordinary three. A figure whose hands a viewer
  is not told of (`sidesOf` answers null) keeps the ordinary clips.
- **`"*"`** in a model's own `attacks` (never the pack's) is the line for an attack that names no weapon: a stat block's "Slam". A spell attack roll names none either, and so does a weapon a viewer is not told of
  (a foe's "Sun Blade"), so those play it too.
- **The swing.** While an attack's clip plays, the weapon the event names is in the right hand (`swingSides`): one not held (drawn, thrown, or a table that does not hold attacks to the hands) is shown there, and what it
  replaces is not; a two-handed use empties the left hand of a weapon. A second weapon that was in the left hand before the attack stays where it is. Afterwards the hands are as the state says. A screen told of a creature's
  hands asks for the files of every weapon it carries ahead (`Models.ahead`), so a drawn one is not late.
- **The sheet** carries a model's `stances` as written, with `except` cut to the weapons a viewer's `attacks` may name. **The checker** lists the stance clips each figure lacks and what plays instead.

## Build notes (#2245: hit and release times, point 5 of the weapon attacks)

- **The format.** `times`, an optional key of the manifest and of a model: `{ "<clip name>": { "hit"?: s, "release"?: s } }`, seconds from the start of the clip at normal speed, 0 to 10 (`timeSeconds`), at least one of the two, 200 lines at most. A model's line for a clip replaces the pack's whole line. The checker (`scripts/modelpack.mjs`) counts the clips that have times and names those no file holds. A pack without `times` has the same hash, sheet and playback as before.
- **The sheet.** A model's line has `times` for the clips that line already names for an attack: `clips.attack`, `clips.shoot`, `phone.attack` and the moves of its `attacks`. So a time adds no clip name a viewer did not have. A figure that plays a closest move it was not asked for by name (`ATTACK_MOVES`) has no time for it unless the line names it too: that attack plays as without times.
- **What flies** (`fliesOf`): the weapon itself when the use is `thrown`; an arrow (bows), a bolt (crossbows), a stone (sling), a needle (blowgun) or a bullet (musket, pistol). A spell attack and an unknown name send nothing. It flies only if the clip has a `release`; the flight takes 0.08 s and 0.03 s a space, 0.45 s at most. The number then comes on arrival, else at `hit`. Nothing is past the end of the clip.
- **The timeline.** `timesOf(ev, state)` (the renderer's `attackTimes`, from the figure that is drawn) gives `{ land, len }`. What follows the attack plays at `land`, and "Miss", "Critical!" and the critical shake wait as long. The slot is never shorter than before (a swing is not cut sooner) and never longer than the clip unless it already was.
- **When times are not used** (the update plays exactly as before): reduced motion, pace `instant`, speed 2, a backlog that is being caught up, or an update that would not fit the 3 s limit with them (several attacks in one update). A skip, an undo or an urgent update shows every waiting number at once and puts away what is in the air. `timesOf` is given the positions as of the attack, not the update's last ones (an Opportunity Attack comes before the walk it answers).
- **Drawing.** A thrown weapon is the held model itself, taken off the hand (`Puppet.take`) and drawn in the air; the hand is empty until the clip ends. A spear, javelin, trident or dart goes point first, anything else turns end over end. Arrows and the rest are shapes made in code (`makeShot`), not pack models; so is a thrown thing no hand model is told for (a pawn's, a foe's on a player's screen). They leave the right-hand bone. A figure drawn as a pawn or a shape has no times.
- **Sound:** the game has no attack sound, so there is nothing to time.
- **Phones** play their one plain attack, with that clip's times; nothing flies unless that clip has a `release`.

## Build notes (#2251: the shape in use, point 6 of the weapon attacks)

A held item is one stiff shape, so a flail's chain, a whip, a sling and a bow's string have a second shape for the swing.

- **The format.** An item's entry in `models` (one a `byItem` line names) may have `"inUse": "<model id>"`, another model of the pack: `"flail": { "file": "flail.glb", "inUse": "flail-in-use" }`. The shape is an item file like any other (same origin and axes, its own `scale`). The checker refuses a name the pack does not have, a shape with an `inUse` of its own, `inUse` on a model no `byItem` line names, and a shape that is a creature's or a thing's model (named by a `by...` table, or with a `rig` or `moves`). A shape that is left out (a refused or missing file) leaves the item without it (`packReport`'s `noUse`; the checker script says so). A pack without `inUse` has the same hash, sheet and playback as before.
- **The sheet.** The item's line gains `inUse`, the index of the shape in `models`, only where the item is in this viewer's `items`. So a player is never sent a shape without its item, and the server's file permission follows from `sheet.models` as before. The shape counts in the same limits as any model.
- **Drawing.** While the swing plays, the hand that swings the weapon the event names (`handslots.js`, `swingHand`) holds the shape; the ordinary one while its file has not come. It goes back when the clip ends, when the clip is broken off, and at once on an undo, a redo or an urgent update. A bow or sling (something shot or thrown, with a `release` time for the clip) goes back to its plain shape at the release, not at the clip's end (#2287). A thrown weapon is the ordinary shape in the air. A phone never asks for a shape.

## Stages (three jobs; each file list is the job's `**Files:**`)

| Stage | What | Files | Done when |
|---|---|---|---|
| M1 | The format: manifest and GLB linters, `sheetOf`, the hash, the zip kind, and a CLI `scripts/modelpack.mjs check\|build <folder\|zip>` that prints each file's measurements and what it would refuse, so the owner can try his 341 files before any screen exists | `packages/rules/src/modelpack.js`, `packages/rules/test/modelpack.test.js`, `packages/client/modulezip.js`, `packages/server/test/modulezip.test.js`, `scripts/modelpack.mjs`, `scripts/preflight-map.json`, `AGENTS.md` (layout line; `guides.test.js`) | tests over fixtures made from the shipped CC0 files plus hostile ones (external uri, 16k x 16k image, wrong lengths, extra chunk); the CLI reports the eight shipped files with the numbers above |
| M2 | Solo: the store, the DM's panel and report, the Models setting, `source`, `byName`, `scale`/`turn`/`height`, the cap, the eviction, the governor step | `packages/client/modelstore.js`, `modelpanel.js`, `models.js`, `render-three.js`, `governor.js`, `settings.js`, `app.js`, `scripts/smoke/models.mjs`, client tests | a solo game draws the owner's models; the smoke pass at 1280 x 800 and 390 x 844 with touch; 40 creatures of 30 kinds stay under the budgets; a refused file is a pawn |
| M3 | Hosted: the routes, the store, the limits, the DM's upload loop, the `models` frame, the fetch, the export key, backup skip, the twin tests | `packages/server/src/modelpack-http.js`, `modelfiles.js`, `limits.js`, `index.js`, `tables.js`, `table-import.js`, `backup.js`, `packages/client/transport.js`, `README.md` (protocol), tests, `twin-worlds.test.js` | two browsers, one DM with the pack and one player: the player is sent only what their view holds, and the twin passes. M3 may be cut in two (store and routes, then the frame) |
| M4 | Optional: objects (`byObject`, a static mesh at an object's hex, hidden objects as today) and `needs.models` in modules | `three-build.js`, `render-three.js`, `models.js`, `adventure.js` | a chest is a chest |
| M5 | Open and closed hands, and what they hold (Decision 6) | the list in #2128 | a weapon drawn, stowed, thrown or dropped changes that hand alone, at once; a model with one hand shape looks as it did; the twin passes |

## Build notes, M2a (#1832: the store and the loader for a solo game)

- `modelstore.js`: `modelStore()` with `load(zip)`, `report()`, `manifest()`, `file(sha)`, `remove()` (a pack may take 300 s to unpack, `UNPACK_MS`, not the 60 s of a module: #2237); its backend is IndexedDB `hextable-models` (`files`, key `id`: `glb:<sha>`
  and `manifest`) or, in tests, `memoryBackend()`. A load that cannot be kept (no storage, a full one) answers in words and leaves the old pack; so does a pack none of whose models pass.
- `models.js`: the sheet is not run through `modelFor`: `sheetOf` already runs Decision 5's order (so the spec's "`modelFor` is given the sheet first" is the other way about:
  the renderer asks the sheet, then falls to `modelFor` on the theme's pack). `modelFor` gained `byName` (for a character, lower-case keys) and nothing else. The table's `Models` is made
  from the sheet (`addSheet`): a model and a rig are named by their SHA-256, which is also the name `source(file)` is given, so two sheets that number rigs differently mean the same file.
- `render-three.js`: `setModelPack(manifest, source)` (also on `LazyThree` and the null renderer; it fetches `shared/modelpack.js` only then). A creature the sheet names and whose
  file has not loaded, or failed, is a pawn, never the theme's model. A theme change drops the puppets, not the table's loaded models.
- `app.js`: `window.hextable.models` (`load`, `remove`, `report`, `manifest`, `use`); a solo game reads the store at its start only when the preference `hextable.modelpack` says a pack
  was loaded, so a game with no pack opens no database. No button and no setting.
- Not yet measured on a device: the eviction at 48 MB (tested with stand-in entries), and `turn`'s sign on screen (the smoke pass checks a quarter turn, either way).

## Build notes, M2b (#1833: the panel, the setting and the cap)

- `modelpanel.js`: a section "Models" at the foot of DM tools' Table file screen (`#dm-models`), for the DM; a solo game shows the zip chooser, the progress, the pack's name and its report
  (how many will load, each left out and why, each heavy, files no model uses; eight lines of a list and then "and N more"), and Remove, which asks once (a second tap on it; a tap anywhere else withdraws the question; it is not on a clock). A hosted
  table says packs there come later. It is fetched when that screen's accordion body is first opened, and reads the store then (so the model database is first opened by the panel or by a game that
  has a pack, never by a game that has none).
- The Models setting is a select in Setup (`#set-models`, `hextable.models` `on`/`off`), applied at once by the page event `hextable-models` (`setModelsMode`, every puppet dropped and drawn again);
  `?models=` for a visit still wins and turns the control off, as `?shadows=` does.
- The cap: `chooseModelled` (governor.js): the creatures that have a model to be drawn with, the nearest to the camera's focus first, 12 on a phone and 40 elsewhere (`modelCap`); a creature
  that has a model is treated as 15 % nearer, so two at the edge do not trade places with each small turn. `shadowLevels(..., { half: true })` (only the renderer asks) adds a last step under
  the lowest pixel ratio, `{ half: true }`, where the cap is halved. The set is worked out at every `setState`, every half second, and at each governor step. A slow runner reaches that step:
  the smoke passes hold the governor at the step before it, and the halving is tested in `modelpanel.test.js`.
- Going to a hosted table puts the pack away (`setModelPack(null)`; it stays on the device); a solo game that begins brings it back (the preference `hextable.modelpack` says there is one).

## Build notes, M3a (#1841: the store, the routes and the limits)

- `modelfiles.js`: `DATA_DIR/<code>.models/` (`manifest.json`, `<sha>.glb`). The stored list is the manifest *with hashes* (`withHashes`); a hash is *named* if some model's `sha256` or some `rigHashes` line says it, and only a named hash may be stored. A new list drops the files it no longer names. At start anything the list does not name, a `.tmp` and a list that fails `lintManifest` are removed (a damaged list takes its folder). A table's bytes and count and the server's total are counted from the files; archiving moves the folder with the save (`store.js` needed no change) and `index.js` calls `release`/`adopt` as it does for pictures.
- `modelpack-http.js`: the routes as Decision 2 has them, with `GET /modelpack/<code>` the DM's list (`{manifest, held, missing, usage, limits}`) and `DELETE` the whole pack only. A single file is not deleted. A `PUT` of a file the server holds answers 200 without reading the body. `sheetFor` runs `sheetOf` on the member's own `viewOf`; `mayRead` caches the set of hashes (each model's `ref` and each sheet rig) per member for one `seq`, state **and stored list** (the list's object identity), so a new list is seen at once.
- `typeOf` (for `byType`): a standard monster's type from the rules content, for everyone. A homebrew monster's block is never sent to a player (`PLAYER_PACK_KINDS`), so a player's answer for an `hb-` id is *null*; the DM's is the pack's own (`table.packs`). The sheet of a player can then never say more of a creature than that player's browser could work out; the effect is that a `byType` line never reaches a homebrew creature for a player, only `byId`, `byName` and `look.model`. M3b's browser-side sheet for a DM with the pack uses `CONTENT` with the DM's overlay, as the solo path does.
- Limits (`limits.js`): `LIMIT_MODEL_BYTES` 4 MB, `LIMIT_TABLE_MODEL_BYTES` 128 MB, `LIMIT_TABLE_MODELS` 450, `LIMIT_MODELS_TOTAL_BYTES` 1 GiB, `LIMIT_MODEL_UPLOADS` 300 an hour (`LIMIT_MODEL_UPLOAD_WINDOW_MS`) for puts and deletes; a file also takes one of the pictures' upload slots (server, address, table) and their body deadline and pace; the list's `GET` and a file's `GET` use the pictures' read bucket. Room is checked from Content-Length before the body is read, and again as it arrives.
- Same work for a hidden file and a missing one: the member's permission is worked out (cached per change of the table) *before* the file is looked up; the view is built for a member whether or not the table has a pack. The 404 is the one of `assets-http.js` (same status, headers and body).
- Not done here (M3b): the `models` frame, the client's fetch, the DM's upload loop, the export key (`table-import.js`). Nothing in `tables.js` is needed for the routes; the frame will need a hook there for "send this connection its sheet when it differs from the last it was sent".

## Build notes, M3b server half (#1844, first commit: the frame)

- `tables.js`: `createTables({ modelHooks })` with `sheet(table, member)` (null for no pack) and `saved(code)`; `index.js` builds them from `models.manifest(code)` and `sheetFor`. `tellModels(t, m, force, only)` runs after the whole view (`sendFull`), at the end of each member's turn in `broadcast` and `resend`, and from `tables.modelsChanged(code)`, which the PUT of a list and the DELETE of a pack call. It keeps, per connection, the JSON of the sheet last sent, and sends `{t:"models", models, rigs, by, objects}` only when that differs (after a whole view, always when there is something to say). An empty sheet is the same as no pack: nothing is sent, and a sheet that goes back to empty is sent once, empty. It never throws.
- The frame is not an `update`, has no `seq`, and costs no number: `twin()` finds the same bytes in both worlds. The sheet is the one `mayRead` uses, so what a player is told is what they may fetch.
- Saved table: `modelPack: { id, name, version, hash }` in `export` (`modelfiles.js` `savedRecord`), accepted by `table-import.js` (`TOP_KEYS`), echoed in the import's answer; none, no key.

## Build notes, M3b client half (#1844, second commit)

- Every browser: `transport.js` passes the `models` frame to `on.models`; `modelpackClient` fetches a file with `GET ./modelpack/<code>/<sha>` and the token in `X-Hextable-Token` (a 4 MB cap read from the header and the bytes), and does the DM's calls (`list`, `putList`, `putFile`, `remove`; each answers `{status, body}` and never throws). `R.setModelSheet(sheet, source)` (`render-three.js`; also on `LazyThree` and the null renderer) gives the renderer a sheet in place of a manifest: `tbl.fixed`, nothing worked out in the browser, no list held. `Models` already linted each fetched file before `parse` (`source`), and a file that failed to arrive (`fetchFailed`) is a pawn that is asked for again by the clock, with no update or new sheet needed (#2237): after 1.5, 5, 10, 20 and 30 s, then once a minute ten times (about eleven minutes, then never); a new sheet also asks at once while the file has had fewer than three tries (`forgetFailed`). A file `lintGlb` refused is a pawn for the session. The Models setting off means `#choice` answers nothing, so nothing is asked. Leaving a table, a new table and the lobby's Stop call `MODELS.away()` (`setModelPack(null)`, `setModelSheet(null)`).
- The sheet can name a file the table does not hold yet (the DM's browser sends the list, then its files), so a player's page may be told 404 once for a just-added creature, and the model comes when the file has. The table does not hold a sheet back until its files are there, nor say when they have come: when a frame is sent would then depend on the files of hidden creatures (their order in the DM's queue, how many go together), which is a signal. So the viewer asks again by its own clock (above). An upload that takes longer than that leaves pawns or empty hands until a reload.
- The DM's browser (`app.js` `MODELS`): at a hosted table it draws from the pack on its device (`setModelPack`, as in a solo game; a sheet does not replace it) and `uploader` (`modelpanel.js`, pure, tested in Node) sends the list (not again if `GET` shows the table holds this very one, by `packHash`), then after each update the files its own sheet names (hidden creatures too) that the table lacks, one or two at a time, each failure that may pass tried twice more (2 s, then 4 s later), a refusal that will not change given up at once with the table's words; Try again clears the given-up. A DM with no pack on the device is given a sheet like anyone and the panel names the pack the table holds. Remove takes the pack off this device and the table.
- The saved table's note (#1849): `app.js` keeps the import's `modelPack` for that table on this device (`hextable.modelsaved.<code>`) until a pack is loaded or Remove is pressed; the panel (`savedWords`, `modelpanel.js`) says nothing when this device's pack has the same hash, else one line (none loaded / another edition / another pack). A solo export carries the same record (`transport.js`, `recordOf` in `modelstore.js`; the hash equals the server's `savedRecord`, pinned by a test). A device's pack is still sent to a hosted table as before, whatever the saved one was. A fast phone and a real device were not measured.
- Smoke pass `modelhost`: a DM and a player (1280 x 800, then 390 x 844 with touch). The player's wolf is drawn with the DM's model, the page never asks for the hidden bandit's file, the table answers the 404 of a missing file for it, shown it is drawn, and Remove takes the models away.

## Options not taken

- **The whole zip to the server** (as a module): 130 MB held in memory per upload and per table for models a table mostly never shows; a list of the
  pack on the server is one step from a list to players. **Models in the state** or `state.packs`: a state version, every undo patch and view; the pack changes no rule.
  **Resolving in the player's browser**: it would need the manifest there, which is the list. **One static `/models` file per pack**: no per-viewer check.

## Questions for the owner, each with a default

1. **One pack per art style (about 85 files) or all 341 in one?** Default: the limits fit all 341; use one pack per style, which is also what a table shows.
2. **Textures**: what size are they? Default: 2048 pixels a side is refused above, 1024 is expected, "heavy" ones are listed and drawn as they are. A later job could reduce them on phones.
3. **Clip names**: Idle, Walk, Run, Attack, Cast, Hit and Die (from his notes) as `defaults`; a different name is a line in `models.json`.
4. **Characters by name**, not by an id or a sheet field. Default yes (five players); a changed name is a one-line edit.
5. **Creatures first**; map objects (M4) after he has seen the creatures. Default yes.
6. **Is the table on the shared server or his own?** Default: the shared one, with the limits above (128 MB a table, 1 GiB in all); his own raises them with the `LIMIT_*` settings.
7. **Does the DM load the pack on a computer?** Default yes: the zip is read there, 200 MB, once, and kept in the browser. A tablet may not hold it.
8. **Only the DM loads a pack.** Default yes, as for homebrew packs (`homebrew.md`, Decision 3). The operator's way to delete a table's files is the table's deletion; a take-down command like `ops.js packs delete` is not in M3 unless asked.
9. **A pawn while a model loads** (no prefetch). Default yes.

## Not sure of

The cost of 12 skinned models of up to 20,000 triangles on a real phone (R12's pictures were software GL); the 48 MB share and the 5.7 MB figure were
measured in files, not on a device; whether the owner's files pass the checks (his might hold an external texture or 4096-pixel pictures: the CLI of M1
will say, and the limits are numbers in one table); `zip.js` reading 200 MB in memory on his machine; and the size of M3, the largest job, which holds
the twin test.

## Build notes, M4 first half (#2213: doors and gates)

- **The list.** A line of `byObject` names one model, or one for each state (`{ "closed": "...", "open": "..." }`, 1 to 20 states by id); `byObjectName` is the same with a thing's name as the key, compared after `plainName` and without capitals, and is tried first. A name's line with no model for the state gives none (it does not fall back to the kind). `sheetOf` reads only the name, kind and state its view holds. The frame and the sheet have the shape they had.
- **The drawing** is `objectmodels.js`. `buildWalls` decides where a door is drawn as before and, for one with a loaded model that stands at full height, hands its place over instead of drawing the slab (`modelled`), keeping the slab as an undrawn stand-in that names it to the pointer (`ghost`). Lifted away, unexplored or not yet found: today's drawing, or nothing. Cut down before the camera: see the next line but one.
- The file's +X is stretched from its origin to its furthest point. An opening 1.5 pieces long or more repeats it; a swinging door swings as a whole about the first end, shortened as the slab is. What is above the wall's top is not drawn (and casts its shadow flattened to it). All doors of one model are one instanced mesh a material. A node named `frame`, and what hangs under it, stays still.
- **A lowered wall (#2416).** Where the wall is cut down before the camera (or drawn low everywhere), a door with a model is still its model, cut off at the lowered height by the same cut as at the wall's top; its taps, outline and swing are the slab's. A door with no model keeps the low slab, whose leaf stands out of the doorway when open or broken.
- **Memory.** On a phone the doors' files and the things' may hold what the creatures' models leave free of the 48 MB (#2416, below), by `lintGlb`'s estimate; files are asked for one at a time, and one past the share is let go and its doors keep the slab. A computer has no share of its own. While the file of a door's new state loads it keeps the model it had.
- Things that stand in a hex are the second half (below).
- With the cutaway off, or on a map with hex floors, every wall is drawn low, so every door model is cut off there.
- A state id is not checked against the thing: a line naming `open` and `closed` for a portcullis, whose states are `raised` and `lowered`, passes the check and never shows.

## Build notes, M4 second half (#2220: things that stand in a hex)

- **Which things.** Every object that is not a door, gate or other thing on a hex edge, whose sheet line names a model for it: nothing is chosen by kind in the code. One the viewer has not found (a hidden state, on the DM's screen), one on a level lifted away and one in an unexplored part are drawn as before, and their files are not asked for.
- **In place of the ring and post** (and a pit's dark disc, a glyph's rune, a portal's swirl) stands the model: origin on the floor in the middle of the hex, at its level, turned by the model's `turn` (front +Z), sized by its `scale` at a metre a unit; never fitted to the hex. The Faerie Fire ring stays, outside a model wider than the mark. No heap of gold is drawn for a chest with a model (#2416): the model has its own open and broken shapes.
- **Names and taps.** An undrawn stand-in of the model's height and width names the thing under the pointer. A tap goes by the floor, as before.
- **Flames.** A node named `flame` (and what hangs under it) is drawn only while the thing's state gives light, unshaded and ungraded, and casts no shadow. While a model stands for a lit thing the game draws no bowl; with a `flame` node it draws no flame of its own either, without one its two cones stand at the model's top. A line must name a model for `out` too, or an unlit brazier is the marker.
- **Memory (#2416).** On a phone, doors and things share `48 MB - what the creatures' models hold` (their figures and what is in their hands, each file once; `bytesOf`, `objectBudget`), worked out again whenever the things are planned. Never more than 48 MB in all, and a creature's model is never refused or dropped for a thing: when creatures need the memory the things farthest from the camera go back to their markers. The fixed 12 MB before it was the cause of markers on a crowded phone map: measured 1 Jan 2027 with the everyday pack (each thing 1.35 to 1.86 MB), 19 things wanted 24.86 MB, 9 were drawn; the four heroes held 22.58 MB, which leaves 25.42 MB, and all 19 are drawn. The nearest to the camera's focus are served first, looked at again twice a second; one already drawn counts as 15 % nearer, so two at the edge do not trade places. A file that makes way is let go of. While the file of a new state loads a thing keeps the model it had.
