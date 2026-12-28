# Specs

Last checked against the code: 2026-11-20 (tested by `packages/rules/test/guides.test.js`: every spec file is listed here and every link resolves). Agreed designs, written before the work is split into issues so that whoever builds a piece builds the same thing. Each spec's own `Status:` line, and its build notes, are the truth about what is built; the column below is a summary.

"Draft" means written by an agent and not yet reviewed by the design owner. Specs are long: read the section you build, not the whole file.

| Spec | About | Status |
|---|---|---|
| [Hidden information](hidden-information.md) | What players are never sent; updates carry only what changed | Built |
| [Rules expansion](rules-expansion.md) | Characters, levelling, conditions, the SRD data format, size and height, equipment, forms | Agreed; R1 to R4, quick entry and space built; rest in DEBT |
| [Rules coverage](rules-coverage.md) | Would the design support the full rules and common house rules? | Review, done |
| [Maps and objects](maps-and-objects.md) | Levels, walls, doors, regions, objects, traps, editor, handouts, tracing, Universal VTT | Agreed; M1 to M10, M12, M13 built; scenes beyond private notes (M11) and map generation (M14) not |
| [Sight](sight.md) | Line of sight, cover, light, senses, hiding and finding, views by sight | Built: S1, S2, S4 to S7 |
| [Dice](dice.md) | Faces of every roll in its event, `diceThrow`, thrown 3D dice | Built |
| [Outside dice](outside-dice.md) | Players roll their own dice; typed, camera, Bluetooth | Draft, amended to the owner's twelve answers of 20 November; stages O1a (the engine's mechanism, for rolls in a player's own action, #2233), O2 (the server's clock, #2238) and O3 (typed entry: the cards, the marks, the settings, #2239) built |
| [On weapon hit](on-hit.md) | Smites, hit riders, weapon-changing spells | Draft; see its build notes |
| [Companions and summons](companions.md) | The bond, turns, summon blocks, commands, corpses, riding | Draft; C1 to C8 built |
| [Grapple and shove](grapple-shove.md) | The Grappled rules, monsters that grapple, the AI's part | Draft; built (see its build notes) |
| [AI casting](ai-casting.md) | Built spellcasters played by the AI cast spells | Draft; AC1 and AC2 built |
| [Renderer](renderer.md) | Rooms from the map, timeline, models, the renderer interface, Three.js | Draft; Three.js default and the old renderer removed (R14) |
| [Table UI](table-ui.md) | Drawer, tracker, action panel, defeat, rewards, log by combat | Draft; largely built |
| [One token, one menu](one-token-menu.md) | One token that opens one menu; supersedes the player's screen where they differ | Draft; amended 24 November (#750): the d20 confirms, tap-to-target, choices on the sheet |
| [One menu for the table screen](menu.md) | Two handles: a menu button in the top left pulls out a list of named places, the die pulls out the sheet and confirms; End turn beside the die; one tracker, in the menu, and a turn chip; the arc, the strip of symbols and the order strip go | Draft (#2060); nothing built (F1, F2, M1 to M4) |
| [The DM's to-do tray](dm-todo.md) | A card for each note the engine hands the DM, with tools and Done; "You run" cards; the caster's "waiting for the DM" | Built (#675) |
| [Player's screen](player-screen.md) | The moments of a player at the table | Draft; superseded in part |
| [Starting page](start-page.md) | Play and Tools, Carry on | Draft |
| [Flying and swimming control](fly-swim-control.md) | A column of translucent cubes to pick a height, then a plane of reachable cells; swimming needs one engine step | Draft; nothing built |
| [Keyboard](keyboard.md) | WASD and arrows, follow camera, key maps | Built (#357) |
| [Pop-out windows](popout-windows.md) | Turn order, log, dice and a sheet in their own windows on a computer; the map later | Agreed; rows 0 to 9 built (#2278, #2279); patches (10) and the map (11) not |
| [Feedback button](feedback.md) | A comment with what the player was just shown | Built (first version) |
| [Portable characters](portable-characters.md) | A character file with a signed history and level meter; it carries its own homebrew (#592) | Draft; P1 to P3 built, P4 and P6 in part; no screen shows a history yet |
| [Homebrew](homebrew.md) | Table packs, the registry, reader, dry run, builder; a character file may carry its own pieces, which the DM allows one by one (#592) | Draft; B1 to B7 and the CLI built; builder (B9 to B11) not |
| [Homebrew subclasses](homebrew-subclasses.md) | A subclass of an SRD class as a pack entry | Draft; B1 to B5 built |
| [Species](species.md) | SRD species as content, the sheet field, homebrew species | Draft; SP1 and SP2 built |
| [Ability scores](ability-scores.md) | Standard array, point buy, rolling, the DM's reroll rule | Agreed; built |
| [Spells on the sheet](spells-on-the-sheet.md) | One Cantrips list, changes by SRD rule, the Wizard's spellbook | Draft |
| [Square grid](square-grid.md) | Squares beside hexes behind one geometry interface | Agreed; S0 to S14 built |
| [Travel](travel.md) | Atlas of nested maps, places, parking, journeys, vessels | Draft; W1 to W6, W5b, W6b and W9's moving and journeys built |
| [Prompts](prompts.md) | The DM's call for a roll (a called save, DM-granted Advantage or Disadvantage); the choices after a roll (Heroic Inspiration, Indomitable, a Bardic Inspiration die, Stroke of Luck, Cutting Words and the like) as one question at the roll, what each viewer is sent, the wait | Draft; "Call for a roll" built (#676, #1226); choices after a roll designed (#2257), nothing built (P1 to P5) |
| [Shops and loot](shops.md) | Market pack, shops, purses, haggling | Draft; P1, P2, P3a built |
| [Adventure modules](adventure-module.md) | A zip the DM prepares and adds to a game | Draft; A0b (the zip library) built |
| [Model packs](model-packs.md) | The DM's own GLB models for a table: a zip kept in the DM's browser, files sent to the server only for creatures on the table, players told of a model only when its creature is in their view | Draft; nothing built (M1 to M3, M4 optional) |
| [Legendary actions and Legendary Resistance](legendary.md) | The window after each turn, the DM's one-tap choice, Legendary Resistance asked of the DM, the monster data (DEBT M5) | Draft; nothing built |
| [DM desks](dm-desks.md) | A DM identity kept on the server (desk key in the browser, pairing codes, `owner` on each table) so a DM can come back to their tables from any device; reseat codes for players | Draft; step 1 (the desks store) built |
| [Hands](hands.md) | What a built character holds in each hand; drawing and stowing weapons in a fight at the SRD's cost (the Attack action's change, the free interaction, Utilize); what an attack needs of the hands; dropped weapons; the Light extra attack (R10) | Draft; nothing built (R10a to R10h) |
| [A turn from the sheet](turn-from-sheet.md) | The turn bar above the die removed on every seat; a turn run from the character sheet: one order of sections, filters by time and by kind at the side (a row each on a phone), the creatures the DM runs | Draft (#2020); T1a built (the bar's jobs have their new homes, the bar still stands); T1b, T2 to T4 not built |
| [Adventure places](adventure-places.md) | A module's handouts, scenes, encounters and notes name a place on its map (a region, or a cell of a level); the Adventure box lists them by place in the order the party meets them and says where each is; a tap shows the place; the DM alone sees a mark on the map for each | Draft (#2022); P1 built (the format, its checks and the order; #2054); P2 to P4 not built (P5 the private module; P6 later) |
| [How a building looks](buildings-look.md) | Straight walls along the hex axes, one cut-away rule by room, grounds round a map (land, cliff, sea, sky) and their cost on a phone | Draft (#2061); nothing built (B1 to B6) |

Still to write: persistent world and the AI DM interface.
