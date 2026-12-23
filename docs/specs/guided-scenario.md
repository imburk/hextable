# Spec: guided scenarios

Status: draft by an agent, to be reviewed by the design owner. Written 14 December 2026 for Tessel's first scenario ("First Watch at Tillow Ford", in the private world repo `imburk/SecondWorldHextable`). Nothing built here except G1 (the module's own seed); see the build notes.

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

## Decision 2: a `guide` section (G2)

A new module section, `guide`, closed like every other section:

```
guide: {
  scripted: 3,                    // rounds on rails; after them only hints
  skip: true,                     // players may turn the guide off for themselves
  turns: [ {
    round: 1, actor: 'orla',      // a pregen id, or an encounter creature's id for a DM cue
    sees: '@text/r1-orla-sees.txt',
    do: 'Move next to the sluice gate, then make a Religion check on the rune.',
    why: '…', rule: '…',
    control: { action: 'check', skill: 'religion' },   // what the table lights up: an action's type and the fields that pick it
    expect: [ { type: 'move', to: { q: 9, r: 10 } }, { type: 'check', skill: 'religion' } ],
    video: 'vid-r1-orla'          // an id in `videos`, or none
  } ],
  hints: [ { from: 4, text: '…' } ],
  videos: [ { id: 'vid-r1-orla', title: '…', seconds: 31, picture: 'asset-id-or-none', link: null } ]
}
```

- `actor` names a pregen, so the cue goes to whoever claims that hero; a DM cue (`by: 'dm'`) names an encounter creature and goes to the DM only.
- `expect` is what the script means the player to send, in the action format minus `actor` (the table fills it). It is advice for the highlight and for G6, never a rule: the engine accepts any legal action.
- The linter checks every reference (pregen ids, creatures, text, videos), the caps (at most 10 scripted rounds, 120 turns, 2,000 characters a field), and that `expect` actions have known types.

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

## Decision 6: a guide that still matches its dice (G6)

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
| G2 (#1774) | the `guide` section and its linter | `adventure.js`, `docs/specs/adventure-module.md`, a test |
| G3 (#1775) | the private cue, `guide { off }`, the twin test | `engine.js`, `view.js`, `packages/server/src/tables.js`, `packages/server/test/twin-worlds.test.js` |
| G4 (#1776) | the guide card, highlight, skip, phone layout | client table UI files |
| G5 (#1777) | video rows on the sheet and the card | client sheet and prompt files |
| G6 (#1778) | `scripts/adventure.mjs guide` | `scripts/adventure.mjs`, a test |
| G7 | a DM cue as a card on the DM's to-do tray (the owner's answer 3) | `todo.js`, `engine.js`, `docs/specs/dm-todo.md`, a test |

## Build notes

- **G1 (14 December 2026).** `start.seed` is a whole number from 0 to 2147483647; the linter refuses anything else with a sentence that says so. `startAdventure` uses it only when `opts.guided` is true (19 December 2026; it first used it unless `opts.freeDice` was true). Tested in `packages/rules/test/adventure-seed.test.js`: the same module started guided with two different caller seeds rolls the same initiative; not guided, each keeps its caller's seed and the initiative differs; a module without `start.seed` keeps the caller's seed.
