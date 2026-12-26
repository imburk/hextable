# Making an adventure module

A module is one adventure you can add to a Hextable game: its maps, its
encounters, the people in it, its scenes, its handouts and its notes for the DM.
This guide is for the person who writes one, and for an agent helping them. The
format is specified in [docs/specs/adventure-module.md](specs/adventure-module.md);
this page says how to make a module with the tools that ship with the game.

## The example

`examples/adventures/flooded-mill/` is a small, invented module written for the
project. It is SRD-only and CC-BY-4.0, and a test builds it, lints it and checks
every monster id against the SRD pack. Copy it to start your own. Its one picture
is a flat placeholder drawn for the project.

It also ships with the game. `npm run build` builds it into
`dist/adventures/flooded-mill.hextable-adventure.zip` (the same bytes each time; a
problem in the folder fails the build), and the start screen offers it with no file
to choose: **Play The Flooded Mill** starts it solo, **Host The Flooded Mill** opens a
table on it. A build made without the example's folder does not offer it.

Solo there is no DM, so `packages/client/millstart.js` guides the player: the goal in
a line beside the menu button, and a card for each part of the story with a button for
what a DM would do (the fights, the search, a rest, helping up a hero who is down, the
lever, the ending). It reads the read-aloud text from the module, and it knows the
example's map: if you move the ladder, the loft or the lever, or rename an encounter,
change it too (`packages/client/test/millstart.test.js` plays the story through and
fails if you forget). Solo the cellar has four of the six rats and the party is given
the lantern. The same module started from a file has no guide and plays as any module.

## The folder

A module is a folder, not a zip. Write the folder; the script builds the zip.

- `adventure.json`: the `module` block (id, title, version, `by`, blurb, kind,
  level, party, length, `content`, `licence` with `name` and `attribution`, `made`),
  `needs`, and the sections of the adventure: `settings`, `start`, `links`, `maps`,
  `encounters`, `npcs`, `scenes`, `handouts`, `notes`.
- `maps/<id>.json`: one map document per map, the map editor's export or a small
  map written by hand. The script puts each in `maps` in `adventure.json` under its
  id. Write `"maps": {}` where you want the maps to sit; otherwise they go last.
- `text/<name>.txt`: long read-aloud or notes. Write `"@text/<name>.txt"` in place of
  the string. Line endings become LF and one trailing line break is dropped.
- `pictures/<name>.png|jpg|webp`: a picture. Its id in the module is `a-<name>`; the
  script takes its type from its bytes.

Do not write `manifest`, `data` or `pictures` in `adventure.json`: the script writes
them. Do not write `licence.srd`: the script writes the SRD sentence.

## Where things are on the map

A handout, a scene and a note can say where they are, and the game lists them for
the DM in the order the party meets them. A place is a region of a map, or one
cell of one level:

    "at": { "map": "mill", "region": "cellar" }
    "at": { "map": "mill", "level": "ground", "q": 3, "r": 1 }

- A note's `at` is required. A handout's and a scene's are optional.
- A handout may have `found`, one line of at most 120 letters for the DM: how the
  party comes by it ("In the desk drawer; a Search finds it").
- A scene may list up to 20 `handouts` by id, the ones handed over in it. A
  handout with no `at` of its own is listed where its scene is.
- An encounter needs nothing new: it is in its `region`, or else where its first
  creature stands.
- The order is the start map first, and in each map its `regions` as the map lists
  them, so draw or write the rooms in the order the party walks them. Where that is
  not so, `route` in `adventure.json` corrects it: a list of
  `{ "map": "mill", "region": "yard" }`, at most 500. Regions it leaves out follow.

`lint`, `read` and `build` name the handouts and scenes that have no place and
that no scene lists (`handouts/ledger: no place given.`). That is advice: the
module is still accepted. Check the order too; a scene that happens away from the
map simply has no `at`.

At the table the DM's Adventure box opens on **Places**: a heading for each place in
that order, the one the party is in open, the rest folded to one line, the first
place ahead marked Next and a place whose fights, scenes and handouts are all used
ticked. When the party walks into a room the card that asks about a staged fight
also names what is found there. On the map the DM sees a mark at each place that
holds something; a tap on it opens the box at that place.

