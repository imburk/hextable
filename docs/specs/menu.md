# Spec: one menu for the table screen

Status: draft by an agent (#2060), 22 December 2026; not yet reviewed by the owner. Stages M1 and M2 are built (#2063; see "Build
notes" at the end), and so are M3 and the small fix F2; M4 is not, and F1 went with the note it fixed. The picture is [`mockups/menu.html`](mockups/menu.html) (open the
file in a browser; nothing in it runs the game).

Where this spec and [`turn-from-sheet.md`](turn-from-sheet.md), [`one-token-menu.md`](one-token-menu.md),
[`table-ui.md`](table-ui.md) or [`player-screen.md`](player-screen.md) differ, this one wins. What it replaces in each is listed
under "What this replaces". It is written against the screen as it stands after `turn-from-sheet.md`'s stages T1a to T4 (the bar above
the die gone, the sheet's one order and its filters): those stay as built, except the three things named below.

## What the owner asked

Isaac's notes of 22 December 2026, after wandering Cliff Keep on the live site (hextable-ops `notes/isaac-notes-2026-12-22.md`,
items 5 to 10):

- Note 5: He does not like End turn plastered over the top of the character sheet on his turn; hiding the sheet should take an effort: a
  pull-out (hamburger or a slide-out icon).
- Note 6: "I love the die menu but is it me just holding onto what I consider a clever idea? Perhaps that's the icon in the top left that
  pulls out the standard menu?"
- Note 7: The connection button next to it: its text falls off the bottom of the screen.
- Note 8: Clicking the dialogue opens it at the top of the screen.
- Note 9: The combat tracker across the top of the screen: he prefers the one in the pull-out.
- Note 10: "Perhaps my overall menu needs some work, thoughts?"

## The answers, in short

| Note | Answer | Where |
|---|---|---|
| 5 | End turn leaves the head of the sheet. On a turn I run it is one button beside the die, in the same place whether the sheet is out or in. The sheet is a pull-out of its own, and the die is its handle; it never comes out by itself | Decisions 2 and 3 |
| 6 | Both. The die stays where it is and does one job: act now (confirm, my sheet). The fan of symbols round it goes. A menu button in the top left pulls out a standard menu: a list of named places | Decisions 1 and 2 |
| 7 | A bug, fixed now (F1): the note opens above its button when there is no room below. In the redesign the connection is a line of words at the foot of the menu, and nothing pops up | F1, Decision 5 |
| 8 | Fixed now (F2): with a mouse the box opens just above the button that opened it. On a touch screen it stays at the top, where the keyboard does not cover it | F2, Decision 5 |
| 9 | The strip across the top goes on every seat. Turns, in the menu, is the one tracker. What is left on the map is one chip beside the menu button that says the round and who is up; a tap on it opens Turns | Decision 4 |
| 10 | Yes. Today there are five ways in (the die's fan, the strip of symbols, the strip of turns, the chips beside the die, the sheet's own head). This spec leaves two handles, each with one job, and four small things beside them | Decision 1 |

## Where we are

