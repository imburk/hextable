# Roadmap
**Our mission is the DM experience; the DM's mission is the player's story.**

Last checked against the code: 2026-11-20 (the counts are tested by `packages/rules/test/guides.test.js`). What is known to be missing is in [DEBT.md](DEBT.md); designs are in [specs](specs/README.md), each spec's status line says which of its stages are built. A deep dive and a proposed `v0.2`: [PATH-TO-0.2.md](PATH-TO-0.2.md).

## Done

- **Playable solo game and online tables.** Free roaming, hex-locked fights, enforced SRD 5.2 combat (what the engine cannot apply goes to the DM), sheets, DM tools, themes, monster AI; PC and phone. Every merge to `main` deploys the solo game to GitHub Pages; the table server hosts multiplayer on Railway (join by code, DM approval, saved, rejoin).
- **SRD content as data.** <!-- count:spells -->339<!-- /count --> spells, <!-- count:monsters -->329<!-- /count --> monsters, <!-- count:objects -->28<!-- /count --> map objects, <!-- count:feats -->17<!-- /count --> feats, <!-- count:items -->82<!-- /count --> magic items and <!-- count:species -->9<!-- /count --> species, each at an honest tier (`npm run content`).
- **Characters.** Twelve classes to level 20, build and levelling, multiclassing, feats, items with attunement, rests, ability-score methods, import from Fantasy Grounds. <!-- count:features.manual -->56<!-- /count --> class features are still left to the DM (`npm run content`).
- **Rules the engine runs.** Conditions, Concentration, lasting effects and zones, reactions (standing instruction or prompt), grappling, summons and companions with riding (stages C1 to C8 built, later stages partly: see [companions](specs/companions.md)).
- **Hidden information and sight.** Players are sent only what they can see: line of sight, cover, light, hiding and finding; no dice seed, no monster numbers.
- **Maps.** Levels, height, walls, doors, objects, traps, sizes; squares and hexes; stock maps; editor with tracing and Universal VTT import; handouts and private notes.
- **Homebrew.** A table holds its own packs: strict lint, the registry, packs stored on a table and sent to players filtered, the plain-words reader, the dry run, the DM's pack manager, the `hb` CLI, and homebrew subclasses of SRD classes (B1 to B7 of [homebrew](specs/homebrew.md); B1 to B5 of [homebrew-subclasses](specs/homebrew-subclasses.md)). The spell builder and paste from an AI (B9 to B11) the magic item builder (the first kind of B13's builder), and the DM's switches, the waiting count and the operator's delete (B15) are built; builders for monsters, feats and objects are not.
- **Travel, shops, modules (first stages).** Map entries, places and parking, the world pack, what players are sent of an atlas, moving from pin to pin, journeys, fights at any level, the atlas screen for these, the light of the hour and the atlas editor's engine side (W1 to W6, W5b, W6b, W8 (Teleport, Teleportation Circle, Word of Recall) and W9 of [travel](specs/travel.md)); SRD prices, the market document and shop areas (P1 to P3a of [shops](specs/shops.md)); the vendored zip library and its safety checks (A0b of [adventure modules](specs/adventure-module.md)).
- **Table UI, items and feel.** Drawer, tracker, action panel, log by fight, defeat and rewards cards, potions, scrolls and charges, keyboard movement, feedback button, pinging a spot.
- **One renderer.** Three.js, vendored; the hand-written one is gone (R14).

## Next

Milestones, in this order (the owner's priorities change them; check the issue board):

| # | Milestone | Done when |
|---|---|---|
| 1 | Table UI | The rest of [the spec](specs/table-ui.md) and the one-token menu ([spec](specs/one-token-menu.md)), as redrawn by [one menu for the table screen](specs/menu.md): terrain drawing |
| 2 | The class features the DM still runs | The <!-- count:features.manual -->56<!-- /count --> features left to the DM move to the engine where the vocabulary allows |
| 3 | More of the SRD plays by the rules | Effect steps for the spells the DM applies by hand; monster spellcasting and legendary actions |
| 4 | A real table | Play sessions with real groups on real phones, and fix what breaks |

Alongside: the first release tag `v0.1.0` (Three.js is the default; the lead tags it), and **`v0.2`**, a proposal waiting for the owner ([PATH-TO-0.2.md](PATH-TO-0.2.md)).

## Later

- More 3D creature models (heroes, skeletons, goblins and ogres have animated ones, [renderer spec](specs/renderer.md); a DM can load a private pack, [model packs](specs/model-packs.md)).
- Persistent world across sessions; AI DM and AI characters reading the timeline.
- Rest of travel, shops and modules: stages after those above, in their specs.
- A module's handouts, scenes and encounters tied to places on its map, listed for the DM in the order the party meets them, with a mark on the DM's map for each ([adventure places](specs/adventure-places.md); P1, the format and the order, built; the screen not).
- Portable characters ([spec](specs/portable-characters.md)); outside dice ([spec](specs/outside-dice.md); stages O1a, O2 and O3 built: a player rolls their own dice for rolls in their own action and types the faces, and at a server table a question left unanswered lapses; saves, group rolls, the camera and connected dice are not built); the homebrew builder ([spec](specs/homebrew.md)).
- The official online service, a separate project: [service](service/FOUNDING.md).