Where things are is the DM's alone: players are sent none of it. The DM's screen
shows it, marks and all, so a DM who shares that screen shows it too: the switch
**Marks on the map**, in the head of the Adventure box, takes the marks away (it is
kept on the device). A game older than these keys refuses a module that uses them,
naming the key.

## Build, lint and read

Run these from the repository root. Nothing is installed.

    npm run adventure -- lint examples/adventures/flooded-mill
    npm run adventure -- read examples/adventures/flooded-mill
    npm run adventure -- build examples/adventures/flooded-mill
    npm run adventure -- unpack flooded-mill.hextable-adventure.zip some-new-folder

- `lint` runs the checks of the format and prints one sentence a line for each
  problem; exit code 1 on a problem.
- `read` prints a plain summary: title, licence, counts, every encounter with its
  creatures and XP, and the hash. Read it before you call a module done.
- `build` writes `<id>.hextable-adventure.zip` in the working folder (`-o <file>`
  chooses another). It refuses, and writes nothing, on a problem. `--lean` leaves
  the pictures out; the hash does not change. `--json` writes the JSON form.
- `unpack <zip> <folder>` turns a module back into a folder `build` makes the same
  zip from. The folder must be new or empty. A lean copy is refused (its pictures
  are not there). A zip whose `adventure.json` is not the file `module.json` names
  (size or fingerprint) is refused by every command.

The author raises `version` by hand. The script never raises it.

## The agent brief

When an agent writes a module from an outline, it follows this brief (the
authoring route of the spec, Decision 10):

- Write the folder, never the built file.
- Monsters are SRD ids, chosen from `npm run content` and the SRD pack. For a
  creature the outline takes from a book that is not the SRD, use a stand-in id,
  name the creature as the outline names it, and write the substitution in the
  module's notes for the DM.
- A level or a region that is outdoors may say `"daylight": true` in place of a `light`: its light
  then follows the clock (bright from 06:00, dim from 18:00, dark from 20:00 to 04:30, dim again until
  06:00). `start.light` for a level sets a fixed light in its place. A map that says neither is bright at every hour.
- Maps are map documents. A small map can be written as JSON; a real one comes from
  the map editor, or from a Universal VTT file the owner supplies.
- Every number comes from the pack or the SRD text, never from memory. An
  encounter's XP is the pack's `xp`, summed.
- Read-aloud and notes are in the agent's own words.
- Run `lint` until it is clean, then `read`. The owner approves the `read` output.

## What may not go in a module

- For `content: "srd-only"`: anything that is not SRD 5.2.1. Such a module names only
  SRD ids, and its prose and pictures are its author's own or openly licensed.
- Pictures or text taken from a published adventure. (A module that is private may
  hold purchased material; see below.)
- Anything presented as SRD when it is not.

A private module (`content: "private"`) may hold purchased or the DM's own material.
It stays the DM's file: do not commit it to this repository, upload it or share it.
Assemble it in a folder outside the repo.

## Wording

The game, its docs and its tools say "5E compatible". The project's own files keep
to that; the example folder and this guide do not use the trademark words. The SRD
attribution sentence the script writes into a module's licence is the one place they
appear.

## Licences

`licence.name` is an SPDX id (`CC-BY-4.0`, `CC0-1.0`, `CC-BY-SA-4.0`), or
`all-rights-reserved`, or `other` with `licence.text`. `licence.attribution` is the
credit you ask for. `content` is `srd-only` or `private`. The linter checks the
structure; the statement that the prose and pictures are yours is yours to make.

## Campaigns and links

A module added to a campaign has its ids prefixed with its own id, so the example's
encounter is `flooded-mill/cellar-rats` and its map `flooded-mill/mill`. The `links` section names the
modules this one leads to. Nothing is placed in the party's world until the DM begins
the module (the campaign design is Decision 11 of the spec).

## Not in the example

The example has no market or shop. The linter accepts both (`markets` and `shops`;
`docs/specs/adventure-module.md`, "Build notes: A10"), so a module of your own may
carry them. What is still open is listed in `docs/DEBT.md`.
