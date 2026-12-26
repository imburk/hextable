# Hextable

A free virtual tabletop that runs in your browser, built for 5E compatible play. Your party roams a 3D world freely; when a fight starts, the ground locks to a hex arena and play turns into rounds, with the rules of the fifth edition SRD enforced for you. What the game cannot apply by itself is left to the DM.

![A desktop screenshot: the party's fighter on her turn in a hex arena, facing three goblins and a wolf, with the initiative order along the top and her actions along the bottom.](docs/media/desktop.png)

![A short clip: the party walks across a meadow toward goblins, initiative is rolled, the ground turns into a hex arena, and the fighter moves and swings her longsword.](docs/media/hextable.gif)

## Try it now

- **On your own:** https://imburk.github.io/hextable/ . You play the DM and all <!-- count:pregens -->4<!-- /count --> heroes. Nothing to sign up for; the game is saved in your browser.
- **With your group:** https://hextable-production.up.railway.app/ . One person hosts a table and shares a six-letter code, the others join, and the DM lets them in.

It runs on a computer, a tablet and a phone.

![A phone screenshot: the same fight on a narrow screen, with the initiative order along the top and the party's tabs and character card along the bottom.](docs/media/phone.png)

## What it does today

- **Roam, then fight.** Walk anywhere until a fight starts (when you come near enemies, or when the DM calls it). Then initiative is rolled and the arena locks. Heights, creature sizes, flying and falling count.
- **The rules are enforced, and the DM does the rest.** Attacks, saving throws, damage types, the conditions, Concentration, Temporary Hit Points, death saves, Extra Attack, Multiattack, opportunity attacks, cover, short and long rests. Not every spell, monster, feature or item is automatic (the counts are below). What the engine cannot apply, it hands to the DM as a note. It does not guess.
- **Reactions with a prompt.** Shield, Uncanny Dodge, Deflect Attacks, Counterspell and opportunity attacks can be set as standing instructions or answered when they come up.
- **Characters.** <!-- count:classes -->12<!-- /count --> classes entered up to level 20, and the <!-- count:feats -->17<!-- /count --> SRD feats. Build a character from a class and level, level it up, or multiclass. Class features are entered to level 20 for every class; the engine runs most of them and <!-- count:features.manual -->56<!-- /count --> of the <!-- count:features -->268<!-- /count --> are left to the DM. <!-- count:pregens -->4<!-- /count --> ready-made heroes of level 1 are included.
- **Spells and monsters.** <!-- count:spells -->339<!-- /count --> spells: <!-- count:spells.auto -->88<!-- /count --> play fully by the rules, <!-- count:spells.assist -->148<!-- /count --> in part, and <!-- count:spells.manual -->103<!-- /count --> are applied by the DM with the engine's help. <!-- count:monsters -->329<!-- /count --> monsters with their actions, recharges and Multiattack: <!-- count:monsters.auto -->91<!-- /count --> play fully, <!-- count:monsters.assist -->236<!-- /count --> in part and <!-- count:monsters.manual -->2<!-- /count --> are run by the DM. Monsters play themselves, and the DM can switch that off.
- **Magic items.** <!-- count:items -->82<!-- /count --> items, carried, worn and attuned by the rules. Their effects: <!-- count:items.auto -->43<!-- /count --> play fully, <!-- count:items.assist -->21<!-- /count --> in part and <!-- count:items.manual -->18<!-- /count --> are the DM's. Plus the SRD weapons and armour.
- **Maps.** <!-- count:maps -->6<!-- /count --> ready-made maps (a tavern, a dungeon, a cave, a forest road and a keep on hexes, and an undercroft on squares) with rooms, doors, secret doors, traps, light and darkness. A map editor works on a phone: paint tiles, or trace a picture with walls and doors.
- **Hidden information.** Players see only what their characters can see. They are never sent the dice seed, monster numbers or creatures that are hidden. Hiding, searching, line of sight and light are in the rules.
- **DM tools.** Undo and redo, **rewind to the start of the fight or the last rest**, a combat tracker, a chronicle, table rules (cover, climbing, passive Perception and more), handouts and private notes, and a saved copy of the whole table with its pictures.
- **When the fight ends.** A defeat card if the party falls, and experience and loot to review and hand out when it is won.
- **A 3D view** drawn with Three.js (needs WebGL 2, which current Chrome, Safari and Firefox have), and several colour themes.

## Not there yet

Hextable has not yet been played through with a real group, and most of it has only been tried on a computer, not on many phones. Be ready to help it along:

- **Many spells need the DM.** <!-- count:spells.notAuto -->251<!-- /count --> of the <!-- count:spells -->339<!-- /count --> spells need the DM to finish the job or to apply them, for example illusions, information spells and many summoning spells. Some monster abilities, legendary actions and spells among them, are the DM's too.
- **No homebrew builder screen.** A homebrew pack is a file that you write and load.
- **Some class features** (<!-- count:features.manual -->56<!-- /count --> of <!-- count:features -->268<!-- /count -->) are left to the DM, and some need a choice in the moment that the game cannot ask for yet (Cutting Words, Empowered Spell).
- **Backgrounds are only partly built.** The build screen uses them for ability scores, but does not fill in or check their skills, tool or feat. Some species traits are the DM's.
- **Few 3D models.** Heroes, skeletons, goblins and ogres have models. Other monsters are simple pawns, unless the DM loads a model pack.
- **Maps:** the Universal VTT import has been tried on a hand-made file, not on a real export.

The full, plain list is in [docs/DEBT.md](docs/DEBT.md); where it is heading is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Bring your characters and maps

- **Characters:** the DM can import a character saved from Fantasy Grounds. Classes, levels, scores, skills, spells, SRD feats and SRD magic items come across; what matches neither the SRD nor your table's homebrew loads as a stand-in or a note. See [docs/import-characters.md](docs/import-characters.md).
- **Maps:** import a Universal VTT file in the map editor, or trace over any picture. See [docs/maps.md](docs/maps.md).

## Run your own table

You need Node.js 22 or newer. There is nothing to install.

```
npm start
```

This builds the game and serves it at http://localhost:8080 , with multiplayer tables included. With Docker:

```
docker build -t hextable . && docker run -p 8080:8080 -v hextable-data:/data hextable
```

Settings, limits, the protocol and hosting notes are in [packages/server/README.md](packages/server/README.md).

## For contributors

Start with [CONTRIBUTING.md](CONTRIBUTING.md), which includes the short contributor agreement every outside pull request needs, then [AGENTS.md](AGENTS.md) (the working agreement for people and coding agents alike) and [docs/DESIGN.md](docs/DESIGN.md) (the architecture). `npm test` runs the rules and server tests; `npm run content` lists what rules content is entered and how well the engine plays it.

## Licence

AGPL-3.0-or-later. See [LICENSE](LICENSE).

[Three.js](https://threejs.org) r187 is copied into [packages/client/vendor/three](packages/client/vendor/three) under its MIT licence (Copyright 2010-2026 Three.js Authors); see [packages/client/vendor/README.md](packages/client/vendor/README.md).

## Rules content

Hextable uses the System Reference Document 5.2.1 by Wizards of the Coast LLC,
available under the Creative Commons Attribution 4.0 International License.