Looked at in the running game (the branch of #2059, `70629bd`, headless Chrome): a hosted table as the DM at 1280 x 800 and a solo
table on a phone at 390 x 844 with touch, in a fight and out of one. Pictures are on the lead's machine in
`/home/claude/wt/2060-menu-shots/` (`today-*.png`).

Every control on the table screen today, by where it stands. "DM" and "player" are said where a control is one seat's only; a solo
table has both. Things that only say something (the banner, the note over the die, the last-line box, the offline bar, the toast)
are listed last.

| Where | Control | What it does today | Seats |
|---|---|---|---|
| Bottom centre | **The die** (`#btn-menu`; a corner by Setup; bottom left on a phone held sideways) | A tap fans out the arc. On a turn I run (ring lit) it opens that creature's sheet. While an action waits it confirms. After a fold it brings back the page that folded. It carries the health ring, the turn ring and a badge when something waits | All |
| Round the die | **The arc** (`#menu-arc`, `menuarc.js`) | A fan of round symbols with no words: each character I play, Turns, Dice, Log and chat, Setup, DM tools, More | All |
| Beside the die | **Connection** (`#link-dot`, `linkdot.js`) | A shape for good, shaky or lost. A tap opens a note of words under it, which at 800 px high ends 44 px below the screen's edge (note 7) | A table with a server |
| Beside the die | **Say** (`#chat-open`) | Opens the box "Say something" (`#qchat`), which is at the top of the screen (note 8) | All who may speak |
| Beside the die | **Undo, Redo** (`#btn-undo`, `#btn-redo`) | Shown for 8 s after an action | DM |
| Beside the die | **…** (`#pace-wait`) | Skips what is being played out | All |
| Beside the die | **Ways back to a card** (`#adv-chip`, `#rest-chip`, `#sr-chip`, the rewards and defeat chips, `#btn-scene`) | Each reopens one card that was put away | Whoever has the card |
| Top | **The order strip** (`#order`, `tracker.js` `orderChips`) | In a fight: the round, a chip for each turn, the lit one who is up. The lit chip opens that creature's sheet for whoever may end or skip its turn; any other chip opens Turns | All |
| Top | **The aim bar** (`#hint`) | What is armed, Cancel, the height steps | Whoever aims |
| Right edge | **Party** (`#cam-party`), **Fly** (`#cam-fly`), the camera buttons (`#cam`, when Setup turns them on) | Walk the whole party; choose a height; turn and zoom | As each applies |
| The menu (`#drawer`: a column 420 px wide on the left on a computer, a sheet that rises from the bottom on a phone) | **The strip of symbols** (`#menu-strip`) | The same places as the arc, as symbols, with ‹ and › when they do not fit | All |
| | **Back, the title, ×** (`#drawer-head`), the handle on a phone | Up a level; close | All |
| | **Waiting for you**, the to-do cards, **Pick who you play**, the characters (`#party`) | On the first level | As each applies |
| | **Character** (`#sheet`, `actionpanel.js`) | The head with **End turn** (`#c-end`; for the DM on a player's turn "Skip Zaarth's turn"), the filters, the one list | All |
| | **Turns** (`#tracker`, `tracker.js`) | The fight in order with health, conditions and the DM's buttons (−, +, Skip turn, Sheet); the party out of a fight | All |
| | **Dice**, **Log and chat**, **Setup** (with Arrange and Leave the table), **DM tools**, **About**, Help and feedback | Pages of sections | All; DM tools the DM |
| Over the map, words only | The banner "Your turn", the note over the die (`#wait-note`), the last line (`#lastline`), "Bring the others in?" (`#join`), the health note, the offline bar, the DM's to-do line | | |

What is wrong with it, in his words and ours:

- **Two things open the same places and neither has words.** The arc and the strip are both rows of symbols for the same pages. A
  new player has to learn seven pictures before the first tap means anything.
- **The die does four jobs** (the fan, my sheet, confirm, come back), and which one depends on whose turn it is.
- **Turn order is in two places** (the strip, Turns), and the strip takes the top of a phone for the whole fight.
- **End turn is at the top of a sheet** that covers the map on a phone, far from the thumb that just confirmed with the die.
- **The row beside the die is a mix**: a status (connection), a way in (say), tools (undo) and ways back.

## Rules that bind this design

- **No engine change.** Everything is read from what the client already has. Nothing new is kept in the game's state and nothing new
  is sent to anyone, so no `twin()` test is owed. The turn chip shows only what the strip shows today (`orderChips`,
  `screenTurnLine`): an unseen creature's turn is still "Someone unseen".
- **Phone first.** 390 x 844 with touch is the design size, 1280 x 800 the second. Every target is at least 44 px.
- **One overlay at a time** (one-token-menu, Decision 2): the menu and the sheet are never both out, at any size.
- **Nothing reopens by itself**, and a pull-out that folded for an aim comes back by its own handle.
- **Not colour alone**, and greyed things say why, as today.
- **The inside of every page is untouched**: the sheet's order and filters (`turn-from-sheet.md`), the tracker's rows, Dice, Log and
  chat, Setup, DM tools. This spec moves the ways in.

## Decisions

### Decision 1: two handles, each with one job

| Handle | Where | Its one job |
|---|---|---|
| **The menu button** (`#menu-open`: three lines, and the word "Menu" on a computer) | Top left, on every seat, at every size | **Everything that is not my character**: Turns, Dice, Log and chat, Setup, DM tools, About. It pulls a panel out of the left edge |
| **The die** | Where it is today | **Act now**: confirm what waits; otherwise my character's sheet. It pulls the sheet out of its own edge |

Beside them, and nothing else that can be pressed stands on the map by default:

- **The turn chip** (`#turn-chip`), right of the menu button, in a fight only (Decision 4).
- **End turn** (`#turn-end`), beside the die, only on a turn I run (Decision 3).
- **Say**, beside the die (Decision 5).
- **What comes and goes**: Undo and Redo for 8 s after an action, the three dots while something plays, a way back to a card that was
  put away. They stay beside the die, as today.
- The aim bar while something is aimed, and Party, Fly and the camera buttons at the right edge, are tools of the map and are not
  changed.

### Decision 2: the die stays, the fan goes (note 6)

His question was whether he is holding on to a clever idea. The answer is that there were two ideas in it, and one of them is good.

- **Kept: the die as the thumb's button.** It is where the hand already is. It confirms an attack (#750), it shows my health and
  that it is my turn, and it is the one thing on a clean screen that says "this is a game". Moving it to the top left would put the
  most-pressed button of a fight in the corner a thumb reaches worst on a phone, and would put confirm and Setup on one button.
- **Dropped: the fan of symbols.** That is the part that asks to be learnt. Seven pictures with no words, in places that change with
  the count, for pages that are not pressed often. A standard menu with names does this better, and he said so.

So, in order, a tap on the die:

1. **confirms**, while an action waits for it (#750, unchanged);
2. **brings the sheet back**, after it folded for an aim (unchanged);
3. otherwise **pulls out the sheet of my character**, in a fight and out of one, on my turn and off it. "My character" is the
   creature I run that is up, or else the one selected, or else the first I play. For the DM it is the creature run by hand that is
   up, or else whatever creature is selected (a monster's sheet is its stat block and its rows).

A tap on the die while the sheet is out puts it away. The ring's meanings do not change. The badge that says something waits moves
to the menu button, because what waits is in the menu.

The rule a person learns is one sentence: **the die is my character, the corner is everything else.**

One who plays more than one character (a solo table, a player with a familiar or two heroes) switches with the round symbols at the
top of the sheet, which are the same symbols the strip starts with today. A tap on a creature on the map still selects it.

### Decision 3: the sheet is a pull-out, and End turn is beside the die (note 5)

- **The sheet is its own panel**, not a page of the menu. On a phone it rises from the bottom, as today. On a computer it is a column
  420 px wide on the **right**, so the two pull-outs have two edges: the menu from the corner on the left, the sheet from the die.
  (A phone held sideways has the column shape.) Party, Fly and the camera buttons move in by its width, as they do today for a
  column.
- **It comes out only when pulled**: by the die, by a drag up on the die, by a row of my characters in the menu, or by Sheet on a row
  of Turns. It does not open when a turn starts. Setup keeps "Open my sheet when my turn starts", off, for one who wants it.
- **It is put away** by the die, by its handle (a drag down on a phone), by × or Escape, and it folds for a row that needs the map,
  as today. What a tap on the map does while it is out is not changed.
- **End turn leaves the sheet's head** (`#c-end` goes). The head is the name, Hit Points, Armor Class and the status line, and it is
  one line shorter.
- **End turn is one button beside the die** (`#turn-end`), filled with the accent colour, at least 44 px high and 96 px wide, 12 px
  from the die, on the side away from the chips (the left, when the die is in the middle). It is there only while the creature up
  is one I run: the rule that lights the die's ring (`turnHome`), and it stays when that creature drops to 0 Hit Points on its own turn, the ring dark
  (`turnMine`). It is in the same place whether the sheet is out or in, so a turn
  ends with one tap, not two, and never from the top of the screen. Key N still ends the turn.
- With the die in a corner, End turn stands above it.
- **The DM on another player's turn** has no End turn beside the die. Skip turn is the button already on that hero's row of Turns
  (`data-do="skip"`, which sends at once today); M2 gives it the second tap the sheet's had (#1809).
- It is **not the bar come back** (`turn-from-sheet.md`, Decision 1): it is one button with two words, on the die's own line, and
  nothing else may be added to it. A stage that wants a second thing beside the die on a turn puts it on the sheet.

```
 a phone, my turn, sheet in            a phone, sheet pulled out
+--------------------------------+    +--------------------------------+
| [≡] Round 2 · Your turn: Brenna|    | [≡] Round 2 · Your turn: Brenna|
|                                |    | ..........  ====  ............ |
|            (the map)           |    | (B)(P)(O)(T)   Brenna          |
|                                |    | 12 / 12 HP   AC 18             |
|                                |    | [All][Action][Bonus][Reaction] |
|                                |    | ATTACK                         |
|                                |    |  Longsword            [Action] |
|  [End turn]  ( die )  [say]    |    |  [End turn]  ( die )  [say]    |
+--------------------------------+    +--------------------------------+
```

### Decision 4: one tracker, in the menu (note 9)

- **The order strip goes**, on every seat. It was put on the DM's screen two days ago (T1a) and he has now seen it there.
- **Turns is the tracker**, a page of the menu, as it is today: the round, every turn in order, health, conditions, and for the DM
  the buttons on each row. Nothing in it changes but its two new jobs below.
- **The turn chip** (`#turn-chip`) stands right of the menu button through a fight. It is one line: "Round 2 · Goblin Warrior 3 ·
  you in 2", or "Round 2 · Your turn: Brenna" (filled, with a dot before the words), and for the DM "Round 2 · Zaarth (Jed)" or
  "Round 2 · Skeleton 2 · you run it". The words are the ones `screenTurnLine` makes today. On a phone it takes the width that is
  left and cuts the name with an ellipsis, never the round or "you in 2". **A tap opens the menu at Turns.**
- Why a chip and not nothing: who is up, and how long until me, has to be read with no tap. That was the finding of the 20 December
  rehearsal, and the strip was its answer; the chip keeps the answer in 44 px by one line instead of a strip of every name.
- **The strip's other jobs** move to Turns, where the buttons already are: a tap on a row's name picks that creature (`pick`), and
  on the row that is up M2 makes it look at the creature too (what "Go to active" did; key G as today); Sheet on a row pulls out
  that creature's sheet; Skip turn is on the row for the DM.
- Out of a fight there is no chip, and the first row of the menu is Party (the same page, which lists the party then).

### Decision 5: the menu (notes 6 and 10), and where the small things go (notes 7 and 8)

**The menu is a list of names.** Its first level, top to bottom:

| Row | Second line | Notes |
|---|---|---|
| **Waiting for you** | The to-do cards, a handout not yet opened | Only when something waits; the menu button carries its count |
| **Pick who you play** | | Only until a player has a character |
| **Turns** (in a fight) or **Party** | "Round 2 · Skeleton 2", or the party's health | The one tracker |
| **My characters**, a row each | "12 / 12 HP · Fighter 1" | A tap pulls out that sheet (the menu closes). The same as the die |
| **Dice** | The last roll | |
| **Log and chat** | The last line; a mark for a new handout | |
| **Setup** | | Arrange and Leave the table are in it, as today |
| **DM tools** | "Waiting (2)" | The DM. Its own index of sections, as today |
| **About**, **Help and feedback** | | |
| *at the foot* **Connection: Good** | "48 ms. The DM's connection: good" | The shape, the word and the sentence of today's note, as a line. No button, nothing pops up |

- A row opens its page in the same panel, with Back and the title at the top, as the menu's levels work today. The rows are the
  ones the page already has (`#menu-root`), drawn as a list again; the strip of symbols and its ‹ › go.
- **On a computer** the menu is a column 420 px wide on the left, as today. **On a phone** it slides in from the left edge, the
  full height, the width of the screen less 44 px, with the map dimmed beside it; a tap on what is left of the map closes it.
- **× is where the menu button was.** The same corner opens it and closes it. Escape and key M work as today.
- **After a fold** (a DM tool that needs the map) the menu button shows a small "back" mark and brings the page back, as the die
  does for the sheet. Each handle returns its own panel.
- **Arrange** orders and hides the rows of the list (the same choices, the same keys on the device).
- **The connection** (note 7) leaves the row beside the die. While it is good it is only the line at the foot of the menu. When it
  is shaky or lost, the menu button carries the triangle or the crossed square with its word, and the offline bar says the rest, as
  today. For the DM, each player's connection is on that player's row of Turns, as today.
- **Say** (note 8) stays beside the die: it is something to do now, and one tap to talk was asked for (#1816). The box it opens is
  just above the button on a screen with a mouse, and at the top on a touch screen, where the keyboard does not cover it; there the
  button stays lit while the box is open. Key T as today.

### Decision 6: the screen, seat by seat

**A phone player, exploring:** the menu button (top left), the die, Say. Nothing else.
**A phone player, in a fight, not my turn:** the menu button, the chip "Round 2 · Goblin Warrior 3 · you in 2", the die, Say.
**A phone player, my turn:** the chip is filled, the die's ring is lit, End turn stands beside the die. The die pulls out the sheet.

**A desktop DM, preparing:** the menu button with "Menu", the die, Say; Undo and Redo for 8 s after each action. DM tools is two
taps (Menu, DM tools), and stays open beside the map while the DM works in it, as today.
**A desktop DM, in a fight:** the chip "Round 2 · Skeleton 2"; a tap on it opens Turns on the left, which may stay open through the
fight. A creature run by hand: the ring lights, End turn stands beside the die, the die pulls its sheet out on the right, and Turns
closes (one overlay at a time; question 3 below).
**A table on a TV, or Large text:** the same things, zoomed as today.

## The two small fixes that ship first

Neither waits for the redesign, and neither is undone by it.

**F1. The connection note stays on the screen** (note 7).
- **Files:** `packages/client/linkdot.js`, `packages/client/test/linknote.test.js` (new), `scripts/smoke/link.mjs`.
- Build: `place()` puts the note under the button only when it fits; otherwise above it (measured at 1280 x 800: the note's top is
  at 780 and its bottom at 844, under a button beside the die). The sum is a pure `notePlace({ btn, noteH, viewH, k, edge })`.
- Tests: the new test (room below, no room below, Large text, a notch). Smoke: `link` gains a line at both sizes: the open note is
  whole on the screen. Keep green: `link`, `tvsize`.

**F2. The say box opens by its button** (note 8).
- **Files:** `packages/client/style.css`, `scripts/smoke/seating.mjs`.
- Build: `#qchat` under `@media (hover: hover) and (pointer: fine)` sits just above the row beside the die, 560 px wide at most; on
  a touch screen it stays at the top (#1816's reason: a phone's keyboard). `#chat-open` is lit while the box is open, on both.
- Smoke: `seating` gains a line at 1280 x 800: the open box is within 80 px of its button and whole on the screen. Keep green:
  `seating`, `tvsize`, `keys` (T opens it).

## Build stages

Each stage is one pull request, client only. Every one: `npm test`, `npm run build`, `node scripts/preflight.mjs --smoke`, and
pictures at 1280 x 800 and at 390 x 844 with touch, looked at. M1 and M2 go to main in one train, so the live table never has two
menus or none.

**M1. The new ways in** (the old ones still stand).
- **Files:** `packages/client/index.html`, `app.js`, `drawer.js`, `drawer.css`, `tracker.js`, `style.css`, `menuplan.js` (new);
  `packages/client/test/menuplan.test.js` (new), `turnhome.test.js`; `scripts/smoke/lib.mjs`, a new pass `scripts/smoke/menu.mjs`
  with its entries in `scripts/smoke.mjs` and `.github/workflows/smoke.yml` (`packages/client/test/smoke-matrix.test.js` checks the
  two agree).
- Build: a pure `menuPlan(S, { dm, plays, fight, waiting, link })` that gives the rows of the list (id, name, second line, badge) and
  the turn chip's words; `dieHome(...)` over `turnHome` (confirm, back, sheet). `#menu-open` and `#turn-chip` in the top left;
  `#turn-end` beside the die; the menu's first level drawn as the list, with the connection line at its foot. The arc, the strip of
  symbols, the order strip, `#c-end` and `#link-dot` are still there.
- Smoke: `menu`, at both sizes, solo and a hosted table with one player: the button opens the list and × in the same corner closes
  it; every row is at least 44 px and opens its page; the chip says the round and who is up and opens Turns; `#turn-end` is there
  only on a turn I run, is clear of the die and of the chips, and ends the turn; nothing scrolls sideways at 390 px. `endTurnUi` in
  `lib.mjs` taps `#turn-end`. Keep green: `turnsheet`, `drawer`, `menuclose`, `menushift`, `dmhero`, `waitnote`, `tvsize`, `keys`.

**M2. The old ways out.**
- **Files:** `packages/client/index.html` (`#menu-arc`, `#menu-strip`, `#order`, `#c-end`, `#menu-badge`), `app.js`, `drawer.js`,
  `drawer.css`, `style.css`, `actionpanel.js` (the head), `actionpanel.css`, `tracker.js` (`orderHTML`, `keepInView` go; the second tap on a
  row's Skip, and the look at the creature up), `linkdot.js` (`mountDot` becomes the line; `#link-note` goes), `linkdot.css`, `menuarc.js` (deleted),
  `hints.js` and `keys.js` (words); tests `menuarc.test.js` (deleted), `order-strip.test.js`, `menutokens.test.js`,
  `closemenu.test.js`, `drawer.test.js`, `turnhome.test.js`; `scripts/smoke/lib.mjs` (`openMenu`, `openArc`, `openChar`, `chip`,
  `chipPick`, `foldArc`, `tapDie` keep their names and go through the list and the die, so the sixty-odd passes that use them are
  not rewritten); the passes that name the removed parts themselves: for the arc `cancelaim`, `companions`, `dice`, `dmoverride`,
  `drawer`, `formation`, `healthbars`, `levelup`, `link`, `menuclose`, `menushift`, `multiplayer`, `open-saved`, `rewards`,
  `scenes`, `seating`, `timeline`, `todo`, `tvsize`, `windows`; for the order strip `dmhero`, `followfight`, `newversion`,
  `reactions`, `turnsheet`; for `#c-end` `actionpanel`, `paneltabs`, `solo`, `waitnote`.
- Build: the die follows `dieHome` at all times; the badge is on the menu button; the removed parts and their styles go.
- Smoke: a line in `menu`: none of `#menu-arc`, `#menu-strip`, `#order`, `#c-end`, `#link-dot` is in the page on any seat; the die
  out of a fight opens the selected character's sheet; a shaky link marks the menu button.

**M3. Two shapes: the menu from the left, the sheet from the die.**
- **Files:** `packages/client/drawer.js`, `drawer.css`, `actionpanel.js` (the symbols of my characters in the head),
  `actionpanel.css`, `app.js` (the insets the map and the right-edge buttons follow), `style.css`;
  `packages/client/test/drawer.test.js`, `phone-sheet.test.js`; `scripts/smoke/menu.mjs`, `drawer.mjs`, `menuclose.mjs`,
  `menushift.mjs`, `paneltabs.mjs`, `turnsheet.mjs`, `tvsize.mjs`, `pinch.mjs`.
- Build: the one panel takes its shape from its page. The sheet: a bottom sheet on a phone, a right column on a computer. Any other
  page: the left panel on a phone, the left column on a computer. The fold and the way back belong to the handle of each.
- Smoke: `menu` at both sizes and at Large text: the phone's menu comes from the left and leaves 44 px of map that closes it; the
  computer's sheet is on the right and Party and Fly are clear of it; `#turn-end` does not move when the sheet comes out; the two
  are never both out.

**M4. Keys, Arrange, the hints, the words.**
- **Files:** `packages/client/keys.js`, `menuorder.js`, `settings.js`, `hints.js`, `about.js`, `index.html`;
  `packages/client/test/keys.test.js`, `menuorder.test.js`, `hints1750.test.js`; `scripts/smoke/keys.mjs`, `symbol.mjs`,
  `interface.mjs`; `docs/specs/menu.md` (build notes), `docs/DEBT.md`.
- Build: Arrange over the list; a key for the sheet beside M for the menu; the first-visit hint ("The die is your character. The
  corner is everything else."), in place of the two it replaces; the help page's words.

## What this replaces

- `turn-from-sheet.md`: End turn in the sheet's head (`#c-end`, Decisions 2 and 4) is beside the die; "Skip Zaarth's turn" there is
  the row of Turns; the order strip and its lit chip (Decisions 2 and 6) are the turn chip and Turns; the die opens the arc "at any
  other time" (Decision 3) becomes the sheet at all times. Its order of sections, its filters, the note over the die and "the bar
  goes" all stand.
- `one-token-menu.md`: one token that opens everything (Decision 1) becomes two handles; the arc and the strip of symbols
  (Decision 4c) go; the layout at each size (Decision 5) is Decision 3 and 5 here. Its one overlay at a time, one tap clears, the
  die that confirms, the health ring, the dice and Arrange stand.
- `table-ui.md`: the drawer's way in (Decision 2 there). Its tracker, log and settings stand as pages.
- `player-screen.md`: the order strip across the top (what `one-token-menu.md` had already dropped and T1a brought back).

## Risks

- **The fan was the owner's own idea**, and he says he loves it. The mockup shows the screen without it so he can judge; it is
  kept as a setting, off (question 1).
- **End turn beside the die can be pressed by a thumb that meant the die.** 12 px between them, the side away from the chips, and the
  DM's Undo. If it happens at a real table, the answer is a second tap when the Action is unused (question 2), not moving it away.
- **M2 touches about thirty smoke passes.** The helpers in `lib.mjs` keep their names, so most of them change by a line or not at
  all; the list is in the stage.
- **The DM loses the row of every name across the top.** Turns stays open beside the map on a computer, which shows more than the
  strip did. On a phone the DM has the chip, and one tap.

## Decided for the owner

Each of these was the designer's call. Say the word and it changes.

1. **The fan of symbols round the die goes altogether.** Why: two ways into the same pages was half of the muddle, and a list with
   names needs no learning. The other choice: keep it as a setting, off.
   **The owner chose the other one** (22 December 2026: "b for now"). The fan is kept as a setting of this device, **off unless
   turned on**: Setup, The menu, "A tap on the die fans symbols round it" (`hextable.dieFan`). Off, everything in this spec stands.
   On, the die still confirms, puts the sheet away, brings it back after a fold and pulls it out on a turn I run; at any other time a
   tap fans the symbols round it (`menuarc.js`), and a second tap puts them away. The menu button works as it does with the setting
   off. A player who has still to pick a character gets the menu, where the pick is.
2. **End turn ends the turn at the first tap**, as it does today. Why: it always has, and a second tap every turn is a tax on every
   player to save a rare slip. The other choice: "Action unused: tap again" when the Action has not been spent.
3. **The menu and the sheet are never both out, even on a wide screen.** Why: one overlay at a time is his own rule, and a DM with
   Turns and a sheet both open has 440 px of map left at 1280. The other choice: allow both at 1200 px and wider.
4. **A turn chip stays at the top**, though he prefers the tracker in the pull-out. Why: who is up must be read with no tap, and one
   chip is not a tracker. The other choice: nothing at the top, and the note over the die says whose turn it is.
5. **The sheet is on the right on a computer.** Why: two pull-outs from one edge read as one menu with two buttons. The other
   choice: both on the left, as today.
6. **Note 5 is read as "the sheet stays tucked away until I pull it, and End turn is not on it".** If he meant that a sheet once out
   should be hard to lose, the change is that a tap on the map no longer closes it on a computer; nothing else here moves.
7. **Say stays beside the die**, and on a phone its box stays at the top. Why: the keyboard. The other choice: Say becomes the first
   row of Log and chat, two taps.
8. **The menu button is three lines, not a second die.** Why: two dice on one screen would be the die's four jobs over again.
9. **The connection is not on the map while it is good.** Why: a green dot that is always green is furniture.
10. **The DM skips a player's turn from that player's row of Turns**, not from the sheet. Why: the button is already there; it
    gains the second tap.

## Build notes

**M1 and M2 (#2063), built together.** What was settled in the building, and what was left:

- `menuplan.js` holds the pure parts: `menuPlan` (the rows and the connection line), `turnChip` (the chip's words, made from
  `screenTurnLine`), `dieHome` and `menuHome` (where each handle goes). The die has a fourth answer, `menu`, only when there is no
  creature to show (a player who has not picked a character): the menu is where "Pick who you play" is.
- The one panel still has one shape at each size until M3: a sheet from the bottom on a phone, a column on the left on a computer,
  for the menu and for the sheet. So on a phone the menu button stays above the sheet and is itself the x while the menu is out; on
  a computer the column covers the button and its own x stands at the head's left, where the button was (with Setup's "menu on the
  right" the x is on the right column). While the sheet is out on a computer the column covers the menu button and the chip, until
  M3 moves the sheet to the right; key M and the sheet's own x still work.
- The rows keep the order Arrange has (`menuorder.js`, M4's file): the characters come before Turns, not after it as Decision 5's
  table has it. About is a row at a table again, and Help and feedback opens that section of Setup. The second lines of Dice ("the
  last roll") and of Log and chat ("the last line") are not filled yet.
- The level "More" (`#menu-table`) is left in the page, empty and never opened: M2 does not name it among the parts that go.
  The strip's chips and markup (`orderChips`, `orderHTML`) and `keepInView` went with the strip.
- The note about the health ring, once on a device, is a line of the list (it stood above the arc).
- With no room beside the die before the sheet's column (Large or TV text, a narrow computer), Say, Undo and Redo stand in a row
  above the die.
- Keys: M puts the focus on the first row of the list, and on the list Left and Right move between rows as Up and Down do (they
  moved round the arc and along the strip); Enter opens a row; on a page Left or Backspace goes back to the list. M4 has the rest.
- After a fold each handle brings back its own panel. The die opening the sheet forgets a folded page of the menu (one memory).
- The aim bar stands under the top row (the menu button and the chip) at every size: 22 px lower in a fight than under the strip.
- The long-turn note ends "End turn is beside the die" (it said "your sheet has End turn"); a tap on it still opens the sheet.
- F1 and F2 (#2062) were merged in. F2 stands whole (the say box by its button with a mouse). F1's `notePlace` and its test went
  with the note it placed: M2 has no `#link-dot` and no `#link-note`, and the connection is a line of the menu.
- Left for M4, whose files they are: Setup still shows "Words under the symbols" and "Arrange the symbols" (the first does
  something only with the fan turned on); the first-turn hint still says only that the die opens the sheet (`hints.js`, pinned by its test).

**M3 (#2063), on the same branch.**

- `panelShape` (`menuplan.js`) is the pure rule: the sheet rises from the bottom on a phone and is a column on the right on a
  computer; every other page comes from the left, a column on a computer and the width of the screen less 44 px on a phone. Setup's
  "side" still chooses the menu's side; the sheet's column is on the other one. The panel's own x is in the corner the menu button
  was in at both sizes now. A change of shape while the panel is out (the die pressed over the list) is made at once, not slid.
- The sheet's column sets `--inset-r` (or `--inset-l`) to its width: Party, Fly, the camera buttons, the aim bar and the note over
  the die move in by it. The map does not move (#749), and the menu takes no room: the map beside it is dimmed.
- The sheet's column on the right runs to its foot, as the left one did, unless the die is in that corner; Say, Undo and Redo stand beside
  the die while there is room for them before the column, and otherwise in a row above it. On a
  phone on its side the chips in the top right corner stand beside the column.
**The fan as a setting (the owner's answer to question 1).** `menuarc.js` and its test are back as they were; `dieHome` answers
`arc` only with the setting on. The fan brings the symbols only: "Waiting for you", "Pick who you play" and the note about the
health ring stay in the list (the menu button's badge counts what waits), and holding a symbol does not open Arrange. The
page has no `#menu-arc` until the fan is first out, and none after the setting is turned off.

- With more than one character the sheet has their round symbols in its head, before its name (`#c-chars`): the rows the menu's
  list has. A tap switches the sheet to that character. In the head they take no line from the filters.
