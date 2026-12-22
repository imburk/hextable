# Spec: a turn is run from the character sheet

Status: draft by an agent (#2020), 21 December 2026; not yet reviewed by the owner. T1a, T1b, T2, T3 and T4 are built ("Build notes" at the end).

Where this spec and [`one-token-menu.md`](one-token-menu.md), [`table-ui.md`](table-ui.md) or [`player-screen.md`](player-screen.md)
differ, this one wins. What it replaces is listed under "What this replaces".

Superseded in part by [`menu.md`](menu.md) (#2060): End turn stands beside the die, not in the sheet's head, the order strip is a turn chip and the Turns page, and the die opens the sheet at all times; where the two differ, that spec wins.

## What the owner asked

Isaac, talking through his Cliff Keep rehearsal of 20 December 2026 (clip 3 of the recording, Drive's transcript; hextable-ops
`notes/isaac-rehearsal-transcripts-2026-12-20.md`):

> "The handling of the sheets is nice. I don't like the menu for turns. It's just confusing and unclear. The one that appears above
> the dice. I thought I'd asked for that to be gone long ago. We should be controlling a turn from the player's sheet. There's a
> jumble of attack, cast, etc. Those should be clearly organized to help filter what's presented. But the character sheet should be
> presented in a standard order. And then filters and sorting should be options from the side, and when I pick one filter it should
> be clear that that's the one that's picked, and the others you can switch between them. Same thing with bonus actions, actions,
> etc. I think those are really valuable things to have, but it's kind of confusing."

Four requests are in it:

1. The bar above the die goes. He has asked before (22 November, R24 of `one-token-menu.md`: "the functionality should be in the
   slide-out menu").
2. A turn is run from the sheet.
3. The sheet has one standard order.
4. Attack, Cast and the rest, and Action, Bonus Action and the rest, are filters at the side. The chosen one is plain to see, and
   the others are one tap away.

## Where we are

Looked at in the running game (main at `158f902`, solo, the valley, the cleric's turn and a goblin's, headless Chrome). Pictures
are on the lead's machine in `/home/claude/shots/2020/` (`desk-*.png` at 1280 x 800, `phone-*.png` at 390 x 844 with touch).

**The bar** is `#turnline` (`index.html`, drawn by `showTurnLine` and `showQuick` in `app.js`). On the cleric's turn it is a box
about 420 px wide and 106 px high above the die, on a phone the full width. It holds:

| Part | What it shows | Who sees it |
|---|---|---|
| `#turn-quick`, first row | Up to three rows of the sheet that need the map next, attacks and spells mixed ("Mace, Sacred Flame, Unarmed St…"), and "+6 more" | Whoever plays the creature up, when it is selected |
| `#turn-quick`, second row | Up to two class features with their uses ("Wild Shape 2/2") and "+N features" | The same |
| `#turn-text` | "Round 1 · Your turn", "Round 1 · Goblin Warrior 3's turn · you in 4", "Waiting for a reaction…", "Waiting for the DM", "You are down · Death saves …", and why a foe's turn is held. A tap opens Turns | Everyone, through the whole fight |
| `#turn-go` | "Go to active" (the DM), or "Back to Zaarth" with the aim that was lost (a player whose hero is up and not selected) | The DM; such a player |
| `#btn-end` | "End turn"; for the DM on another player's turn "Skip Zaarth's turn", which asks once more | Whoever may end the turn |

Three things hang on it: the note over the die (`#wait-note`, the skip and the long-turn timer), the question "Bring the others
into the fight?" (`#join`) and the last-line box (`#lastline`) all sit above it by its measured height.

Not on the bar today, though they are named with it: **Dash, Dodge and the like** are rows of the sheet (Move, Defend and hide);
**the time chips** (Action, Bonus Action, Move 30 ft, Reaction) are the status line of the sheet (`#c-res`), where a tap on one
opens "Costs your Action"; **Answer for them** is the question's own one-line bar on the DM's screen (`reactionprompt.js`, #1996).

**The sheet** (`#sheet`, drawn by `actionpanel.js`) already holds End turn (`#c-end`, beside the name) and every row. What is
confusing in it:

- Two sets of filters that do not look like one thing: the time chips are small pills in the status line; the kinds (Attack, Cast,
  Heal, Move, Defend and hide, Reactions, Inventory, Sheet) are bars of an accordion.
- The kinds move. The open one becomes a bar at the top; the others become tiles at the foot, and the tiles are laid out again
  each time another one is opened (three and two and two, then three and three and two).
- The chosen one is not plain: an open time chip is filled, and a second bar "Costs your Action" appears; an open kind is a gold
  bar with no tile left for it. Nothing says "this is the one filter that is on".
- The order differs in a fight and out of one, and Heal repeats rows that are also under Cast and Features.

## Rules that bind this design

- **No engine change.** Every row, cost, reason and budget is read from what the client already has (`groupsFor`, `costRows`,
  `bonusRows`, the budget, `blocked`). End turn is `endTurn`; a skip is `endTurn` with `skip`. Nothing new is kept in the game's
  state and nothing new is sent to anyone, so no `twin()` test is owed.
- **Phone first.** 390 x 844 with touch is the design size, 1280 x 800 the second. Every target is at least 44 px.
- **Greyed things say why**, in the engine's words, as today.
- **Not colour alone.** Chosen, ready and spent each have a shape or a word as well as a colour.
- **The die stays where it is** (R25), and it is still the confirm button while an action waits (#750).
- **Nothing reopens by itself** (stage M2): a sheet that folded for an aim comes back on a tap on the die.

## Decisions

### Decision 1: the bar goes, on every seat

`#turnline` is taken out of the page: for a player, for a solo table and for the DM, on a hero's turn and on a creature the DM
runs. Nothing takes its place above the die. The setting "Quick actions on the turn line on my turn" goes with it.

What a fight leaves on the clean screen: the order strip along the top, the die with its turn ring, the banner "Your turn, Wren"
for 1.6 s, the aim bar at the top while something is aimed, a question when one is asked, and the one-line note over the die when
the table waits for something (Decision 2).

Why all of it, and not only its buttons: he named the whole thing ("the menu for turns … above the dice"), he has asked twice, and
a smaller bar in the same place would read as the same bar.

### Decision 2: where each thing goes

| Today | Goes to | Taps from the map, before and after |
|---|---|---|
| **End turn** (`#btn-end`) | The sheet's head, `#c-end`, where it already is. It is the filled button there while it is that creature's turn. Key N still ends the turn | 1, then 2 (the die, End turn) |
| **Skip Zaarth's turn** (the DM, another player's turn) | The same place on that hero's sheet: where its player sees End turn, the DM sees "Skip Zaarth's turn", then "Skip Zaarth's turn? Tap again" for 6 s (as #1809). The DM gets there by the lit chip of the order strip | 2, then 3 |
| **Quick actions** (Mace, Sacred Flame, +6 more) | Gone. They are the first rows of Attack and Cast on the sheet, which is one tap away (Decision 3). A tap on a foe still attacks with the first weapon, and a tap on the ground still moves: neither was the bar's | 2, then 3 (the die, the row, the foe); a tap on the foe is still 1 |
| **Feature chips** (Wild Shape 2/2) | Gone from the map. They are the rows of Features, the second section in a fight (Decision 4) | 2, then 3 (the die, the row, Use) |
| **Dash, Dodge, Disengage, Hide, Search** | Unchanged: rows of Move and of Defend and hide; all of them show under the Action filter | |
| **The time chips** (Action, Bonus Action, Reaction; Move 30 ft) | They become the filters themselves (Decision 5): the Action filter says "ready" or "spent", the Move filter says the feet left. The status line keeps the conditions, the lasting effects and the spell slots, as words | |
| **Whose turn it is, and the round** (`#turn-text`) | The order strip (`#order`): the lit chip is who is up, "You" marks mine, and a small "Round 2" stands at its start. It is now on the DM's screen too (it was a player's and a solo table's only); for the DM the small line under a claimed hero's name is its player's name | 0 |
| **A tap on the words opens Turns** | A tap on any chip that is not lit opens Turns, as today | 1 |
| **"Waiting for a reaction…", "Waiting for the DM", why a foe's turn is held, "You are down · Death saves …"** | The note over the die (`#wait-note`, `waiting.js`): one line, no button, there only while it has something to say. The round and the name are not repeated in it | 0 |
| **The long-turn timer** ("Still your turn, Jed · 1:33 · tap End turn") | The same note, as today. Its words end "· your sheet has End turn", and a tap on it opens the sheet with End turn outlined | |
| **Go to active** (the DM), **Back to Zaarth** (a player) | The lit chip of the order strip, and the die on a turn of mine (Decision 3): each selects the creature up, looks at it and opens its sheet. An aim lost by selecting another creature comes back as it does today (the same function). Key G still looks at it | 1, then 1 |
| **Answer for them** | Not part of the bar, and unchanged: it is the question's own line on the DM's screen, there only while a player is choosing (#1996) | |
| "Bring the others into the fight?", the last-line box, the note | They sit above the die, with no bar under them (`--turn-h` and `--turn-max` go) | |

### Decision 3: on a turn I run, the die opens that creature's sheet

Today a tap on the die fans out the arc, and the character is a second tap. With the bar gone that would put End turn three taps
away. So:

- **While the creature up is one I run, a tap on the die opens its sheet**: it is selected, looked at, and the Character screen
  opens. "I run" is: a hero I play (`plays`, the rule that lights the die's turn ring today), or, for the DM, a creature the
  monsters' AI is not playing (`#dm-auto` off, or a hero nobody has claimed with no stand-in). The ring is lit in exactly these
  cases (today it is not lit for the DM's hand-run monster; T1a lights it from the same answer), so the rule a person learns is
  one: **ring lit, the die is my sheet.**
- Every other place is on the strip of symbols across the top of the sheet, as today (Turns, Dice, Log, Setup, DM tools).
- At any other time the die opens the arc, as today.
- While an action waits for its confirm, the die confirms (#750). After a fold, the die returns to the place that folded (M2).
  Both come before this rule.
- The sheet does not open by itself when the turn starts. Setup, The menu, has "Open my sheet when my turn starts", off.

How a turn goes on a phone: the banner and the ring; the die; the sheet. A row that needs no target (Dodge, Dash, Second Wind) is
done and the sheet stays, with the budget changed. A row that needs the map folds the sheet to its handle (#1731); the target is
tapped; the die brings the sheet back as it was, the filter still chosen. End turn.

### Decision 4: the sheet has one order

The Character screen is one page that scrolls, in this order, for every creature (hero, monster, companion), on every seat, in a
fight and out of one:

1. **The head** (does not scroll): name and level, End turn (or Skip), Hit Points and Armor Class, then one line of conditions,
   lasting effects and spell slots.
2. **The filters** (Decision 5; do not scroll with the list).
3. **The list**, under plain headings, never folded:
   Explore · Attack · Features · Cast · Move · Defend and hide · In reach · Items · Companions · Reactions · Rest · Sheet.

- A section with nothing in it is left out, and the others keep their order. Out of a fight there is no Attack, Move or Defend and
  hide (as today), so Explore is first; in a fight there is no Explore or Rest, so Attack is first. It is one list either way.
- In a fight only what can be used now is shown (R29, kept); out of a fight greyed rows stay and say why.
- **Features comes before Cast** because it is short (Rage, Second Wind, Wild Shape) and a spell list is long: nobody scrolls
  twenty spells to reach Wild Shape (the problem #1863 solved with chips).
- **Heal is no longer a section.** It repeated rows of Cast, Features and Items; it is a filter now, and a row is on the page once.
- **In reach** is what stands on the map beside the creature (a lever, a chest: today's Use rows that are not items). **Items** is
  what is carried: its uses first, then the light, the hands, and the gear.
- **Sheet** is the reference part (abilities, skills, saves, features in words, the stat block of a monster, story), last.
- Rows inside a section keep today's order and today's looks, with the cost on each row ("Action", "Bonus", "Free"). The Cast
  section keeps its finder and its own sort.
- The choices an armed spell waits for (#750, part 2) are drawn at the top of the list, above the first heading, whatever filter
  is chosen.
- The accordion's bars and tiles, the "Costs your Action" bar and the strip of feature chips (`#ap-feats`) go.

### Decision 5: the filters

One set of buttons, in two labelled parts, with **All** first. **Exactly one is chosen** (a radio group); a tap on another
switches to it; a tap on the chosen one changes nothing.

| Part | Filters | What it shows |
|---|---|---|
| | **All** | The whole list |
| **By time** | **Action**, **Bonus Action**, **Reaction**, **Free** | Every row that costs that, from every section, under its section's heading. Free is what costs none of the three (a row whose time is `free`, as its badge says today). Reaction shows the standing instructions and what waits |
| **By kind** | **Attack**, **Cast**, **Heal**, **Move**, **Defend**, **Item**, **Feature**, **Explore**, **Companion** | That section alone. Heal shows the healing rows of every section. Item shows In reach and Items |

- **A creature's set does not change during a fight.** A kind the creature has none of is left out for it (a fighter has no Cast).
  A filter with nothing to show now stays in its place, dimmed; chosen, the list says why in the engine's words ("Odessa has used
  her Bonus Action this turn.") with **Show all** beside it. So the buttons never move under a thumb.
- **The budget is on the filters.** On the creature's own turn Action and Bonus Action carry a small second line, "ready" or
  "spent" (with a filled or an empty dot), "1 attack left" during an Attack action, "2 ready" under Haste. Reaction carries it
  through the whole fight. Move carries "30 ft left". Out of a fight there is no second line.
- **The chosen one is plain** in four ways: it is filled with the accent colour, it has a tick before its name, it is the checked
  radio (`aria-checked`), and the list starts with a line in words, "Showing: Bonus Action (2)" with **Show all** at its end.
  With All chosen there is no such line. Chosen is a fill and a tick; ready and spent are the small second line; so a chosen,
  spent filter reads as both.
- **A new turn starts on All**, and so does another creature's sheet. During a turn the choice stays, through a fold and back.
- Keys on a computer: the digits choose the filters in order (they chose the groups), and the arrow keys move within the group.

**On a computer** (the column shape, 900 px and wider) the filters are a rail down the left side of the Character screen, 112 px
wide, one button to a line, the two parts under small headings; the list is to its right and is the only thing that scrolls. The
column keeps its width.

```
+----------------------------------------------+
| Odessa  Level 1 Cleric           [ End turn ] |
| 10 / 10 HP   AC 18    Bless (C) · L1 slots 2/2|
+-----------+----------------------------------+
|   All     | Showing: Bonus Action (2) Show all|
| BY TIME   | CAST                              |
|   Action  |  Healing Word            [Bonus]  |
|    ready  |  Level 1 · 60 ft · heal 2d4+3     |
| ✓ Bonus   |  Shield of Faith         [Bonus]  |
|    ready  |  Level 1 · 60 ft · +2 AC          |
|   Reaction|                                   |
|    ready  |                                   |
|   Free    |                                   |
| BY KIND   |                                   |
|   Attack  |                                   |
|   Cast    |                                   |
|   Heal    |                                   |
|   Move    |                                   |
|    30 ft  |                                   |
|   Defend  |                                   |
|   Item    |                                   |
+-----------+----------------------------------+
```

**On a phone** (the sheet shape) the filters are two rows under the head: the first is All and the four times, which fit 390 px
without scrolling ("Bonus" for Bonus Action); the second is the kinds, which scrolls sideways when there are more than fit, with
the fade and the ‹ › the status line uses today (#1751). Buttons are 44 px high. The list under them is the only thing that
scrolls up and down, and by the sizes of today's head it has about 300 px (the open group has about 170 px today); T3 measures it.

```
+--------------------------------------+
| Odessa                  [ End turn ] |
| 10 / 10 HP  AC 18   L1 2/2           |
| [All][Action][✓Bonus][Reaction][Free]|
|       ready   ready    ready         |
| [Attack][Cast][Heal][Move][Defend] › |
| Showing: Bonus Action (2)   Show all |
| CAST                                 |
|  Healing Word               [Bonus]  |
|  Shield of Faith            [Bonus]  |
|               ( die )                |
+--------------------------------------+
```

Two rows and not one: a single row of fourteen would hide every kind off the edge (R19: "there's no indicator that there are
more … I'd prefer to get down to just a few").

### Decision 6: a creature the DM runs

The DM's screen in a fight, with no bar:

- **The order strip is along the top**, as on a player's screen (this is also item 2 of #2029, "no turn order on the DM's screen").
- **Monsters the AI plays:** nothing to press. The lit chip moves; the note says "Goblin Warrior 2 acts · tap to skip", as today.
- **A creature the DM plays by hand** (a monster with the AI off, a hero nobody has claimed): the die's
  ring lights. The die, or the lit chip, opens its sheet. It is the same sheet in the same order with the same filters: the head
  with its exact Hit Points and End turn; Attack (Multiattack, Scimitar, Shortbow), Move, Defend and hide, Reactions; its stat
  block under Sheet. A row is tapped, the target is tapped, the die brings the sheet back, End turn.
- **Another player's turn:** the die opens the arc, as at any time that is not the DM's turn. The lit chip opens that hero's sheet,
  where End turn's place holds "Skip Zaarth's turn".
- **Answer for them**, the held free move ("Move" and "Don't move" in the aim bar, #1990) and the to-do tray are unchanged.

## What this replaces

- `one-token-menu.md`: Decision 1's turn line and "the turn line … with End turn at its right" (Decision 7); "what a quick tap
  does" while the ring is lit; Decision 4d's accordion for the Character screen only (Setup, Log and chat keep it; DM tools is
  #2021's); the build notes of #717, #1863, #1875 and #1878 where they speak of the turn line (the Wild Shape way out, #1878, is
  the first row of Features).
- `table-ui.md` Decision 6 and `player-screen.md` Decision 1, where they put a turn bar or an action panel on the map.
- #2017 orders "the quick bar's first": after T1b there is no quick bar; the tap on a foe and the Attack section keep its order.

## Build stages

Each stage is one pull request, client only. Every one: `npm test`, `npm run build`, `node scripts/preflight.mjs --smoke`, and
pictures at 1280 x 800 and at 390 x 844 with touch, looked at. T1a and T1b go to main in one train, so the live table never has
the bar gone and its jobs not yet moved.

**T1a. The bar's jobs get their new homes** (the bar still stands).
- Files: `packages/client/app.js`, `drawer.js`, `tracker.js`, `waiting.js`, `actionpanel.js`, `style.css`;
  `scripts/smoke/lib.mjs`, a new pass `scripts/smoke/turnsheet.mjs` with its entries in `scripts/smoke.mjs` and
  `.github/workflows/smoke.yml` (`packages/client/test/smoke-matrix.test.js` checks the two agree); tests below.
- Build: a pure `turnHome(S, { plays, dm, auto })` that says `sheet` or `arc`, and the die's tap and its turn ring follow it (the tap after the confirm
  and the fold); the order strip on the DM's screen, with the round at its start and the player's name under a claimed hero
  (`orderChips`); the lit chip opens the sheet of the creature up for one who may end or skip its turn; `#c-end` shows "Skip …"
  with the two-tap ask for the DM on another player's turn; the words the strip does not say go to the note (a pure
  `noteWords(S, tl, why)` in `waiting.js`); `endTurnUi(page)` in `lib.mjs` (the die, then `#c-end`).
- Tests: `test/turnhome.test.js` (a hero of mine, another player's, a foe with the AI on and off, an unclaimed hero, an action
  waiting, a fold), `order-strip.test.js` (the DM's chips, the round), `waiting.test.js` (each wording).
- Smoke: `turnsheet` at both sizes, solo and a hosted table with one player: the die opens the sheet of the hero up; `#c-end` ends
  the turn; the DM sees the strip; the lit chip opens a foe's sheet with the AI off; Skip asks twice. Also `drawer`, `menuclose`,
  `dmhero`, `reactions`.

**T1b. The bar goes.**
- Files: `index.html` (`#turnline`, `#set-quick`), `app.js` (`showTurnLine`, `showQuick`, the handlers of `#btn-end`, `#turn-go`,
  `#turn-text` and `#turn-quick`, the two observers of its height, `turnButton`, the boxes over the map), `actionpanel.js`
  (`quick`, `feats`, `runQuick`, `quickRows`, `quickPlan`, `noFoeInReach`), `drawer.css`, `actionpanel.css`, `style.css`,
  `scenes.css`, `waiting.css`, `keys.js` (words only); the fourteen smoke passes that touch it: `actionpanel`, `classfeatures`,
  `companions`, `dmhero`, `drawer`, `followfight`, `legendary`, `link`, `nametap`, `newversion`, `paneltabs`, `solo`, `spellcard`,
  `tvsize` (each `#btn-end` becomes `endTurnUi`, each quick action its row on the sheet).
- Tests: `groups.test.js` (the quick-action cases go; `featurePlan` stays until T3), `phone-turns-1837.test.js`, `armedtap.test.js`,
  `taps1820.test.js`; a line in `turnsheet`: no `#turnline` in the page on any seat, and nothing but the note between the die and
  the map.

**T2. The sheet's plan, as data** (no page change).
- Files: `packages/client/actionpanel.js`, `packages/client/test/sheetplan.test.js`.
- Build: `SECTION_ORDER`, `FILTERS`, and a pure `sheetPlan(S, e, G, { filter, budget })` over `groupsFor`'s answer: the filters
  (`{ id, part, label, short, sub, state: ready | spent | none, dim, on }`), the sections (`{ id, label, rows }`, each row once),
  the line of words, and the reason when the chosen filter is empty. It reuses `costRows`, `bonusRows`, `healsRow`, `offered`.
- Tests: for a fighter, a cleric, a druid, a goblin and a hero who is down, in a fight (own turn, another's) and out of one: the
  order; no row twice under All; each filter's rows; ready and spent after an action; a filter with nothing and its reason; a
  creature's set of filters the same through a fight.

**T3. The page: the rail, the rows, one list.**
- Files: `packages/client/actionpanel.js` (the page part), `actionpanel.css`, `index.html`, `app.js` (only where it opens a group:
  the Rest chip, the armed choices), `accordion.js` if a helper is left unused, `scripts/smoke/lib.mjs` (`panelTab`, `openGroup`,
  `rowOf` and `paneOf` pick a filter and read the list, under their old names, so the passes that go through them are not
  rewritten); the passes that read the bars themselves: `paneltabs`, `actionpanel`, `classfeatures`, `dieconfirm`, `upcast`,
  `imbue`, `items`, `hands`, `reactions`, `restcard`, `tvsize`.
- Build: Decisions 4 and 5 from `sheetPlan`; the bars, tiles, cost bar, `#ap-feats` and the buttons of `#c-res` go.
- Tests: `phone-sheet.test.js`, `accordion.test.js`, `menusections.test.js` where they name the sheet's bars. Smoke: a new step in
  `turnsheet` at both sizes and at Large text: every filter is whole on the screen or reached by the row's own scroll, 44 px, clear
  of the die; exactly one is checked; choosing Bonus Action shows the line of words and only Bonus rows; the list is the only
  thing that scrolls up and down; the rail's buttons are in the same places after an action is spent.

**T4. Keys, sizes, the setting, the help.**
- Files: `packages/client/app.js`, `keys.js`, `settings.js`, `index.html`, `hints.js`, `style.css`; `docs/specs/one-token-menu.md`,
  `table-ui.md`, `player-screen.md` (one line each: "superseded by turn-from-sheet.md"), this spec's build notes, `docs/DEBT.md`.
- Build: digits and arrows on the filters; "Open my sheet when my turn starts" (off); the first-turn hint ("Your turn: the die
  opens your sheet"); the TV and Large sizes; a landscape phone.
- Tests: `keys.test.js`, `hints1750.test.js`; smoke `keys`, `tvsize`, `turnsheet` with the setting on.

## Risks

- **End turn is two taps, not one.** It is the cost of the request. Key N, and the note's nudge on a long turn, soften it.
- **A phone's sheet covers the map.** It folds for every aim (as today), and the die brings it back; the tap on a foe and on the
  ground never needed it.
- **T1b touches fourteen smoke passes.** `endTurnUi` makes most of them a one-line change; the pass list is in the stage.
- **Wild Shape is three taps where the chip made it two** (#1863). Features is second in a fight to keep it on the first screen.

## Questions for the owner

1. **A note over the die.** One line, no button, only while the table waits for something ("Waiting for a reaction…", "Goblin 2
   acts · tap to skip"). Default: it stays, because without it a waiting player is told nothing (the rehearsal's own finding).
2. **Should the sheet open by itself when my turn starts?** Default: no, because on a phone it covers the map; a setting turns it
   on.
3. **One filter at a time, or a time and a kind together** (Bonus Action and Cast)? Default: one at a time, as he said it ("when I
   pick one filter … the others you can switch between them").
4. **On a computer, should the sheet stay open beside the map through my turn?** Default: no. It folds for an aim and the die
   brings it back, the same as a phone; a menu that stays was taken out on his word (#888).

## Build notes (T4)

- **Keys.** The digits choose the filters drawn, in order (1 to 9). On a filter, the arrow keys, Home and End move and choose (`radioStep`, `keys.js`); Tab goes into the filters once,
  at the chosen one. The drawer leaves those keys to the filters (`drawer.js`), and the walk keys never see them.
- **The setting.** Setup, "Open my sheet when my turn starts", off, kept on the device (`hextable.sheetOnTurn`). "My turn" is the die's own rule (`turnHome`): a hero I play, or for the
  DM a creature run by hand. It does not open over another page of the menu, a question or an aim, nor on joining a table in the middle of a turn.
- **The hint.** "Your turn: the die opens your sheet." once on a device (`hextable.turnTold`), at the first such turn, when the setting is off.
- **A phone on its side** (500 px high or less, the column shape): two filters on a line, so All and the four times show without a scroll, and the rail ends above the die, which takes
  the bottom-left corner there. The kinds are reached by the rail's own scroll. The list keeps the full height, about 210 px at 844 x 390.
- **TV and Large** need no rule of their own: the drawer is zoomed, and at Large on a computer the rail scrolls by itself.
