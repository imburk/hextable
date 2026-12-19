# Spec: guided scenarios

Status: draft by an agent, to be reviewed by the design owner. Written 14 December 2026 for Tessel's first scenario ("First Watch at Tillow Ford", in the private world repo `imburk/SecondWorldHextable`). Built so far: G1 (the module's own seed) and G2 (the `guide` section and its linter); see the build notes.

The owner asked for **a first game that teaches itself, the way Wingspan's scripted first game does**: a fixed setup, fixed dice, every early turn telling each player exactly what to do and why, then the rails come off. This spec says what the adventure module format and the table need for that. It builds on [adventure modules](adventure-module.md) (`pregens`, `startAdventure`), [prompts](prompts.md) and [hidden information](hidden-information.md).

## What exists already

- **Pre-built characters shipped in a module and claimable at the table**: `pregens` (#1727), `startAdventure(…, { party: 'pregens' })`, the module dialog's "Begin with the module's heroes" (#1728) and claiming (#756). Nothing new is needed.
- **Seeded dice**: the game's `rng` is a seed in state; the same actions on the same seed roll the same dice. A module could not say which seed, until G1.
- **A fixed opening state**: `start` already gives the map, clock, weather, first scene and staged encounters.

What is missing is the seed (G1), the cues (G2 to G4), the video links (G5), and a check that a guide still matches its dice (G6).

## Decision 1: the module may name its seed (G1, built)

`start.seed`, a whole number from 0 to 2³¹−1. When a module names one and the DM chooses the guided version, `startAdventure(unpacked, seed, { guided: true })` starts the game's dice from it, whatever seed the caller passes, so every table that begins the guided game with the same party and the same actions sees the same dice. Without `guided` the caller's seed is kept, so a group that replays the module for real gets fresh dice. A module without `start.seed` starts on the caller's seed either way. (Amended 19 December 2026, the owner's answer to question 1: the seed applies only in the guided version; it first shipped as "always, unless `freeDice`".)

The seed is the whole of "fixed dice": the engine never takes a die from the guide. If the players do something other than the scripted action, the dice that follow are different, which is right: the rails are a suggestion the engine does not enforce.

Players are never sent the seed (#10 already strips `rng` from views); a seed in the module is known to the DM, who has the module anyway.

## Decision 2: a `guide` section (G2, built)

A new module section, `guide`, closed like every other section:

```
guide: {
  scripted: 3,                    // rounds on rails (1 to 10); after them only hints
  skip: true,                     // players may turn the guide off for themselves
  opening: [ { type: 'startEncounter', center: { q: 5, r: 6 }, radius: 20 } ],   // what the DM sends before round 1
  turns: [
    { id: 'r1-orla', round: 1, actor: 'orla',          // a pregen id: the cue goes to whoever plays that hero
      sees: '…', do: 'Move next to the sluice gate, then make a Religion check on the rune.', why: '…', rule: '…',
      control: { action: 'check', pick: 'religion' },  // the button the table lights: an action type, and the id it picks (a spell, a skill, an attack)
      expect: [ { type: 'move', to: { q: 9, r: 10 } }, { type: 'check', skill: 'religion' } ],
      video: 'vid-r1-orla' },                         // an id in `videos`
    { id: 'r1-swarms', round: 1, dm: true, encounter: 'makemores',
      cue: 'Move both swarms four squares south.',
      expect: [ { type: 'move', creature: 2, to: { q: 4, r: 5 } } ] },   // a cue to the DM about one encounter; `creature` is the place in it (1 is the first placed)
  ],
  hints: [ { from: 4, text: '…' } ],
  videos: [ { id: 'vid-r1-orla', title: '…', seconds: 31, picture: 'a-ford', link: null },
            { id: 'vid-sheet-orla', title: 'Meet Orla', sheet: 'orla', link: 'https://…' } ]
}
```

- A player's turn names a pregen in `actor` and must say what to do (`do`); `sees`, `why` and `rule` are optional. A DM cue has `dm: true`, an `encounter` of the module and a `cue`, and none of the player fields. One turn per hero (or per encounter) a round.
- `expect` is what the script means to be sent, in the action format. A player's actions leave out `actor` (the table fills in the hero whose turn it is). It is advice for the highlight and for G6, never a rule: the engine accepts any legal action.
- A DM cue's actions name their creature by `creature`, its place in the encounter (the table keeps which creature an encounter placed, `enc`), never by the id the table gives it. `opening` is what the DM sends before round 1, usually `startEncounter`. Who an action is aimed at (`target`, or an item of `targets`) is named the same way: `{ encounter, creature }` for a creature of an encounter, `{ hero }` for a pregen; a bare id is refused, because the module cannot know it.
- `control.action`, every `expect` type and every `opening` type must be an action of this game (`ACTION_TYPES`).
- A video's `link` is an `https://` address or `null` (not made yet); its `picture` is a picture of the module, rewritten to the table's like any other; `sheet` names the hero whose sheet lists it.
- Caps: 10 scripted rounds, 120 turns, 40 hints, 100 videos, 8 expected actions a turn, 2,000 letters a text, 500 a link.
- The guide is not game state: `startAdventure` makes the same state with or without one, and nothing in it reaches a player until G3.

## Decision 3: cues are private and sent at the start of the turn (G3)

At the start of a scripted turn the server sends the cue for that turn **to the player who controls the actor, and to the DM**, never to the other players. It is a view field like any private note: a player who has turned the guide off is sent nothing, the others cannot tell whether a cue was sent (same bytes, same message counts), and a `twin()` test proves it (two worlds: one where Orla's player has a cue, one where the guide is off; every other player is sent the same bytes).

The cue is derived, not stored in the game: the module's `guide`, the round and whose turn it is decide it. The only state is each player's "guide off" switch, kept in the campaign record as `guideOff: [playerId]` and set by a new action `guide { off: true }` that any player may send for themselves (G3 names `engine.js` and `tables.js` in its Files list for that action and the view field).

From round `scripted + 1` the cue is the round's hints only, and still private.

## Decision 4: what the table shows (G4)

- **The turn prompt** gains a guide card above the action bar: *Sees*, *Do* in bold, *Why* and *Rule* folded under "Why this?", and a Play button if the turn has a video. The `control` lights the matching button (the same highlight the tour uses), and pressing it opens the action with `expect` filled in, so the player only confirms.
- **Skip the tutorial** is on the card and in the player's menu. It sends `guide { off: true }`, and asks once.
- **Phones**: the card is a sheet that slides up from the bottom, one screen high at most, with Do always visible; "Why this?" and the video open full screen. Checked at 360×740 with touch.

## Decision 5: video links on the sheet and the prompt (G5)

`guide.videos` entries with a `link` show a Play button in the turn card and in a "Videos" row on the character's sheet (the sheet lists the videos whose turns name that hero, and any `sheet: true` video for it). A link is an `https:` address the DM typed into the module; the table opens it in a new tab (on phones, the system browser) and never embeds or fetches it. A video with `link: null` shows its title and "not made yet", so a module can ship scripts before videos exist. A `picture` (a module asset) can be shown instead of a video: captioned stills work offline.

## Decision 6: a guide that still matches its dice (G6, built)

`scripts/adventure.mjs guide <folder>` replays the scripted rounds: it starts the module on its seed with its pregens, sends each turn's `expect` actions (and the DM cues' actions) through `apply()`, and reports the dice each turn rolled, failing if an action is refused or a turn comes up out of order. An author runs it after any change to the map, a sheet or the seed. The Tessel repo's `tools/replay.mjs` and `tools/tutorial.mjs --check` are a working prototype of this outside hextable.

## Out of scope

- The engine choosing outcomes or rigging dice. It does neither; the seed is the only lever.
- Spoken narration or video hosting. Modules carry links, not videos.
- An AI DM running the cues.

## The owner's answers (19 December 2026)

1. `start.seed` applies only when the DM chooses the guided version (`guided: true`), not by default. Built: Decision 1 and G1.
2. "Guide off" is per player, as Decision 3 says.
3. Yes: a DM cue (the Sayback speaks, flood the Dry Cut) becomes a card on the DM's to-do tray (`docs/specs/dm-todo.md`), built now rather than after G3 to G6. Stage G7 below.

## Build order

| Stage | What | Files |
|---|---|---|
| G1 (#1773) | `start.seed` in the module and `startAdventure`; `guided` | `adventure.js`, its test (built) |
| G2 (#1774) | the `guide` section and its linter | `adventure.js`, `docs/specs/adventure-module.md`, a test (built) |
| G3 (#1775) | the private cue, `guide { off }`, the twin test | `engine.js`, `view.js`, `packages/server/src/tables.js`, `packages/server/test/twin-worlds.test.js` |
| G4 (#1776) | the guide card, highlight, skip, phone layout | client table UI files |
| G5 (#1777) | video rows on the sheet and the card | client sheet and prompt files |
| G6 (#1778) | `scripts/adventure.mjs guide` | `scripts/adventure.mjs`, a test |
| G7 | a DM cue as a card on the DM's to-do tray (the owner's answer 3) | `adventure.js`, `todo.js`, `engine/resolve.js`, `docs/specs/dm-todo.md`, a test and a twin test (built) |

## Build notes

- **G1 (14 December 2026).** `start.seed` is a whole number from 0 to 2147483647; the linter refuses anything else with a sentence that says so. `startAdventure` uses it only when `opts.guided` is true (19 December 2026; it first used it unless `opts.freeDice` was true). Tested in `packages/rules/test/adventure-seed.test.js`: the same module started guided with two different caller seeds rolls the same initiative; not guided, each keeps its caller's seed and the initiative differs; a module without `start.seed` keeps the caller's seed.
- **G2 (14 December 2026).** The section is as Decision 2 shows it. A DM cue names an `encounter`, because encounter creatures have no ids of their own. `control` is `{ action, pick }`. Tested in `packages/rules/test/adventure-guide.test.js`: a module with a guide lints clean and starts to the same state as one without, every reference is checked, the shape rules hold, a link must be `https://` or null, and a guide video's picture is rewritten like any other.
- **G6 (14 December 2026).** `npm run adventure -- guide <folder|zip|json>` lints the module, starts it on `start.seed` with its pregens, sends the guide's `opening` and prints the initiative, then for each scripted round sends each player turn's `expect` when its hero's turn comes up and each of a DM cue's actions on the turn of the creature it names (`creature` is that encounter's n-th creature in the order the table placed them; an encounter's creatures act on their own initiative counts, so one cue can be sent over several turns), ends each turn, and prints the dice every scripted turn rolled. It exits 1 and names the problem when the module has no guide or no seed, the engine refuses an action, a scripted turn's creature never comes up in its round, an aimed-at creature does not exist, or the fight ends before the scripted rounds are over. Tried on the Tessel module (First Watch at Tillow Ford, outside this repo): its three scripted rounds replay on seed 1312 with the same dice as that repo's own replay tool. It does not judge whether the dice tell the story the words tell (a hit the words call a miss): that stays the author's to read. Tested in `packages/rules/test/adventure-guide-replay.test.js`.
- **G7 (19 December 2026).** `startAdventure(…, { guided: true })` keeps the guide's cues to the DM in the game as `state.guide = { module, scripted, cues: [{ id, round, enc, text }], shown: [] }` (`enc` is the encounter as its creatures carry it, `alias/id`). A game started without `guided` keeps none, so it starts exactly as before. When a creature begins its turn (`beginTurn`, `engine/resolve.js`) in a scripted round and a cue for its encounter in that round is not yet in `shown`, `noteGuide` (`todo.js`) puts a card on the tray: `{ kind: 'guide', actor, name: 'Guide, round N', text, ids, cue }`, `ids` being the encounter's creatures. Each cue comes up once, on the first of its encounter's turns that round; undo takes the card and its `shown` back with the turn. `state.guide` is one top-level key `playerView` does not list, so no player is sent it or its cards. The client draws the card as any note (its first sentence, the rest under More, Dismiss). Tested in `packages/rules/test/guide-cards.test.js` and, for what players are sent, `packages/server/test/guide-cards-twin.test.js`. Not built: a cue's own `expect` actions are not offered as buttons on the card; the DM does them by hand.
