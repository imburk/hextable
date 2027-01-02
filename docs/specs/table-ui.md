# Spec: table UI

Superseded in part by [`turn-from-sheet.md`](turn-from-sheet.md) (#2020): a turn is run from the character sheet, with no turn bar; where the two differ, that spec wins.

Status: draft by an agent, to be reviewed by the design owner. Issue #181
(the owner's notes after a play session in which the party was wiped); it
absorbs #173 (menu with Settings and About). **Amended 15 November 2026** (#347)
to the owner's answers to its seven questions and the wording of the defeat card:
six defaults and the card's words are confirmed, and one answer changed the design,
the rule for who leads the party (Decision 6; question 4). Two more items of the
owner's 15 November answers (body items 8 and 9 of #193, "Beej (lead 4)") are
recorded under "What the engine must add": a hostile cast at a party member
lands before the fight starts (E23), and spell kinds are tagged by hand (E12,
amended; a schema amendment).

Superseded in part by [`menu.md`](menu.md) (#2060): the way into the drawer is a menu button in the top left and a list of named places; its pages stand; where the two differ, that spec wins.

Covers what the player and the DM touch around the map: the slide-out drawer,
the combat tracker, the context action panel, what happens when a fight is
lost or won, the log, and where preferences and table settings live. It says
what the engine already gives, what it must add, and the order to build in.

Built (as of 16 November): T1, T2, T3, T4a, T4b, T4e, T4f (for casts only; since #585 a table rule: off, casts, or casts, attacks and `act`), T5e, T5c, T6e, T6c, T6g, T7e and T7c. T3b (the lead rule) is built in part: the engine and the formation popup let a player lead, but the Explore tab's always-shown row and the lead mark were not checked.

Nothing here changes a rule except one: when a fight is lost (Decision 1). It
is marked there. Everything else is presentation, or new records the engine
keeps.

## Rules that bind this design

Stated once; every decision below obeys them.

- **Everything goes through `apply()`.** The UI sends actions and reads
  events. The two things that are not actions today, `undo` and `redo`, are
  server messages about the DM's history (`packages/server/README.md`, Undo);
  Decision 1 adds one more in the same family, and says why.
- **The client computes nothing.** It shows what its view gives
  (`packages/rules/src/view.js`) and asks the engine's own helpers
  (`blocked`, `usesFor`, `targetsFor`, `reactionsOf`) why something is
  greyed. Sorting and filtering what the view holds is presentation. Totals,
  XP, loot and who is defeated are the engine's.
- **A player is sent nothing hidden.** No screen here needs a secret to draw
  itself. Where a screen would reveal one (XP that adds up a hidden monster),
  the DM's step sits in front of it.
- **Phones are first-class.** Every layout below is given for 390 x 844 with
  one thumb, and for 1280 x 800. Targets are at least 44 px; nothing depends
  on hover; every greyed thing says why in text on the screen, not in a
  tooltip or a toast alone.
- **Themes restyle only.** All colour, type and radius come from the tokens
  in `themes.js` (`--panel`, `--accent`, `--line`...). No layout or wording
  depends on a theme.
- **No dependencies, no bundler.** Plain ES modules, as `CLAUDE.md` says.
- **Only SRD 5.2 content.** XP values come from the SRD's own table
  ("Experience Points by Challenge Rating", SRD 5.2 page 253,
  `reference/srd52/srd52-flow.txt` near line 43403) and are already in the
  pack: every monster entry in `content/srd52/monsters-*.js` carries `cr` and
  `xp`. The XP needed per level is the "Character Advancement" table
  (`reference/srd52/srd52.txt`, lines 1426 to 1470, section "Level
  Advancement"). The SRD has **no treasure tables**: its Equipment chapter and
  Magic Items chapter (page 204 on) list items and prices, nothing says what a
  monster drops. Loot is therefore what the DM puts in, never rolled by the
  engine.

## Where we are

What exists, and what does not. File and function are given so a builder can
check. "No" means a search of `packages/` found nothing.

| Feature | Exists today | Does not exist |
|---|---|---|
| **End of a fight** | `endEncounter(s, ev, result)` in `engine.js`, results `victory`, `defeat`, `ended` (the DM's `endEncounter` action), `stalemate` (nobody left to take a turn, from `advanceTurn`). Event `encounterEnd { result, rounds }`, sent to players as it is (`AS_IS` in `view.js`). `checkEnd` runs after every action that can down someone. The client writes one log line from it (`describe` in `app.js`: "The fight is won." / "The party has fallen." / ...). `scenes.js` ends an open scene when a fight starts. | Anything after the log line: no screen, no summary, no record of who took part, where, or what was won. `encounterStart` carries no fight id, `encounterEnd` does not say which fight ended. |
| **Defeat** | `checkEnd` ends the fight with `defeat` the moment no party member is `up` (`up(e)` is `!e.dead && e.hp > 0`). A party member at 0 Hit Points is **not up**, though by the rules still dying. Death saves are rolled only in `advanceTurn`, so once the fight is gone nobody rolls (debt W10 in `docs/DEBT.md`). `rest` hands a dying creature to the DM with a `manual` event. The monster AI (`ai.js`) only picks targets that are `up`. | A defeat screen; any choice for the DM; any distinction between "everyone is at 0" and "everyone is dead or stable". |
| **Undo** | `history.js`: the last 30 steps (`UNDO_LIMIT`), 8 MB (`UNDO_BYTES`), reverse patches that restore state, dice seed and timeline exactly. DM only (`{t:"undo"}`, `{t:"redo"}`; `tables.js` handlers). Saved beside the table on the server (`<CODE>.undo.json`); in solo it lives in the tab only and a reload starts it afresh (`localTransport` in `transport.js`). Labels per viewer: `describeStep` returns `{ label, shown }`, `shown` null when players must be told nothing. | A way back to the start of a fight: a fight of a few rounds is easily more than 30 steps (every move, attack, end of turn, and every monster step is one). Nothing marks a fight's start or the last rest. |
| **XP and CR** | Content: `cr` and `xp` on every pack monster (`aboleth`: `cr: 10`, `xp: 5900`). `schema.js` `lintMonster` checks `cr` is a number but **not `xp`**. | `legacyMonster()` in `content/index.js` drops both when it builds `MONSTERS`, so a creature entity has neither; the way to the number is `CONTENT.monsters[e.tpl].xp`. No `xp` on a character, no level thresholds as data, no award, no `levelUp` trigger: `levelUp` is a DM action that takes a whole new sheet (`engine.js`, `levelUp`). No XP share rule. |
| **Loot, items, inventory** | `e.gear`: a list of short strings on every creature (`makeEntity`), checked as names (`derive.js`: at most 60 strings of at most 60 characters). Used by name only: `hasKey`, `hasTool`. Weapons and armour as data (`content/srd52/equipment.js`), lights as data (`content/lights.js`). A map `chest` object with open and closed states (`objects.js`). | Loot record, coins, quantities, weight, magic items as content, containers with contents, piles on the map, anything an item does when used (potion, scroll, wand charges). |
| **Giving, dropping** | `give { actor, item, take? }`, **DM only** (`engine.js`). Event `gear { id, item, taken? }`. The DM's log shows it (`describe`, "X receives Y."). | `gear` is **not in `AS_IS` in `view.js`**, so players are sent nothing when gear changes, and their log never shows it. No action for a player to hand an item over, drop it, or pick it up. |
| **Rests** | `rest` (long: Hit Points, slots, features with uses, Hit Dice, one Exhaustion level) and `shortRest` (spend Hit Point Dice, features that return on a short rest), both **DM only** and refused in a fight (`engine.js`). The DM's Short Rest panel is `initShortRest` in `features.js`. A hero with Hit Point Dice of more than one size left gets a field for each size, largest first (`d10 (2 left)`), and `spend` carries counts by size. Event `rest { short? }`. | A way for a player to ask for one. |
| **Follow, lead** | `follow { actor, leader }` and `follow { actor, leader: null }` by whoever controls `actor`; `marchingOrder` DM only; `partyFollow { leader }` by the DM **or whoever controls the leader** (E21, #303: first built DM only, then opened by the owner's "a player may lead"; since #1811 a player's lead takes only the heroes they control and asks the rest, `followAsked`). The Follow, Stop following and Lead the party buttons are in `refresh()` and the Explore tab (`app.js`, `actionpanel.js`); since E22 (#304) Lead is offered to whoever controls the selected party creature outside a fight. | What 15 November decided (Decision 6): Lead always shown to every player, the last tap leads, the DM takes or gives the lead (T3b). |
| **Searching** | One action, `search { actor }`: a single Wisdom (Perception) check against everything hidden within 15 ft: secret doors and traps (objects with `find`), and enemies hiding (`hiding.dc`). In a fight it costs the Action. Table setting `passiveFind` (`off`, `traps`, `all`) lets passive Perception find things without it. Events `check { search: true, found }`, `noticed`, `triggered`, `unhidden`. | Two kinds of search. A "trap suspected" flag: nothing in the state says a player suspects something. |
| **Opening doors** | `use { actor, object, verb }`; `usesFor(S, e)` lists what is in reach with a `why` when it cannot be done now (not your turn, no key, no action). The bar shows each as a button. Event `object`. | Nothing missing. |
| **Hide, Dash, Disengage, Dodge** | Actions `hide`, `dash`, `disengage`, `dodge`; `hideProblem(S, e)` and `blocked(S, e, time)` give the reason. | Help, Ready, Utilize, Influence: not in the engine. |
| **Stand up** | A prone creature stands by itself at the start of its turn for half its Speed (`advanceTurn`, event `stood`), and when a fight ends. | An action to stand during a turn. |
| **Spells** | `e.spells` is a flat list of ids: cantrips and prepared spells together (`derive.js`). `SPELLS[id]` (`effects.js`, `spellProfile`) has `level`, `time`, `range`, `aim`, `harmful`, `heals`, `turn`, and `.def`, the pack entry, which has `school`, `classes` (spell lists it is on), `time`, `concentration`, `ritual`, `text`. Slots: `e.slots`, `e.slotsMax`. A cast outside a fight takes a slot. | A tag for damage, healing, control or utility. Known-but-not-prepared spells (a spellbook). Ritual casting without a slot. More than one class on a character (that is #175). |
| **Class features** | `e.feats` (each with `uses`, `action`, `text`), `e.uses[id]` left. `features.js`: `featureButtons`, `usesText`, `featuresHtml`. `classes.js` (#170): choosers for Divine Spark, Wild Shape, Lay On Hands, Font of Magic, Divine Intervention, Metamagic, drawn as a card over the screen (`#cp`, z-index 14). | Nothing missing that this spec needs. |
| **Conditions, concentration** | `e.cond[id]` (`level?`); `S.effects[]` `{ id, name, source, conc, lasts, until, parts }` (`durations.js`), sent to players for effects on or from their own (`viewEffects`). `CONTENT.conditions[id].text` says what a condition does. The card shows them as pills with remaining rounds and an end button for effects you own (`#c-res`, `data-fx`, action `endEffect`). | A machine-readable "how this condition ends". `lasts` is a phrase ("1 minute"); `until` is a round or a clock time; a condition set by the DM has neither. |
| **Reactions** | `reactions.js`: `reactionsOf(e)`, `canReact(e)`, standing instructions (`reactions` action); `e.reactionUsed`. The question when a player's instruction is `ask`: view field `prompt`, drawn as a modal by `reactionprompt.js` (`#rp`, z-index 15) that blocks the table until answered. The sheet's Reactions section is `reactionsHtml` in `reactionsheet.js`. | A "take a reaction now" button: reactions are answered to a prompt or by standing instruction. |
| **Legendary window** | `legendary.js`, `legendary.css`: `#lg`, the DM's bar between two turns (a bottom sheet on a phone, above the token strip; z-index 6, under `#rp`), `s.encounter.between`. An option with a move or an aim arms the aim bar (the hint bar, `mode.kind === 'legendary'`); the Legendary Resistance question is a card in `reactionprompt.js` (`trigger: 'save'`); counters in Turns (`.tr-leg`); switches on the Reactions tab and in DM tools › Creatures. Each creature's row leads with the AI's pick (`legendaryPick`, marked ▸, its words under it, one "Do it" through `dry`); the switch "Legendary actions: Suggest / By themselves" (`legendarySet { self }`) sits with the lair and show switches; with Run monsters automatically on and every creature still to choose set to By themselves the bar stays shut and `idled()` sends the pick or the skip after the usual pause. Players: "Waiting for the DM" on the turn line, nothing else. | |
| **The tracker** | `createTracker` in `tracker.js`: `#tracker`, opened by `#btn-tracker`. Rows from `S.encounter.order` (or the party outside a fight, plus hidden creatures for the DM). Health numbers for your own side, a word for the rest; size, height, hidden, Reaction used (own side only), conditions, lasting effects with `(C)`. The DM's tick boxes, amount, damage and heal, Skip turn, Reveal. A horizontal strip of names, `#order`, also shows the order. | The "someone unseen" slot the view sends (`order` has `{ someone: true }`) is dropped from the tracker's rows (`rows()` filters it out); the strip shows it. No initiative numbers in the rows. |
| **The log** | `log[]` in `app.js`, filled by `beat()` from each event through `describe()`: `[text, class, dice?]`, last 300 kept, last 120 shown flat in `#log`. On joining, the last 50 visible entries are asked for (`recent`). `T.history({ types, since, limit })` (limit at most 200). Everything is redacted per viewer in `viewEvents`. | Grouping. Filters. A record of which entries belong to which fight. Entries for gear changes seen by players (above). |
| **Preferences** | `prefs` in `transport.js`, JSON in `localStorage`: `hextable.theme`, `hextable.pace`, `hextable.dice`, `hextable.diceAutoMine`, `hextable.diceMonsters`, `hextable.renderer`. Also `hextable.session` and `hextable.solo`, which are not preferences. The floors look, wall cut-away and caves are **address parameters** only (`?hex`, `?nocut`, `?nocave`, read in `themes.js`). Table rules: `state.settings`, changed by the DM's `setting` action, validated against `SETTINGS` in `engine.js`; players are sent them all. | A place where a player changes any of these in one screen. |
| **Panels** | `index.html`: top bar `#top` with `#btn-undo`, `#btn-tracker`, `#btn-log`, `#btn-handouts`, `#btn-look`, `#btn-dm`, `#btn-leave`; `<aside>`s `#tracker`, `#sheet`, `#log`, `#handouts`, `#dm`, each a fixed panel on the right (`.panel`, z-index 5; the tracker is on the left, z-index 4); `openPanel(id)` in `app.js` shows one of `sheet`, `log`, `dm`, `handouts`. The dock `#dock` holds `#party` (character chips), `#card` (name, `#btn-sheet`, `#btn-end`, Hit Points, `#c-res` pills, `#actions` bar). | One menu; About; attribution (#173). |

## The seven decisions

### Decision 1: defeat

**Question.** What do players and the DM see when the party is wiped, and what
exactly is "wiped"?

**What the rules say.** A creature at 0 Hit Points falls unconscious and
makes a Death Saving Throw at the start of each of its turns; three
successes make it Stable, three failures kill it, a natural 20 puts it back
on its feet with 1 Hit Point, and damage to it adds failures (SRD 5.2,
"Dropping to 0 Hit Points"; the engine does all of this, `deathSave` and
`damage` in `engine.js`). So **a party that is all at 0 Hit Points is down,
not defeated**: its members are still rolling.

**What the engine does.** It ends the fight at the first moment nobody is up
(`checkEnd`), so the saves are never rolled (debt W10) and a 20 can never
save anyone. The owner's party did not get its saves.

**Options for when "defeat" is.**

- A. Keep: defeat when no party member is up. Simple, wrong by the rules.
- B. Defeat when no party member can still act or roll: every party member is
  dead, or at 0 Hit Points and Stable. While anyone is dying and a foe is
  up, the fight goes on, saves roll on their turns, monsters take theirs.
- C. Defeat only when everyone is dead. Too late: a party of Stable
  characters among monsters that cannot or will not finish them is stuck.

**Choice: B**, and it is the one rules change in this spec. In words:

> The party has fallen when **no party member is up and none is dying**: each
> is dead, or at 0 Hit Points and Stable. Dying, and rolling death saves, is
> not defeat.

Outside a fight (a trap, a fall, a spell) nobody rolls saves (W10), so the
same words are: **no party member is up**; the screen shows the dying ones as
dying and the DM settles them as today.

"Party member" means a creature with `side: 'party'` and `kind: 'pc'`.
Companions and summons on the party's side do not keep the party standing.

The monster AI keeps its rule (it only picks targets that are up), so while
the party lies dying the monsters pass their turns. That is kinder than the
SRD's coup de grace (damage on a creature at 0 within 5 feet is a critical
hit and adds failures) and is an open question below; the DM can `harm` a
dying character by hand.

**When the screen appears.** The moment the engine sends
`encounterEnd { result: 'defeat' }` for a fight, or, outside a fight, when
the state first has no party member up. The screen is drawn from the state,
not only from the event, so a player who reloads or joins late sees it too:
`fallen(S)` is true when there is no `S.encounter` and every party `pc` is
dead or at 0. It stays until the DM chooses, or until any party member is up
again.

**What players see.** One quiet card over the map; the map stays visible
behind it and tappable for looking around.

```
  ┌──────────────────────────────────┐
  │  The party has fallen.           │
  │                                  │
  │  Brenna    died                  │
  │  Tor       down, stable          │
  │  Ilya      died                  │
  │                                  │
  │  The DM will decide what         │
  │  happens next.                   │
  └──────────────────────────────────┘
```

Tone: short, plain, no jokes and no "game over". One line says what
happened, one line per character says how they ended, one line says who
decides. States per character: "died", "down, stable", and outside a fight
"down, dying". Nothing about the monsters is shown beyond what the map shows.
A player can close the card to look at the map; it comes back from the Log
entry of that fight. A player is never given a choice: the table is the DM's
to steer.

**What the DM sees.** The same card, with three choices, each with what it
does in one sentence:

```
  ┌──────────────────────────────────────────────┐
  │ The party has fallen.                        │
  │ Brenna died. Tor is down and stable.         │
  │ Ilya died.                                   │
  │                                              │
  │ [ Go back to the start of the fight ]        │
  │   The table as it was when initiative was    │
  │   called, with new dice. Undo brings this    │
  │   back.                                      │
  │ [ Go back to the last rest ]                 │
  │   The table as it was after the last rest.   │
  │ [ Carry on from here ]                       │
  │   Capture, rescue or new characters: Quick   │
  │   entry is under Menu, DM.                   │
  └──────────────────────────────────────────────┘
```

- **Go back to the start of the fight** ("rewind"). Not enough with `undo`
  alone: it keeps 30 steps. The engine lane adds a **fight pin**: when
  `startEncounter` succeeds, `history.js` keeps a full copy of the state as it
  was just before (`mark(state)`, which already leaves out the timeline), and
  a **rest pin** the same way after `rest` and `shortRest`. A new server
  message `{t:"rewind", to:"fight"|"rest"}` (DM only, handled beside
  `undo` in `tables.js`, and `t.rewind` in `localTransport`) restores the
  pinned state **except the dice stream**, so that the same choices do not
  roll the same results. It records one step, so Undo takes the rewind itself
  back and the lost fight returns. Everyone is sent a whole view, and the
  event `rewound { to }` (players see it too: "The DM took the table back to
  the start of the fight."). A pin is dropped by `loadMap`, and a fight pin
  by `rest`, `shortRest`, and when it is replaced by the next fight.
  The message is not an action because it changes the history, not the game,
  exactly like `undo`; the DM-only check, the exact restore and the
  `{ label, shown }` convention are the ones `history.js` already has.
- **Go back to the last rest.** The rest pin. Offered only if there is one.
- **Carry on from here.** Closes the card and changes nothing. The DM's own
  tools do the rest: `heal` and `stable` by `mend` and `condition`, `place`,
  `spawn`, `addCharacter` and Quick entry for new characters.
- The owner's "restart the scene" is the rest pin: it is the largest
  restore that does not throw away the story. A `loadMap` restart needs no
  pin; it is in the DM panel already.
- A choice that is not available is shown greyed with why ("No fight to go
  back to: the fight began more than a rest ago.").

**Solo.** The same card, since in solo you are the DM and every hero. Its
three lines are in the first person: "Try the fight again", "Go back to the
last rest", "Carry on". The pins are kept in `localStorage`
(`hextable.solo.pins`) because the history is not; if the browser refuses the
space, those two choices are greyed and say so.

**The mirror.** `encounterEnd { result: 'victory' }` (and `ended`, when the DM
ends it) leads to the conclusion in Decision 4. `stalemate` leads to nothing
but its log line.

### Decision 2: the drawer

**Question.** One menu for everything that is a panel today.

**Options.** (a) Keep five separate panels and add two. (b) One drawer with
tabs. (c) One drawer that is a list, each item opening a full screen.
Choice **(b)**: tabs keep the tracker one tap away during a fight, which (c)
makes two.

**What it is.**

- A burger button, `#btn-menu` (new), in `#top`. `aria-label="Menu"`,
  `aria-expanded`, `aria-controls="drawer"`. It carries one badge: the sum of
  the DM's waiting players (`#dm-badge`), the player's unseen handouts
  (`#ho-badge`) and, for the DM, an undecided conclusion.
- A slide-out `<aside id="drawer">`. It comes from the **right** by default.
  The side is a client preference: `hextable.drawerSide`, `"right"` or
  `"left"`; the burger sits on the same side, the status box on the other
  (`#top` flips with `flex-direction: row-reverse`; `body[data-drawer]` is
  the hook for CSS). Left is for left-handed thumbs; nothing else changes.
- Tabs, in this order: **Turns** (called **Party** outside a fight; the
  tracker, Decision 3), **Sheet**, **Log**, **Handouts** (only if there are
  any, or for the DM), **DM** (DM only), **Settings**, **About**. Every tab
  is an existing panel re-parented, not rewritten (below).

**Where today's things go.**

| Today (`index.html`) | Goes to |
|---|---|
| `#btn-undo`, `#btn-redo` | Both stay in the top bar for the DM (#654): undoing must be one tap. Arrows only on a phone, words on a computer; each disabled when there is nothing to take back or put back. What a press would do ("Undo takes back: ...") shows only on a long hover or a 0.5 s press-hold (`undobar.js`, the scroll card of `scrolltip.js`); a hold does not also undo. Players never see them. The pop-outs (#626) keep Undo in the main window only. |
| `#btn-tracker`, `#tracker` | Tab Turns / Party. The button is removed; `createTracker` gets the drawer section as its `root`. |
| `#btn-log`, `#log` (`#log-list`, `#note-form`) | Tab Log. `#note-form` stays with it. |
| In `#log`: `.dice-prefs`: `#dice-show`, `#pace-pick`, `#dice-auto-mine`, `#pace-table` | Tab Settings. They are device preferences. |
| `#btn-handouts`, `#ho-badge`, `#handouts` | Tab Handouts, badge on the tab. `handouts.js` and `scenes.js` are given `openPanel`; it becomes `drawer.open(tab)`. |
| `#btn-look` (cycles themes blind) | Tab Settings: a Theme select over `THEMES`. |
| `#btn-dm`, `#dm-badge`, `#dm` | Tab DM, badge on the tab. Its sections do not change in this spec. Its `#dm-dice-monsters` (a device preference) moves to Settings, under "For the DM, on this device". |
| `#btn-leave` | Tab Settings, group "Table" (players, online). The DM's Leave stays in the DM tab (`#dm-leave`). |
| `#btn-sheet`, `#sheet` | The button stays in the card; it opens the drawer on tab Sheet. `#sheet` and `#sheet-body` become that tab. |
| `#order` strip, `#hint`, `#cam`, `#pace-wait` | Stay where they are. A tap on `#order` opens the drawer on Turns. |
| `#party`, `#card`, `#actions` | Decision 6. |
| `#scene`, `#viewer`, `#cp`, `#rp`, `#lobby`, `#editor`, `#toast` | Unchanged. They sit above the drawer (z-index: the drawer is 5; `#cp` 14, `#rp` and `#viewer` 15, `#toast` 20). |

Re-parenting keeps every element id, so `$('log')`, `$('sheet')`, `renderLog`,
`renderSheet`, `renderDM` and the smoke script keep working. `.panel`'s
`position: fixed` is overridden inside the drawer.

**About** (closes the second half of #173). One data file, `about.js`, holds
the text, so a legal change is one edit and no page fetches anything:

1. The SRD 5.2 attribution, word for word as in `reference/srd52/README.md`
   ("This work includes material from the System Reference Document 5.2
   ("SRD 5.2") by Wizards of the Coast LLC, available at
   https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative
   Commons Attribution 4.0 International License, available at
   https://creativecommons.org/licenses/by/4.0/legalcode.").
2. Hextable's own licence (AGPL-3.0-or-later, `LICENSE`).
3. Three.js r187, MIT, with the copyright line from
   `packages/client/vendor/README.md`.
4. The five fonts the page loads from Google Fonts (`index.html`: Baloo 2,
   Nunito, Silkscreen, Source Sans 3, Vollkorn SC). The builder confirms each
   one's licence on its Google Fonts page before writing it down; none is
   assumed here.
5. Model packs later, each with its licence from
   `packages/client/assets/models/LICENSES.md` when that file exists.
6. The game's version and the table's state version, so a bug report can say
   which.

About is a drawer tab, so it is one tap from the burger at any time, on a
phone too, including before a table is joined: the lobby (`#lobby`) gets an
"About" link that opens the same drawer.

**On a phone** (up to 600 px wide, the breakpoint `style.css` already uses).

```
 closed                           open (right side)
┌─────────────────────────┐      ┌─────────────────────────┐
│ Round 3 · 08:06  [↶][☰] │      │▒▒│ Menu              [✕] │
│ [Tor][Goblin 2][Brenna] │      │▒▒│ Turns Sheet Log Sett.▸│
│                         │      │▒▒│───────────────────────│
│          map            │      │▒▒│ Round 3     Tor's turn│
│                         │      │▒▒│ ...rows...            │
│                         │      │▒▒│                       │
├─────────────────────────┤      ├─────────────────────────┤
│ action panel            │      │ action panel (visible)  │
└─────────────────────────┘      └─────────────────────────┘
```

- Width `min(92vw, 420px)`; the remaining strip of map is a scrim: a tap on it
  closes the drawer.
- Height: from the top of the screen down to the top of the dock
  (`top: 0; bottom: var(--dock-h)`; `--dock-h` is already kept up to date in
  `refresh()`). So it is as tall as the screen allows and **never covers the
  action panel**.
- A pending reaction question (`#rp`, z-index 15) is above it, and the
  drawer does not close under it; when `state.prompt` or `state.pending` is
  set, the drawer is hidden for the length of the question and restored
  after.
- Close by: the scrim, the X, the burger, Escape, or a **swipe** away from
  the open side (a drag that starts on the drawer's header, past 60 px or a
  quick flick). It is **not** opened by swiping from the screen edge: the
  canvas owns single-finger drags (`touch-action: none` on `#gl`), and the
  left edge belongs to the browser's back gesture.
- Safe areas: `env(safe-area-inset-top/right/bottom)`.
- Tabs scroll sideways in a strip; each is at least 64 px wide and 44 px high.

**On a desktop** (900 px and wider; `closeDM()` in `app.js` already uses
900).

```
┌───────────────────────────────────────────────────────┬──────────────┐
│ Round 3 · Day 1 08:06                          [↶] [☰]│ Menu     [📌][✕]│
│ [Tor][Goblin 2][Brenna]                               │ Turns Sheet ..│
│                                                       │ Round 3       │
│                      map                              │ ▶ Tor   14/24 │
│                                              [+]      │   Goblin 2 .. │
│                                              [−]      │               │
│            ┌───── action panel (max 760) ─────┐       │               │
└───────────────────────────────────────────────────────┴──────────────┘
```

- Width 360 px. The pin button and `hextable.drawerPin`, and the canvas shrinking beside a pinned drawer: Removed (owner, 28 Nov, #888). The drawer
  floats over the map with a scrim that does not block the map (a click on the
  map closes it), so a tracker can be opened for a glance and dismissed by
  clicking the map.
- Keyboard: `m` toggles the drawer (not while typing; the existing key
  handler already skips inputs), Escape closes the drawer, `Tab` moves
  through it and is trapped in it while open; focus returns to the
  burger on close. The tab strip is `role="tablist"` with arrow keys.

**Screen readers.** `#drawer` is `role="dialog" aria-modal="true"` while it
covers the map (always; the pinned `role="complementary"`: Removed (owner, 28 Nov, #888).); its heading names the tab. Opening moves focus to the heading;
closing returns it to `#btn-menu`. A visually hidden `aria-live="polite"`
region says "Round 3. Tor's turn." when the turn changes, once, never per
Hit Point change. The slide itself is skipped under `prefers-reduced-motion`.

**Preference.** `hextable.drawerSide`, and the last open
tab (in memory only; it is not worth storing).

### Decision 3: the tracker in the drawer

**Question.** What does each row show, to whom, without leaking.

**Choice.** Keep what `tracker.js` already does and fix what it lacks.
Vertical, in initiative order, header "Round N" and whose turn it is. The
horizontal `#order` strip stays: it is the glance when the drawer is shut.

**A player's row** is built only from the view (`playerView`,
`viewEncounter`):

| Part | Source | Own side | Others |
|---|---|---|---|
| Initiative | `S.encounter.order[i].init` | the number (the view sends `init` and `dex` for open creatures only) | none |
| Name, side colour | `e.name`, `e.side` | yes | yes, for creatures the party can see |
| Health | `e.hp`, `e.maxHp`, `e.tempHp` / `e.health` | `14 / 24 +3` and a bar | the word (Healthy, Bloodied, Down, Dead) and a bar from `hpFraction`; never a number |
| Dying | `e.death` (open creatures) | `Dying 1✓ 0✗`, or `Stable` | none |
| Turn | `S.encounter.turn`, `current()` | `aria-current="step"`, accent fill, scrolled into view | same |
| Reaction | `e.reactionUsed` (open creatures) | "Reaction used" | **nothing**: the view does not send it, and the row does not guess |
| Conditions | `e.cond` (all for open; `visibleConditions` for seen) | all | only the ones that show by looking |
| Concentration, lasting effects | `S.effects` (`viewEffects`) | `Bless (C) 8r` | those the view sent, e.g. a foe's `Hex (C)` |
| Size, height | `e.size`, `e.pos` | yes | yes |
| Unseen turn | `{ someone: true }` in `order` | | a ghost row, "Something moves unseen", not tappable. Added: `rows()` drops it today. A run of unseen turns is already one slot, so no count leaks; under `unseenTurns: 'quiet'` there is no slot and so no row |

**The DM's row** is the DM's whole state: exact `hp / maxHp` for everyone,
initiative for everyone, creatures hidden from the players marked "Hidden
from players" (that tag exists), the tick boxes, the typed amount with
Damage and Heal for the ticked, a `-` and `+` per row, Skip turn on the
current row and Reveal on hidden ones (all existing; they are kept as they
are, in the same actions: `harm`, `mend`, `setHp` for the dead, `endTurn`,
`reveal`). One tap on several ticked creatures is one action, and so one Undo:
`harm` and `mend` take `who: [ids]`, and `mend` with `revive: true` raises the
dead among them (#2371). On a phone the DM's controls collapse behind an "Edit" button on
the header so the list gets the room.

```
 Round 3                         Tor's turn
 ┌─────────────────────────────────────────┐
 │▶18 ▌Tor        14/24 +3 ▓▓▓▓░           │  your own: numbers
 │     Bless (C) 8r · Reaction used        │
 │ 12 ▌Brenna     Dying 1✓ 0✗              │
 │    ▌Goblin 2   Bloodied ▓▓░░░           │  a foe: word and bar
 │     Prone · Hex (C)                     │
 │    ░ Something moves unseen             │
 │    ▌Goblin 1   Dead                     │  struck through
 └─────────────────────────────────────────┘
```

**Tapping a row** selects that creature and moves the camera to it (what
`ctx.pick` does now: `select(id)` and `R.focus(id)`). On a phone it then
closes the drawer, since the map is what was asked for; tapping a tick box or
a DM button does not. A row of a creature whose full record the viewer has
(`e.abil`) has a small "Sheet" button that opens tab Sheet for it.

**The camera follows height** (#1715). `R.focus(id)` sends the camera's look-at point to the creature's place on all three axes, eased as x and z are: a hero on a level at z60 is looked at, not past (before, the look-at stayed at the ground's 0.6 and a hero at z20 sat near the top edge, one at z60 above it and one at z-60 or lower under the bottom). `stepCamera` and `panBy` in `render-three.js` are the pure parts and are tested. A drag pans by the camera's distance from the look-at point, so the view moves as far on screen at every height; pinch, tilt and rotate turn about the same point; the ceiling (#1699) is a separate setting and still lifts the levels above whoever is selected. A goal with no `y` (the smoke scripts set `cam.x`, `cam.z` and `cam.goal = null`) leaves the height as it is.

**Looking from above** (#2179). A phone tilts with two fingers going up or down together (down is toward straight down, as the mouse's right-drag), between the same limits. Two fingers pinch and turn as before; which of the two a touch is gets settled once, when the fingers have moved far enough to tell, so a pinch never tilts and a tilt never zooms or turns, and the finger left after a tilt does not slide the map (`fromabove.js`). The **From above** button (`#cam-top`, 44 px, at the right edge below Party and Fly; under the camera buttons where a device has them on) eases to nearly straight down and brings the selected creature to the middle; tapped again it goes back to the tilt before. It changes no zoom and no turn. It is hidden in the map editor and over a scene.

**A phone's camera by itself** (#2306; screens up to 600 px wide, the desk unchanged). After the selected creature walks, the view moves only if it must: the creature is to end well inside the clear part of the map (15% from each edge, `fromabove.js` `wellInside`) with the ground three spaces ahead of the walk showing, and then the two are brought to the middle, the zoom as it is (`frame` with `walk`). A creature that can fly or swim is brought to the middle at its height instead, as before: the column of heights is measured from there, and the ground is under it. It does not move while a finger is on the map (one that lands while it is on its way stops it), nor for a player who has moved the map, since their last tap on it or the last look, so far that the creature was off it. The buttons at the right edge (From above, Party, Fly, the camera buttons) count as covering the map, and a hero's turn look leaves no creature it takes in under one. **From above** also brings the creature to the middle on the tap that tilts back, where it is off the screen or near its edge. No creature the player is not sent is looked at.

**Why not move the order strip into the drawer too.** A fight is played with
the drawer shut; the strip costs one line and says whose turn is next.

### Decision 4: combat conclusion

**Question.** When a fight is won (or the DM ends it), what is awarded, who
decides, who sees what, what is written down.

**What the SRD says.** A monster's XP is set by its CR; XP "is awarded for
defeating the monster in combat or otherwise neutralizing it", and the Game
Master awards it; at certain totals a character gains a level (SRD 5.2,
"Experience Points" under Monsters, page 253, with the table, and the
Character Advancement table under "Level Advancement"). It does **not** say
how a group divides it, and gives no treasure tables. So: the XP **values**
are the SRD's; dividing them **equally among the party members who took
part** is a table convention, made a table setting (`xpShare`, below) with
that as the default; loot is whatever the DM enters.

**What exists.** See the table above: the data is in the pack, nothing in the
engine uses it, and an item is only a string in `e.gear`.

**What a "loot" record is.** Given that items are strings, a loot line is the
smallest thing that fits `give`:

```
{ id, name, qty, from?, to }
  name   up to 60 characters, the same rule as `gear`; the client offers
         names from the pack (weapons, armour, lights) and free text
  qty    a whole number, default 1; "Arrow x20" goes into gear as one string
  from   the name of the creature it came from (for the log), optional
  to     a party member's id, or null: carried by nobody yet
```

Coins are loot lines ("35 gp"). There is no currency in the engine; one is
not invented here. When structured items arrive (an `items` content kind),
`name` becomes an item id and nothing else here changes.

**Build notes: coins and named things (#2305; play test 29 December, finding 2).** There is a currency since shops.md, and the rewards use it.

- **A line that is only coins** ("20 gp", "20 GP and 5 sp", "35 gold pieces", times its quantity) goes into the holder's purse when the rewards are shown, by the purse rule `give` uses (`parseCoins`, `addCoins`, `market.js`). With no holder (or one since removed from the game) it is shared kind by kind among the characters who took part and are alive, the first taking the odd coins (whatever `xpShare` says). A share that a purse cannot hold is left as a note on that hero's sheet, the form says so beforehand, and everyone else is paid; a line above what any purse holds is words.
- **A line that names a thing of the game** is that thing: exact names, "+1 longsword" and "Longsword +1", "Spell Scroll of Shield", "Potion of Fire Resistance" (`readLoot`). Where several fit ("+1 crossbow", "Potion of Resistance", "Defender" without its weapon) nothing is picked: the DM picks on the form, or it stays words. The word after "+1" may be the end of a name ("crossbow"), and that is always a pick.
- **The form says which** under each line and under the new one as it is typed (`lootPlan`, the reading `publish` makes), with "Keep as words" and "Read it again": `loot.set = { id: { words: true | false } | { item, base?, type?, spell? } }`. A line kept as words carries `words: true` and reads as the DM typed it: a line that goes by another name or count than the words holds them in `typed`. State version 42.
- Players are told of nothing before the rewards are shown, and then read the lines as before; the coins reach the holder's purse with a `coins { why: 'loot' }` event.
- A rewards record saved before this is read the same way when it is shown, so a waiting "35 gp" line pays.

**The flow.**

1. The fight ends. If the result is `victory` or `ended`, the engine builds a
   **conclusion** and keeps it in `state.conclusion`. It is private to the DM
   (players are sent only `{ id, pending: true }`). Defeat does not make one.
   The table setting `conclusion` (`dm`, `auto`, `off`; default `dm`) decides
   whether the DM reviews it, it is published at once, or none is made
   (milestone levelling). In solo the one person sees the DM's form with a
   single button, "Done".
2. **The DM's step, before players see anything.** A card over the map:
   - Foes that took part, each with its XP and a checkbox "counts" (defeated
     creatures start ticked: the engine ticks a foe that is not up; a foe that
     fled or was talked down is the DM's to tick, which is the SRD's
     "otherwise neutralizing").
   - Bonus XP: lines of amount and **reason** ("Freed the prisoner").
   - The share each party member gets: the engine's figure, editable per
     member; a member who was not in the fight, or died, starts at zero.
   - Loot: lines to add, remove, and assign to a member or to nobody.
   - [Show to the players] and [No rewards].
   Every edit is an action (`conclusion { edit }`) so it is undoable and the
   DM can leave the step half done and come back from the DM tab.
3. **Publishing** is one action. The engine adds each member's XP to `xp`,
   puts each assigned loot line into that member's `gear` (as `give` does),
   writes the record to the timeline, and sends players the result.
4. **What players then see** (a card over the map, like Decision 1's, one
   tap to dismiss, reopenable from the Log):

```
  ┌──────────────────────────────────────┐
  │  The fight is won.      4 rounds     │
  │  Goblin warrior x3, Wolf             │
  │                                      │
  │  Experience        +450 each         │
  │    +50  Freed the prisoner           │
  │  Tor   1,150 / 2,700 to level 4      │
  │                                      │
  │  Found                               │
  │    Shortbow          Ilya            │
  │    35 gp             the party       │
  │                                      │
  │  [ Continue ]                        │
  └──────────────────────────────────────┘
```

   While the DM is still deciding, players see a small non-blocking line
   ("The fight is over. The DM is working out the rewards.") from the
   `pending` marker, never a blocked screen. If a member's `xp` reaches the
   next row of the Character Advancement table, the card says "Ready to level
   up: ask your DM", from the `levelReady` event. Levelling itself stays the
   DM's `levelUp` action; this spec does not change it.
5. **What is written down.** Two timeline entries, in the same action:
   - `conclusion`, the whole published record (below), tagged `fight`.
   - A `chronicle` entry (title "A fight at the old watchtower: won", text
     with rounds, who was beaten, XP and loot, `tags: ['fight']`,
     `public: true`), so the DM's chronicle, `recall` and any later AI DM
     read it through the same path as every other entry. The log (Decision
     5) shows the `conclusion` and hides the matching chronicle line inside
     the fight's group.
   The `conclusion` event is sent to players shaped like the card they see
   (creatures they know of only; the totals and reasons the DM published).

**Leaks.** A player's per-head XP adds up every defeated foe, hidden ones too.
The DM's step is exactly where that is decided: the DM can edit the figures
before publishing. The published `foes` list holds only creatures the party
knew of at that moment (`classify`), the same rule `viewEvents` uses.

**What the engine must add**, few and named (full table below):

- `state.conclusion` and `xp` on characters, state version 18, with a
  migration that gives each existing character the XP its level starts at.
- The Character Advancement table as content data (`advancement.js` in the
  pack; no functions, no imports).
- One action `conclusion` with three forms: `{ edit: { foes?, bonus?, per?,
  loot? } }`, `{ publish: true }`, `{ skip: true }`. DM only.
- Events: `conclusionReady` (DM only), `conclusion` (published, shaped per
  viewer), `xp { id, amount, total }`, `levelReady { id, level }`, and
  `gear` extended and sent to players (below).
- Two table settings: `conclusion` and `xpShare` (`split`, `full`).
- `encounterStart` gains `id` (the fight's id) and `where` (the name of the
  revealed region the fight is in, else the map's name); `encounterEnd`
  gains `fight` (that id). These feed Decision 5.

**Carried by the foes (#1914).** Loot stays the DM's word: nothing is rolled
and nothing is given by itself. The DM's form (never the players' card) has a
section under the loot lines, "Carried by the foes": each foe of the fight that
is down and still has a body, with what is in its `gear` and its coins as one
line ("35 gp, 5 sp"). One tap adds it as a loot line, by name, or as that item
when the name is a pack item, and the row then reads "Added". `foeCarry` in
`rewards.js` is the pure list (rows are matched to loot lines by name, so two
daggers and one Dagger line show one added). A loot line made so carries no
`from`: players are sent the same record as for a line typed by hand, and
nothing of a foe they never knew of. Publishing does not take the thing off the
foe: the line is a copy, and the foe's `gear` and purse stay as they were.
Coins are a text line, as when typed by hand; they land in `gear`, not in a purse.

### Decision 5: the log by combat

**Question.** One collapsible entry per fight, with a summary and the
blow-by-blow, exploring in between, and trades and loot always recorded.

**Today.** A flat array of lines, no fights, no filter (see "Where we are").
`encounterStart` and `encounterEnd` already bracket a fight in the event
stream, and `describe()` already writes every line in words.

**Choice.** Group on the client, from the stream the viewer was sent, and
keep the one thing it cannot do itself (which entries belong to which fight
after a reload) as a small engine addition.

```
 ▸ Exploring · Day 1 08:00                      6 entries
 ▾ Fight 1 · The goblin camp · 4 rounds · Won
     Tor, Ilya and Brenna beat 3 goblin warriors and a wolf
     450 XP each · 2 items
     ┌ Round 1
     │  Roll initiative! Tor 18, Goblin 2 ...
     │  Tor's turn ... attacks Goblin 2 ... Hit.
     └ Round 2 ...
     ┌ Spoils
     │  Ilya receives Shortbow.
     │  35 gp: the party's.
 ▸ Exploring · Day 1 09:10                      3 entries
```

- **Entries.** `log[]` becomes a list of `{ kind, text, cls, dice, round,
  fight, t }`, built in `beat()`. `kind` is one of `combat`, `explore`,
  `loot`, `talk`, `dm`. A fight group opens at `encounterStart` and closes at
  `encounterEnd`; the `conclusion` event that follows belongs to it. Between
  fights, entries go in an "Exploring" group that ends at the next fight or
  after a long gap of world time (an hour; the engine clock is in minutes).
  A fight that is taken back with undo (`undone` of `startEncounter`) is
  closed as "Taken back". A fight still going shows "In progress".
- **Summary line**, in this order, each part only if the view sent it: place
  (`encounterStart.where`), rounds (`encounterEnd.rounds`), outcome
  (Won, Fell, Ended by the DM, Stalemate), who (party names, and foes by
  name and number from the `conclusion` the viewer got), XP per head
  (`conclusion.xp`), and the number of items (`conclusion.loot`). A fight
  with no conclusion shows what it has and no placeholders.
- **Inside**, the existing lines, grouped under "Round N" headings from the
  existing `turn` events, using `<details>` so a screen reader and the
  keyboard get collapsing for free. A fight is collapsed once it is over,
  open while it is going on.
- **Always recorded: trades, loot, items picked up, dropped or given.**
  Events today:

  | Event | Today | Seen by players today |
  |---|---|---|
  | `gear { id, item, taken? }` (DM's `give`) | yes | **No** (not in `AS_IS`) |
  | `light { id, ... }` | yes | yes |
  | `object` (a chest opened, a door) | yes | yes |
  | `chronicle` (DM's) | yes | only if `public` |
  | loot, XP, a conclusion | **no** | no |
  | a player handing an item to another, dropping it, picking it up | **no** | no |

  The engine must add (full table below): `gear` seen by players for
  creatures that are theirs, with `why` (`dm`, `loot`, `pass`, `drop`,
  `pickup`) and `with` (the other creature) so one event says "Ilya gave
  Tor a rope"; the `conclusion` and `xp` events; and, as a later stage, the
  actions `pass`, `drop` and `pickUp` (with a `pile` object on the map for
  what is dropped, a content addition under `docs/specs/maps-and-objects.md`).
  Until those exist the log shows exactly what exists, and nothing is
  invented to fill it.
- **Filters**, as chips above the list, several at once, remembered as
  `hextable.logFilter`: Fights, Exploring, Loot and trades, Talk (`say`
  lines and notes). The DM also has **DM only** (`undone`, `redone`,
  `chronicle`, `manual` and the events players are never sent). Filtering
  keeps each fight's summary line and shows inside only the matching
  entries.
- **Per viewer.** The client filters nothing for secrecy: it draws what its
  view delivered. `viewEvents` already redacts live events and `history`
  alike, including creatures the party did not know of when something
  happened (`unseen` in the record). `history.js`'s `{ label, shown }` rule
  is the model for the new events: an event carries its words for the DM and
  its (possibly shorter or absent) words for players, and an event with
  nothing a player may be told is not sent. The undo lines ("Taken back:
  ...") already work this way and stay.
- **After a reload.** The first 50 visible entries come with the join
  (`recent`). The summaries are asked for by type
  (`{ t:"history", types:["encounterEnd","conclusion"], limit:200 }`), and
  the blow-by-blow of one fight is asked for when its group is opened
  (`{ t:"history", fight: id }`, new: the server returns the record between
  that fight's `encounterStart` and `encounterEnd`, through `viewEvents`, up
  to 500 entries). In solo the whole timeline is local (`recall(S, ...)`) and
  nothing is asked for.

### Decision 6: the context action panel

**Question.** An always-present panel that changes with the situation, holds
everything a creature can do, and leaves the map visible and tappable.

**What it replaces.** The card in `#dock` and the bar in `#actions`: one long
scrolling row of buttons built in `refresh()` from attacks, spells, features,
class buttons (`CLS.buttons`), Second Wind, Higher/Lower for fliers, Follow,
Search, Hide, objects in reach, Dash, Disengage, Dodge. Every one of those
buttons becomes a row in a tab below, with the same behaviour: the arming of
a target (`setMode`), the `#hint` bar above the map, the engine's refusal
shown as it came. Nothing is lost; the order is what changes.

**What stays.** `#party` (the character chips) above the panel. The card's
head (name, level and class, **Sheet**, **End turn**), the Hit Point bar,
and the pill row (`#c-res`) of Action, Bonus Action, Move, Reaction and slots.
`#hint` above the map. The class choosers in `classes.js` stay as the cards
over the screen they are; the panel opens them.

**Structure.**

```
┌ head       Tor · Cleric 3            [Sheet] [End turn]
├ hp         ▓▓▓▓▓▓░░ 14/24 HP · AC 16
├ status     Action · Bonus · Move 20 ft · Reaction ·  L1 ●●○  L2 ●○
│            Bless (C) 8r ▸   Poisoned ▸                 (tap: how it ends)
├ rows       the active tab's rows, two and a half visible on a phone
└ tabs       at the bottom edge, in the thumb's reach
```

Tabs sit at the **bottom** of the panel (like a phone's navigation bar), so a
thumb reaches them without stretching; End turn stays in the head, large and
accent-coloured, as it is now.

**Which tabs, when** (the panel is a function of the state and the selected
creature, `panelContext(S, e)`, pure and tested; the engine's `blocked()` and
`inFight()` are its inputs):

| Situation | Tabs | Default |
|---|---|---|
| Not in a fight | **Explore**, Spells, Features, Items | Explore |
| In a fight, your turn | **Attacks**, Spells, **Bonus**, **Move**, Features, Items | Attacks (Spells if the creature has no attack) |
| In a fight, another's turn | **Reactions**, Spells, Features, Items (the last three browsable, every row greyed "It isn't your turn") | Reactions, if it is available; else the last tab used |
| A creature that is not yours (DM selects a monster) | the same as yours, from its `actions` | as above |
| Down, dying or dead | one tab, "Down", with the death save count and what ends it | |

The default tab is chosen when a turn starts and when the fight begins or
ends. A device preference, `hextable.panelTab` (`auto`, the above; or
`remember`, the last tab used in each situation), lets a player keep their own
habit.

**Explore tab** (outside a fight). Most likely first. "Likely" is decided by
a pure function over the view, `rankExplore(S, e)`, in this order, each rule
using only what the view and the engine's helpers say:

1. **An object in reach.** `usesFor(S, e)` returns, for a door or lever
   within reach, a row with its label ("Open", "Close", "Unlock") and a `why`
   if it cannot be done. Those that can be done come first, nearest the top.
2. **Following.** If `e.follow` is set, "Stop following Brenna" is first of
   the walking rows; else "Follow...", which arms a tap on a party member
   exactly as today (`mode.kind === 'follow'`, with the nearest ally
   offered). "Lead the party" is **always shown, to every player and to the DM**
   (the owner, 15 November), never hidden: it is greyed with its reason when it
   cannot be done (in a fight, nobody to lead, the character is down). The rule it
   follows is "The lead" below.
3. **Hurt.** If `e.hp` is at or below half of `e.maxHp` (your own numbers),
   healing you can do now: Cure Wounds / Healing Word, Second Wind, Lay On
   Hands, as shortcuts that jump to the same rows in Spells and Features.
   For the DM the Short rest and Long rest buttons (`shortRest`, `rest`, DM
   only) come up when any party member is under half or has used slots.
4. **Something found or sprung.** If a `noticed` or `triggered` event is in
   the last two updates of the log, **Search** moves up.
5. **Search** (always offered). With `settings.passiveFind` = `off` it is in
   the top four, because nothing else finds things; with `traps` or `all` it
   drops below the rows above, because passive Perception already does part
   of the work.
6. **Light.** If the party's sight rule is `light` and the tile under `e`
   is not Bright (`S.sight.light`), and the creature has no light, "Light a
   torch" (below).
7. **Hide**, with `hideProblem()` as its reason when it cannot be done.
8. **Rituals**: spells with `def.ritual`, below.
9. **Check...**: opens the Sheet's skills (tap to roll, as today).

The first four rows are shown as large buttons in a two-by-two grid; the rest
are under "More". All rows follow the greyed-with-reason rule.

**One Search, not two.** The owner asked for "search for secret doors" and
"search for traps". The engine has one `search` action, one Perception check
against everything hidden within 15 ft (secret doors, traps, hiders); two
buttons would send the same action and mislead. One button, sub-line "secret
doors, traps, things hiding · 15 ft". Both owner's items are met by it.

**Rituals and light, honestly.** Ritual casting does not exist: a ritual
spell (`def.ritual`) is cast like any spell, with a slot, and takes no ten
extra minutes. The panel lists ritual spells under Explore and casts them as
they are today; ritual casting (no slot, outside a fight, ten minutes on the
clock) is an engine item below. Lighting a torch is DM-only (`setLight`);
players get the row greyed with "Only the DM hands out light" until the
engine lets the controller light something their `gear` names (below).

**Reactions tab** (another creature's turn). The tab is greyed when the
creature has no reactions (`reactionsOf(e)` empty), or the Reaction is spent
(`e.reactionUsed`: "Reaction used this round"), and says so. Inside:
`reactionsHtml` (status and the standing instruction for each: always,
never, miss, ask; `bindReactions` sends `reactions`), as the sheet shows it
now. **When a question is pending** (`S.prompt` for this player), the tab
becomes active, pulses (not under reduced motion) and shows "A question is
waiting". The question itself stays the modal `#rp`: the engine stops the
whole table while it waits (`packages/server/README.md`, "Asking in the
moment"), so it has to be impossible to miss and impossible to tap past, and
`reactionprompt.js` already does that and is tested. The tab does not
duplicate it.

**Attacks tab.** `e.attacks` (characters) or `e.actions` (monsters,
including Multiattack and what is left of it). Each row: name, bonus, damage
and type, reach or range, and for monsters recharge and uses per day. Tap
arms it (`setMode`), as today.

**Spells tab.** Spell slots are a strip at the top and are always there,
whatever the sort: `Level 1 ●●○  Level 2 ●○`, pips from `e.slots` and
`e.slotsMax` (pact slots show as one row of the pact level). A "Metamagic"
button and Sorcery Points appear here for a sorcerer (`CLS.buttons`).
Rows grouped by level (Cantrips first), each: name, level, cost chip (A, B,
R), range, a one-line effect (`sp.short`, or the healing dice), and the why
when greyed.

- **Sort** (one at a time; `hextable.spellSort`): Level (default), Name,
  School (`def.school`), Casting time (`def.time`).
- **Ready** (#1223, client only): above the level groups, whatever the sort, a short group of the
  spells the viewer pinned for this creature (a star button of 44 px beside each row, in every
  group), then up to 3 it cast most recently (read from the `cast` events the panel sees; a cast
  from an item or a feature is not counted; kept while the page is open). A spell in Ready is
  **moved** out of its level group, not repeated: the list is as short as it can be and no row id
  is on the page twice. Filters and a fight's "offered" test apply to it as to the rest; a greyed
  row keeps its reason. Pins are kept per device and creature in `hextable.spellPins`
  (`{ creatureId: [spellId] }`); without storage they last until the page closes. The group is not
  drawn when it is empty.
- **Filters** (chips, several at once, not remembered between sessions):

  | Chip | From |
  |---|---|
  | Casting time: Action, Bonus, Reaction, Longer | `def.time` (`action`, `bonus`, `reaction`, anything else is Longer) |
  | Concentration | `def.concentration` |
  | Ritual | `def.ritual` |
  | Cantrips, Prepared | `sp.level === 0`, `sp.level > 0`. **The engine has no spellbook**: `e.spells` is cantrips and prepared spells together, so Prepared is "not a cantrip" and nothing more. A wizard's unprepared spells are not represented. |
  | Can cast now | the row is not greyed |
  | Kind: Damage, Healing, Control, Utility | a derived tag, below |
  | Class | shown only if the creature has more than one class |

- **Where the Kind tag comes from** (amended 15 November 2026: the owner chose to
  **tag spell kinds by hand now**; see E12). The first design below derived
  kinds from the steps and added no field; that stays as the fallback for a
  spell that carries no tag. Derived today: **no pack field exists**. A spell's `def.effects` are steps from a
  closed list (`STEPS` in `schema.js`), and `spellProfile` already walks them
  to decide `harmful` and `heals`. A new pure function there,
  `spellKinds(def)`, returns the kinds from the steps it finds:
  **Damage** for `attack` or `damage` (or `fall`), **Healing** for `heal`,
  `tempHp` or `cure`, **Control** for a harmful `condition`, `move`,
  `teleport`, a `modifier` with `against`, or a `zone`, and **Utility** when
  none of them. A spell can have several. It is returned as `sp.kinds`; the
  client only reads it. The builder lists how the 339 spells fall out and
  fixes the function, not the data, where the split looks wrong; a spell
  entered as `manual` (no steps) is Utility, honestly. **Amended:** a spell may now
  carry its kinds by hand, which settles the spells the steps cannot (the 211 that
  derive `[]`); the spell's own tag wins over the derived one (E12).
- **Class filter and multiclass.** The engine has one class per character
  (`e.cls`, one `casting` in `derive.js`); multiclassing is #175. The Class
  chip is hidden until a character carries more than one, and what it needs
  from #175 is one thing: **each entry of `e.spells` must say which class
  gives it** (for example `e.spellClass[spellId] = classId`). The spell's own
  `def.classes` is the list of lists it is on, and cannot say which of the
  character's classes chose it. No guessing from it.
- **Greyed, and why**, written under the row, from the engine's own checks:
  `blocked(S, e, sp.time)` ("It isn't Tor's turn", "Tor has already used an
  action this turn"), no slot ("Tor has no level 2 spell slots left"), the
  one-slot-spell-per-turn rule, and range ("Nobody within 60 ft", from
  `targetsFor`, for spells aimed at a creature). The toast on a tap stays as
  well.

**Bonus tab.** Everything that costs a Bonus Action, from every kind:
spells with `time: 'bonus'`, features whose `action.time` is `bonus` (Bardic
Inspiration, Second Wind), and the standard actions that are a Bonus Action
for this creature (`actTime`: Disengage or Hide with Nimble Escape). It is a
filter on the other tabs, kept as a tab because it is the question a player
asks every turn: "what can I still do with my bonus action?" Each row also
appears in its own tab.

**Move tab.** Speed left (`budget.move`), as a number and a bar; **Dash**,
**Disengage**, **Dodge**, **Hide**, **Search** and the objects in reach
(`usesFor`), each with its cost and the why; Higher/Lower for fliers (as
today). **Stand up** does not exist as an action: the engine stands a prone
creature by itself at the start of its turn for half its Speed. Until the
engine gets one (below), a prone creature's Move tab says "Prone. You stand
at the start of your turn, using half your Speed." and offers no button.

**Features tab.** Every feature with uses, and the resource it spends, as
rows: name, pips `3 / 4` from `e.uses[f.id]` and `f.uses.max`, "back on a
Short Rest" or "Long Rest" (`usesText`), cost chip, why. Channel Divinity,
Sorcery Points (shown as a pool with the Font of Magic conversions inside),
Wild Shape (with the current form, "leave form"), Lay On Hands (the pool and
its chooser), Rage, Bardic Inspiration, Second Wind. A feature that needs a
choice opens the card from `classes.js`; one that needs a target arms it
(`aimedFeature`). Features with no uses (passive ones) are not listed here;
they are on the Sheet.

**Items tab.** What exists: the creature's `gear` (strings), with its light
if it carries one. Nothing in the engine lets an item *do* anything: no
potions, scrolls or wands with charges, no `items` content, no `item`
action. So the tab is a list, an honest small one, and the DM's torch.
"Potions, scrolls, charges" are a later stage (an `items` content kind that
reuses the effect steps spells use, and an `item` action), listed in the
engine table as not scheduled.

**Conditions on you, how each ends.** The status line carries a pill per
condition and per lasting effect; tapping one opens a small card:

| Source | Says |
|---|---|
| A lasting effect (`S.effects`) | its name, `lasts` ("1 minute"), and `until` as "3 rounds left" or "until 14:30" (the formatting `tracker.js` already has) |
| A concentration effect (`conc`) | "Concentrating on Bless." "Ends if you take damage and fail a Constitution save (DC 10 or half the damage, at most 30), cast another spell that needs Concentration, or are incapacitated." (SRD "Concentration"; the engine's rule is `concentrationCheck`.) A button, **End it**, sends `endEffect` (exists, for effects you own). |
| A condition with no effect behind it | `CONTENT.conditions[id].text` ("Cannot see. ..."), and "Until the DM removes it" for one the DM set with `condition` (the engine's own words when it applies one that nothing ends: "Nothing ends it yet: the DM removes it") |
| Prone | "You stand at the start of your turn, for half your Speed." |
| Dying | "Death saves 1✓ 0✗: rolled for you at the start of your turn." |

**Layouts.**

390 x 844, your turn, Spells tab, a spell armed (rows shrink so the map is
free):

```
┌──────────────────────────────────────┐ 0
│ Round 3 · 08:06             [↶]  [☰] │ top bar 52
│ [Tor][Goblin 2][Brenna][Goblin 1]    │ order strip 30
├──────────────────────────────────────┤ 82
│                                      │
│                the map               │
│        (canvas: taps go to it)       │  about 470 px
│                                [+]   │
│                                [−]   │
│  Fire Bolt: tap a target   [Cancel]  │ #hint
├──────────────────────────────────────┤ 560
│ (Tor) (Brenna) (Ilya)                │ #party chips, 36
│ Tor · Cleric 3       [Sheet][End turn]│ head, 40
│ ▓▓▓▓▓▓░░ 14/24 HP · AC 16            │ 20
│ L1 ●●○  L2 ●○ · Bless (C) 8r ▸       │ status, 28
│ ┌──────────────────────────────────┐ │
│ │ Fire Bolt  cantrip · A · 120 ft  │ │ rows, 2 x 52
│ │ Guiding Bolt L1 · A · 4d6 radiant│ │
│ └──────────────────────────────────┘ │
│ [Attacks][Spells][Bonus][Move][Feat]▸│ tabs, 48, at the thumb
└──────────────────────────────────────┘ 844
```

- Compact by default: about 286 px of panel, so the map keeps about 470 px.
- **Browsing a long list** (Spells with filters) raises the panel to at most
  55 % of the height; **arming a row collapses it again** to the compact
  height, so the map is free to tap a target. Cancelling brings it back. A
  drag on the head moves between compact and raised.
- With a spell armed on a phone the rows are hidden and only head, status
  and tabs remain, about 160 px.

1280 x 800, the drawer pinned:

```
┌──────────────────────────────────────────────────────────┬────────────┐
│ Round 3 · Day 1 08:06                             [↶] [☰]│ Turns  ... │
│ [Tor][Goblin 2][Brenna][Goblin 1]                        │ Round 3    │
│                                                          │ ▶Tor  14/24│
│                         the map                          │  Goblin 2  │
│                                                  [+]     │            │
│                                                  [−]     │            │
│       Fire Bolt: tap a target [Cancel]                   │            │
│   ┌──────────────── action panel (max 760) ───────────┐  │            │
│   │ (Tor)(Brenna)(Ilya)                               │  │            │
│   │ Tor · Cleric 3                [Sheet] [End turn]  │  │            │
│   │ ▓▓▓▓▓▓░░ 14/24 · AC 16 · L1 ●●○ L2 ●○ · Bless (C) │  │            │
│   │ Fire Bolt   cantrip A 120 ft  | Guiding Bolt L1 A │  │            │
│   │ Sacred Flame cantrip A DEX    | Bless L1 A C      │  │            │
│   │ [Attacks][Spells][Bonus][Move][Features][Items]   │  │            │
│   └───────────────────────────────────────────────────┘  │            │
└──────────────────────────────────────────────────────────┴────────────┘
```

On a desktop the rows run in two columns, and the panel is at most 40 % of
the height. The tabs read as a bar, `1` to `6` switch to them when no field
has focus.

**How armed features and class choosers fit.** Arming is unchanged: a tap on
a row sets `mode` (`attack`, `spell`, `feature`, `action`, `follow`);
`refresh()` computes highlights and the hint as it does now. The panel only
reads `mode` to paint the armed row and to collapse. `CLS.sync(mode)` and
`CLS.refused(msg)` keep working because the choosers are still opened by the
same callbacks. `button()` in `app.js` is replaced by a row builder that
adds the visible `why` line and `aria-disabled` instead of `opacity: .45`
alone.

#### The lead

The owner's rule, 15 November 2026. His question: "what happens if two people select lead
the party? ... what if the leader runs off for a bathroom break, are they stuck? DM
intervention or does lead party always display and then we get into a who clicked last
(that's team dynamics and part of the game, so I'm ok with it)." Confirmed with him as:
**"Lead the party" is always shown to every player; whoever taps it last leads; the DM can
take or give the lead at any time.**

- **Always shown.** The row is in the Explore tab for every player with a party character
  selected, and for the DM, whatever the party is doing. It is greyed with its reason when
  the engine would refuse ("Nobody falls into line in the middle of a fight.", alone, the
  character is down), and never hidden, so nobody has to ask the DM for it.
- **The last tap leads.** Lead sends `partyFollow { leader }` for a character the player
  controls, and takes effect at once, with no confirmation and no consent from whoever led
  before: the party members that player controls, and those already following the new leader,
  fall in behind the new one, the old leader included. Two players tapping together are two
  actions and the server applies them in the order they arrive, so the later leads. The owner
  called this team dynamics and part of the game; nothing arbitrates it. **A player leads only
  those who agreed (#1811, playtest 14 December, item 5):** every other party member who could
  have followed is left as they are and asked (see "A lead asks", below). The DM's `partyFollow`
  and a solo table's still take everyone (E21).
- **A leader who steps away is not a jam.** Anyone can take the lead by tapping, any
  follower can stop following (`follow { actor, leader: null }`, as now), and the DM can give
  the lead to anyone.
- **The DM takes or gives the lead.** The DM sends `partyFollow { leader }` with any party
  character, to lead with that character themself or to hand the lead to a player's, and
  the marching order list in the DM tab has a Give the lead button on each row. "At any
  time" is read as at any time **outside a fight**, since following and formations are
  refused in a fight as they are now (E21: "Nobody falls into line in the middle of a fight.")
  **(design choice, lead's proposal: the owner said "at any time" and was not asked about a
  fight)**.
- **Everyone can see who leads, and when it changes.** The leader's pawn and chip carry a
  lead mark; the log says "Tor takes the lead." (it reads the existing `formation` and
  `follow` events, which players are already sent); and the player who led before gets a toast
  with the same words **(design choice, lead's proposal)**. A party's lead is public to the
  party and nothing else is sent.
- **The formation popup** (E22) still opens for the player who just took the lead, who may
  Cancel; the shape it keeps is the new leader's own, as E21 has it.

No engine change is needed: a test pins the rule (task T3b).

### Decision 7: preferences and settings

**Rule.** A thing that changes how *this person's screen* looks or behaves is
a **client preference** and lives in `localStorage` under `hextable.*`
(through `prefs`). A thing that changes **the rules or what the whole table
sees** is a **table setting**, lives in `state.settings`, and is set by the
DM with the `setting` action. A player never needs a table setting to be
changeable, and a table setting never depends on a device.

| What | Kind | Stored | Exists |
|---|---|---|---|
| Theme | client | `hextable.theme` | yes (`btn-look`) |
| Drawer side (right, left) | client | `hextable.drawerSide` | new |
| Drawer pinned (desktop) | client | `hextable.drawerPin` | Removed (owner, 28 Nov, #888). |
| Default action tab (auto, remember) | client | `hextable.panelTab` | new |
| Spell sort order | client | `hextable.spellSort` | new |
| Pinned spells, per creature | client | `hextable.spellPins` | new (#1223) |
| Log filters | client | `hextable.logFilter` | new |
| Animation speed on this device (follow the table, flow, instant) | client, may only be quicker than the table's | `hextable.pace` | yes |
| Dice shown (full, quick, off); always throw my dice at once | client | `hextable.dice`, `hextable.diceAutoMine` | yes |
| Throw the monsters' dice for me (DM, this device) | client | `hextable.diceMonsters` | yes |
| Floors look (rooms, hex); cut away near walls; cave edges | client | `hextable.floors`, `hextable.cutaway`, `hextable.caves` | **address parameters only today** (`?hex`, `?nocut`, `?nocave` in `themes.js`); they become stored preferences, the address parameter still wins for a test |
| Renderer | client, advanced | `hextable.renderer` | yes (`?renderer=`), `none` only (a table without a picture, for tests); there is one renderer that draws, so there is no control in Settings (R14 step 2, #355; the Classic/3D control of R14 step 1 went with the classic renderer) |
| Pace of the table (wait, flow, instant) | **table** | `settings.pace` | yes |
| How dice are rolled (auto, throw) | table | `settings.diceThrow` | yes |
| Sight, unseen turns, cover, climbing, vertical distance, passive finds, engage range, auto-engage | table | `settings.*` | yes |
| Who reviews rewards (dm, auto, off) | table | `settings.conclusion` | new |
| How XP is shared (split, full) | table | `settings.xpShare` | new |
| The session token, the solo game, saved pins | not preferences | `hextable.session`, `hextable.solo`, `hextable.solo.pins` | `pins` new |

The Settings tab shows the client preferences, grouped (Look, Controls,
Animation and dice, Table), and a read-only list of the table's rules in
plain words for players ("The DM has set the table to: wait for each beat."
is `#pace-table` today); for the DM each line is a link to where it is
changed (the DM tab). Preferences are per device, not per person: there are
no accounts.

**The dice stand on the board** (#1718). A thrown die is a solid in the board's own world, not a picture held up to the glass. `R.cameraAngles()` gives, besides `yaw` and `pitch`, `at` (the point the camera looks at; its height is the floor there, which the camera follows, #1715), `project(x, y, z)` (a world point to a pixel) and `ground(px, py, y)` (a pixel to the point of the horizontal plane at height `y`). `dice.js` lays a throw out on the screen as before, reads the floor at that spot of the screen at the look-at height, and from then on keeps each die at a place and a world turn on that plane: every corner of every face goes through the camera's own projection each frame, so the face that counts lies in the plane of the hexes, in their perspective, at the ground, at z60 and at z-60 alike, and its shadow and the patch under the throw are circles of the floor seen as it is seen. A die is between 0.6 and 1.0 drawing units from centre to corner (a hex is 1.73 across), larger on a screen where that would not read. A number that is still shorter than 20 px on the die (`READABLE_PX`: a phone, a low camera) is also written flat on the table in front of the die, in the same plane, never by lifting the die. A renderer that gives no `project` (the flat one) is given a straight-on stand-in with the same yaw and pitch. The numbers come from the engine's events as before; nothing here is rolled. The reduced-motion timing is unchanged. `docs/specs/dice.md` 5.2 still describes the earlier flat-patch drawing and wants this paragraph's account when that file is next touched.

## What the engine must add

One table for the engine lane. "Version" is the state version
(`VERSION` in `migrate.js`, 17 today); "view" is what each role is sent
(`view.js`). Server messages are not state. "Needed for" is the task stage
in the next section.

| # | Addition | Kind | Who may send | DM sees | Players see | Version | Needed for |
|---|---|---|---|---|---|---|---|
| E1 | `checkEnd`: defeat only when no party `pc` is up and none is dying (dead, or Stable); outside a fight `fallen` as Decision 1 says. Tests for: all dying keeps the fight going; a 20 revives; all Stable ends it. | rule change, no new shape | engine | `encounterEnd { result: 'defeat' }`, now after the saves | the same | no | 5 |
| E2 | Fight pin and rest pin in `history.js`: `pin(kind, mark)`, `rewind(state, kind)`, kept in the history dump (`v: 2`, older files load with no pins), counted in `UNDO_BYTES`, never trimmed first. A pin is made when `startEncounter`, `rest` and `shortRest` succeed; dropped by `loadMap`, and the fight pin by a rest. `rewind` keeps `state.rng`. | history | — | `undoable` gains `pins: { fight, rest }` (booleans) | nothing | no | 5 |
| E3 | `{t:"rewind", to:"fight"\|"rest"}`: server handler in `tables.js` beside `undo`, and `t.rewind` in `localTransport` with pins kept in `hextable.solo.pins`. DM only; "Only the DM can rewind." Records one undoable step. | server message | DM | `rewound { to, label }` and a whole view | `rewound { to }` if the step is `shown`, and a whole view | no | 5 |
| E4 | `ADVANCEMENT`: the Character Advancement table as pack data (`content/srd52/advancement.js`: level, xp, proficiency bonus), linted. `lintMonster` also requires `xp`. | content | — | — | — | no | 6 |
| E5 | `xp` on a party `pc` (number), and `state.conclusion` (below). Migration to version 18: `conclusion: null`; each `pc` gets the `xp` its level starts at, from E4. | state | engine | both whole | `xp` on open creatures (every player sees the party's); `conclusion`: `{ id, pending: true }` unpublished, else the published shape | **17 to 18** | 6 |
| E6 | At `endEncounter` with `victory` or `ended` (not `defeat`, not `stalemate`), under `settings.conclusion` (`dm`: build and wait; `auto`: build and publish; `off`: nothing), build `state.conclusion = { id, fight, result, rounds, where, foes: [{ id, name, tpl, xp, counts }], party: [ids], xp: { base, bonus: [{ id, amount, reason }], per: { [pcId]: n } }, loot: [{ id, name, qty, from?, to }], published: false }`. `base` is the sum of `CONTENT.monsters[tpl].xp` over foes with `counts`; a creature with no `tpl` is 0. Under `xpShare: 'split'`, `per[id] = floor((base + bonus) / n)`, n the party `pc`s who took part and are not dead; under `full`, each gets `base + bonus`. | engine | engine | `conclusionReady { id }` | — | 18 | 6 |
| E7 | Action `conclusion`: `{ edit: { foes?: { id: bool }, bonus?: [{ amount, reason }], per?: { id: n }, loot?: { add?: [{ name, qty?, to? }], remove?: [id], assign?: { id: toId\|null } } } }`, `{ publish: true }`, `{ skip: true }`. Refused unless there is an unpublished conclusion. `publish`: adds `per` to each `xp` (and emits `levelReady` where a threshold is crossed), pushes each assigned loot line into that member's `gear`, records the `conclusion` event and a public `chronicle` (`tags: ['fight']`), sets `published`. `skip` clears it. Limits: 40 loot lines, 20 bonus lines, name 60, reason 80. | action | DM only ("Only the DM can settle the rewards.") | events `conclusionEdited { id }` (never to players), `conclusion`, `xp`, `gear`, `levelReady`, `chronicle` | `conclusion` (shaped: creatures the party knew only; totals, bonus reasons, loot), `xp { id, amount, total }`, `gear` (open creatures), `levelReady { id, level }`, `chronicle` (public) | 18 | 6 |
| E8 | `view.js`: `conclusion` in `playerView` (pending marker, then published shape); event `gear` sent to players for creatures that are open (theirs). Extend `gear` with `why` (`dm`, `loot`, `pass`, `drop`, `pickup`) and `with`. | view | — | everything | as the cell above | no | 6 |
| E9 | Settings `conclusion` (`dm`, `auto`, `off`; default `dm`) and `xpShare` (`split`, `full`; default `split`) in `SETTINGS`. | settings | DM (`setting`) | in `settings` | in `settings` (sent as today) | no (absent means default) | 6 |
| E10 | `encounterStart` gains `id` and `where`; `encounterEnd` gains `fight`. `where` is the name of a revealed region holding the fight's centre, else the map's name; never an unrevealed one. | event fields | engine | all | all | no | 7 |
| E11 | `{t:"history", fight: id}`: the server returns the record from that fight's `encounterStart` to its `encounterEnd`, through `viewEvents`, up to 500 entries. | server message | any member | redacted as `history` is | redacted as `history` is | no | 7 |
| E12 | `spellKinds(def)` in `effects.js`, returned as `sp.kinds` by `spellProfile`; a test that lists every spell's kinds so a mistake shows. | rules helper | — | — | — | no | 4 |
| E13 | Multiclass: each entry of `e.spells` says which class gives it (`e.spellClass[id]`), and `e.classes` lists the classes. Asked of #175, not built here. | state | engine (#175) | yes | yes (own) | with #175 | 4 (the Class chip only) |
| E14 | `stand { actor }`: a prone creature on its turn stands, spending half its Speed (floor, in feet); event `stood`. The SRD allows it during a move. | action | controller, DM | `stood` | `stood` | no | 4 (optional) |
| E15 | `cast { ritual: true }`: a spell with `def.ritual`, outside a fight, no slot, ten minutes on the clock; refused otherwise. | action field | controller, DM | `cast`, `time` | the same | no | 3 (optional) |
| E16 | `setLight` allowed for the controller when their `gear` names the item (the same name match `hasKey` and `hasTool` use). | permission | controller, DM | `light` | `light` | no | 3 (optional) |
| E17 | Items between creatures: `pass { actor, item, to }` (a party member within 5 ft), `drop { actor, item }`, `pickUp { actor, object }`, and a map object kind `pile` with `contents` (a content addition and an amendment to `maps-and-objects.md`). One `gear` event per side with `why` and `with`. | actions, content | controller, DM | `gear` | `gear` for open creatures; `object` for a pile in view | 18 or later | 6g (after 6) |
| E18 | Items that do things (potions, scrolls, wands with charges): an `items` content kind reusing the effect steps, and an `item` action. | content, action | controller, DM | — | — | later | not scheduled |
| E19 | The monster AI may attack a creature at 0 Hit Points (SRD: within 5 ft, a critical hit that adds failures). Only if the owner says so (question 1). | AI | engine | — | — | no | after 5 |
| E20 | Stepping away (#300, the owner's first comment on #246): `stepAway { actor, how? }`, `stepBack { actor }`, settings `away` and `breaks`. Built; see the build notes, "E20: stepping away". | actions, settings | controller (as `breaks` allows), DM | everything | their party's `away` field and events only | 22 (turn stamps) | the tracker control, the break button |
| E23 | **Amended by #585 (the owner, 20 November 2026, 06:50 ET): the SRD by default, landing first a table rule, `strikeFirst`.** Off (the default for a new table): an attack, a hostile cast or a monster's action outside a fight starts the fight and is not made; everyone rolls Initiative, and the creature makes it on its turn (Surprise, Disadvantage on Initiative for a surprised creature, is not built: DEBT W31). The DM chooses in the Fight section ("Strike first": Off (SRD) / Spells only / Spells and attacks). 'casts' (Spells only) is the rule #372 built, unchanged: the DM's hostile cast at a party member lands first, only while "Start a fight when the party comes near enemies" (`autoEngage`) is on. 'all' (Spells and attacks): a hostile cast, a character's attack and a monster's `act` at a creature of another side, by the DM or a player, land first, then the fight starts, with the guarantees below; `autoEngage` plays no part. A table saved before state version 27 gets 'casts' where `autoEngage` was on, else 'off', and plays exactly as it did. See the build note "Strike first (#585)". What follows is the row as #372 had it. **A hostile cast at a party member lands, then the fight starts** (the owner, 15 November 2026, body item 8 of #193; it was dropped, DEBT T7). With `autoEngage` on and no fight, the DM's `cast` of a harmful spell at a party member runs its steps (slot spent, saves, damage, conditions) and **then** starts the fight; before #372 `casting.js` returned into `startEncounter` or `engage` before anything resolved, so the cast was lost. **Built for casts only (#372; see the build note "E23: a hostile cast lands, then the fight starts").** The DM's `attack` and a monster's `act` are not built: the proposal below that they land too is unconfirmed (DEBT W30), and so is the round-1 action (`CAST_TAKES_FIRST_ACTION`, `false`). Proposals for the details (design choice, lead's proposal): the fight starts after the cast has resolved and the events are kept in order (`castEnd`, then `encounterStart`); initiative is rolled as it is today; the caster's Action for round 1 counts as used, the slot is spent once and not again; a spell that kills or drops the whole party can end the fight the moment it starts (the defeat rules of Decision 1 apply). The same drop exists for `attack` and monster `act` (`attacks.js`, the `autoEngage` branch before `engage`); to be consistent the lead proposes they land too, which the owner has not said and is to confirm. A rejected cast still changes nothing. | action, `casting.js`, `attacks.js` | DM (and a player's cast, if the owner confirms the proposal) | everything | the events as for any cast, then the fight's events | no | none |

Nothing in E1 to E20 lets a client send what the engine should compute: the
client sends `conclusion`, `pass`, `rewind` and the existing actions, and
reads `state` and events.

## Tasks

Ordered so each stage is useful alone. "Client agent" is a Sonnet client-lane
agent; "engine lane" is the strongest model, since these change `engine.js`,
`view.js` or the server (`docs/DEBT.md`). Each task is one pull request and
lists the files it may touch (`AGENTS.md`: anything else, stop and say so in
the issue). Every one runs `npm test` and `npm run build`; the client ones are
checked at 390 x 844 with touch and at 1280 x 800 (`npm run smoke` by hand).

| # | Task | Who | Touches | Done when |
|---|---|---|---|---|
| T1 | **The drawer, Settings, About.** Closes #173. `#btn-menu`, `#drawer` with tabs Turns (the existing tracker for now), Sheet, Log, Handouts, DM, Settings, About; the existing panels re-parented by id; side and pin preferences; Theme select replaces `#btn-look`; device preferences moved into Settings; floors, cut-away and caves become stored preferences (address parameters still win); `about.js` text; the splash line and an About link on `#lobby`. | client agent | `packages/client/index.html`, `style.css`, `app.js`, `themes.js`, `drawer.js` (new), `about.js` (new), `handouts.js` and `scenes.js` (only the `openPanel` they are given), `scripts/smoke.mjs`, `docs/` | Every old button's job is reachable; the drawer opens from the right and, with the preference, from the left; on a phone it stops above the dock and the dock stays usable; Escape, scrim, swipe and burger close it; focus returns to the burger; About shows the SRD text exactly as `reference/srd52/README.md` has it; the smoke script still passes; nothing is lost from the list in Decision 2. |
| T2 | **The tracker in the drawer.** Rows as in Decision 3: initiative for own side, unseen ghost row, Dying counts, Reaction used for own side only, DM's controls kept and folded behind Edit on a phone; `#order` opens the drawer on the tracker; the turn is announced once per turn through the live region. | client agent | `packages/client/tracker.js`, `style.css`, `index.html`, `app.js` (small) | A player's tracker, with a hidden creature acting, shows no number and no name that the view did not send; the DM's shows all; tapping a row selects, focuses and, on a phone, closes the drawer; works at both sizes; a test in `tests/` drives `rows`/`rowHTML` from a `playerView` and from the full state. |
| T3 | **The action panel shell.** `actionpanel.js`: the head, status line with how-it-ends cards, and tabs by `panelContext`; the **Explore** and **Reactions** tabs from what exists (`usesFor`, Follow, Search, Hide, `reactionsHtml`); one temporary tab, "All", holding today's `#actions` bar unchanged so nothing is lost before T4; compact and raised heights; the `panelTab` preference. E15 and E16 optional beside it. | client agent (engine lane for E15, E16) | `packages/client/index.html`, `style.css`, `app.js`, `actionpanel.js` (new), `reactionsheet.js`, `features.js` (export only) | Exploring shows Explore first with the ranking of Decision 6, the DM's rest buttons, no Lead the party for a player; on another's turn Reactions is greyed with a reason or, with a pending prompt, active and pulsing while `#rp` still answers; the map stays tappable at both sizes; `panelContext` and `rankExplore` have tests. |
| T3b | **The lead rule.** Decision 6's "The lead": Lead the party always shown in the Explore tab (greyed with its reason, never hidden), the lead mark on the leader's chip and pawn, the log line and the toast to the previous leader, Give the lead on each row of the DM's marching order. The engine needs no change: one test pins that a second `partyFollow` by another controller takes the lead and puts the old leader behind, that the DM may give it to any party character outside a fight, and that a fight refuses it. After E22 (built). | client agent (the test: engine lane reviews) | `packages/client/actionpanel.js`, `app.js` (`describe`, the toast, the lead mark), `tracker.js`, `formation.js` (the DM's row), `packages/client/test/`, `packages/rules/test/` (the pinning test only), `scripts/smoke/formation.mjs` | at both sizes, two players and the DM: both see Lead the party at all times; each tap takes the lead and the log says who; the previous leader is told; the DM gives it to a third character; in a fight the row is greyed with the engine's sentence; no page errors |
| T4e | **Spell kinds.** E12 (and E14 `stand` if taken). **Amended 15 November 2026:** the optional spell field `kinds` (schema amendment), `spellKinds` preferring it, and every spell tagged by hand. | engine lane | `packages/rules/src/effects.js`, `content/schema.js`, `content/srd52/spells*.js`, `engine.js` (only if E14), `tests/` | `spellKinds` returns kinds for every spell; the test prints the split and fails on an untagged manual spell; a tag outside `SPELL_KINDS` or a repeat is refused by `lintPack`; the derived kinds are unchanged for an untagged spell. |
| T4f | **A hostile cast lands, then the fight starts.** E23. *Built for casts (#372); since #585 a table rule, `strikeFirst` ('off' by default; 'casts' as #372 built it; 'all' adds attacks and a monster's `act`; DEBT W30 decided by the owner).* | engine lane | `packages/rules/src/engine/casting.js`, `attacks.js` (if confirmed), `docs/DEBT.md` (strike the T7 note), `tests/` | With `autoEngage` on and no fight, a DM's harmful cast at a party member deals its damage or applies its condition, spends the slot once, and then the fight starts with the events in that order; with `autoEngage` off nothing changes; a rejected cast changes nothing; the same replays from the seed. |
| T4a | **Attacks, Bonus, Move, Features tabs.** Rows with visible reasons; Bonus built as the filter described; Move with the budget, standard actions, objects in reach, fly; Features with pips and recharge text; "All" removed once these cover what it held. | client agent | `actionpanel.js`, `app.js` (the `refresh()` bar code is removed), `features.js`, `classes.js` (only where it returns buttons), `style.css`, `tests/` | Every button the old bar built has a row; a greyed row names its reason on screen; Second Wind, Dash, Disengage, Hide, Search, objects and fly rows behave as before; the choosers still open; monsters' `actions` list under Attacks. |
| T4b | **Spells and Items tabs.** The slot strip, sort, filters, the Kind chip from `sp.kinds`, Cantrips and Prepared, Can cast now, the Class chip hidden until #175, Metamagic entry, Items as gear and light. | client agent | `actionpanel.js`, `style.css`, `tests/` | The slot strip is visible whatever the sort; sort and each filter work and combine; a spell greyed shows its reason, including "Nobody within N ft"; a spell armed collapses the panel on a phone and cancelling restores it; sort order is remembered. |
| T5e | **Defeat, engine.** E1, E2, E3. | engine lane | `packages/rules/src/engine.js`, `history.js`, `packages/server/src/tables.js`, `packages/client/transport.js` (`rewind`, pins), `packages/server/README.md`, `docs/DEBT.md` (strike W10 where fixed), `tests/` | A party all at 0 keeps fighting until saves resolve; a 20 revives; all-Stable or all-dead ends in `defeat`; `rewind` restores the fight start with new dice and Undo takes it back; a pin survives a server restart and is dropped by `loadMap`; players cannot send `rewind`. |
| T5c | **Defeat, client.** `defeat.js`: the card for players and the DM, from `fallen(S)`; the three choices with their greyed reasons from `undoable.pins`; solo wording; reopen from the DM tab. | client agent | `packages/client/defeat.js` (new), `index.html`, `style.css`, `app.js`, `transport.js` (`rewind` call only), `tests/` | The owner's scenario (party wiped) shows the card for a player and the DM at both sizes; Rewind returns the start of the fight and the log says so; Carry on closes it; a reload while defeated shows it again. |
| T6e | **Rewards, engine.** E4 to E9. | engine lane | `packages/rules/src/engine.js`, `view.js`, `migrate.js`, `content/srd52/advancement.js` (new), `content/index.js`, `content/schema.js`, `packages/server/README.md`, `tests/` | A won fight makes a conclusion with XP from the pack; `edit`, `publish`, `skip` work and are undoable; players get the pending marker and, after publish, the shaped record and no more; gear events reach players for their own; `levelReady` fires at a threshold; a hidden foe's XP does not name it; state migrates 17 to 18. |
| T6c | **Rewards, client.** `conclusion.js`: the DM's step (foes, bonus lines with reasons, shares, loot add and assign), the card players see, the pending line, "Ready to level up"; the settings in the DM tab. | client agent | `packages/client/conclusion.js` (new), `index.html`, `style.css`, `app.js`, `tablecontrols.js`, `tests/` | A DM can win a fight, add 50 XP "Freed the prisoner" and a shortbow for Ilya, publish, and every player sees exactly that; before publish players see only the pending line; solo is one step. |
| T6g | **Items between creatures.** E17: `pass`, `drop`, `pickUp`, `pile`; the Items tab rows "Give...", "Drop". | engine lane, then client agent | `engine.js`, `view.js`, `content/srd52/objects.js`, `docs/specs/maps-and-objects.md`, `actionpanel.js`, `tests/` | An item can be handed over and dropped and picked up; each is a `gear` event the players of the table see and the log shows; a pile on the map is seen only where it is in view. |
| T7e | **The log, engine.** E10 and E11. | engine lane | `engine.js`, `packages/server/src/tables.js`, `packages/server/README.md`, `tests/` | `encounterStart` has `id` and `where`; `encounterEnd` has `fight`; `history { fight }` returns one fight's record, redacted; a hidden creature's lines are absent for a player. |
| T7c | **The log by combat.** `logview.js`: groups, summaries from `conclusion`, rounds, filters, the Exploring runs, lazy load of older fights; the log's `kind` on every `describe` result. | client agent | `packages/client/logview.js` (new), `app.js` (`beat`, `renderLog`, `describe`), `style.css`, `tests/` | A fight is one collapsed entry with its summary line; open it for the blow-by-blow by round; trades, loot and picked-up or dropped items (as far as the engine sends them) are always present and filterable; a player's log holds nothing a player was not sent; the DM-only chip shows the rest; a reload rebuilds the groups. |

T1, T2 and T3 and T4a to T4b are client-only apart from small engine items
marked optional; they can go in this order with no engine wait. T5e and T6e
can start at any time and are independent of each other; T5c needs T5e, T6c
needs T6e, T7c needs T6e and T7e. T4b's Class chip waits for #175 and ships
hidden meanwhile.

## Risks

- **`app.js` is one file of nearly a thousand lines, and T1, T3 and T4a all
  edit its `refresh()`.** Land them one at a time, in order, and move code
  out of `app.js` into the new module in the same PR, never leave a copy.
- **The panels share ids with the smoke script and with `handouts.js`,
  `scenes.js` and `classes.js`.** Re-parent, do not rename. T1 runs the
  smoke script before and after.
- **Pins cost storage.** A pin is a full copy of the state without the
  timeline. On the server they share the 8 MB budget; in solo they are in
  `localStorage` (about 5 MB) next to the game, and a big map can leave no
  room. The pin is then not made, the DM is told once, and Decision 1 greys
  the choice with its reason. A table that never rewinds pays for two copies.
- **Changing `checkEnd` changes how every fight ends.** A party that is all
  down and dying used to end the fight at once; now the fight runs on a few
  rounds with the monsters passing. Test it against the existing fight tests,
  and the AI's `endTurn` for a foe with nobody to attack.
- **XP numbers can leak a hidden monster.** Handled by the DM's step; and the
  `auto` setting turns that step off on purpose, so its description in the DM
  panel says so.
- **Sorting and filtering are presentation, but the Kind tag is derived.**
  A wrong tag is a wrong filter, not a wrong rule. The test that prints every
  spell's kinds is there to be read by a person once.
- **Many tabs on a small screen.** Six tabs at 390 px is 65 px each; the
  labels are short and the strip scrolls. If a playtest shows it is too
  tight, Bonus (a filter) is the one to fold into Spells and Features.
- **A pinned drawer narrows the canvas.** Removed (owner, 28 Nov, #888).
- **The class chip, Items that do things, ritual casting and a spellbook are
  engine work that is not scheduled or belongs to others (#175).** The
  panel ships without them and says so on screen instead of showing a control
  that does nothing.

## Questions for the owner

Only those whose answer changes the design. All seven were answered by the owner on 15
November 2026 (issue #193, the comment "Q&A lead, 15 November, 09:15 ET", body item 5): six
defaults confirmed, one changed.

1. **Should monsters finish off the dying?** By the SRD an attack within 5 ft
   on a creature at 0 Hit Points is a critical hit that adds failures. With
   defeat as Decision 1 puts it, the AI leaves the dying alone. *Answered 15 November 2026:
   default confirmed: monsters do not finish off the dying.* The draft's "it does" meant
   that the AI does leave the dying alone, with no change to the AI; the DM can `harm` by
   hand, and E19 is built only if the owner later asks for it. What changed: nothing.
2. **Rewind and the dice.** After "go back to the start of the fight", should
   the dice **repeat** (the same choices give the same results, like Undo) or
   **continue** (new dice)? *Answered 15 November 2026: default confirmed: continue (new
   dice).* What changed: nothing.
3. **How XP is shared.** The SRD gives each monster's XP and says the GM
   awards it, and says nothing about dividing it. *Answered 15 November 2026: default
   confirmed: divided equally among the characters who took part and did not die
   (`xpShare` `full` gives each the whole amount); a character who fell and was brought
   back still shares, if alive at the end.* What changed: nothing.
4. **Can a player lead the party?** `partyFollow` was DM only; the owner's Explore tab lists
   "lead the party". Letting a player send everyone else falling in behind them overrides
   other players' characters. *Answered 15 November 2026: changed; the default ("DM only")
   is replaced.* The owner: "what happens if two people select lead the party? ... what if
   the leader runs off for a bathroom break, are they stuck? DM intervention or does lead
   party always display and then we get into a who clicked last (that's team dynamics and
   part of the game, so I'm ok with it)." Confirmed with him as: **"Lead the party" is always
   shown to every player; whoever taps it last leads; the DM can take or give the lead at any
   time.** What changed: Decision 6's Explore row and its new subsection "The lead"; the
   "Where we are" row; task T3b. Overtaken in part: E21 and E22 (built on 14 November, the
   owner's "a player may lead") already let whoever controls the leader send `partyFollow`
   and offered Lead to controllers outside a fight, so the engine already behaves as the
   answer says and what is left is the always-shown row, the lead mark, the log line and
   the DM's Give the lead. "At any time" is read as outside a fight (the lead's proposal).
5. **Two searches or one.** *Answered 15 November 2026: default confirmed: one (Decision
   6).* The one button can carry both words. What changed: nothing.
6. **Should the drawer open itself?** At the start of a fight, or when the
   DM publishes rewards. *Answered 15 November 2026: default confirmed: no, the burger
   carries a badge; the defeat and rewards cards open themselves because they are the
   table's turning points.* What changed: nothing.
7. **Items that do things.** The Items tab lists names until potions and
   scrolls exist as content with effects. *Answered 15 November 2026: default confirmed:
   later (E18), after Roadmap milestone 2.* What changed: nothing in the spec. Overtaken:
   E18 (using items, #276) and its follow-up (#284) were built before this answer was
   given, so the owner's "later" describes a state that had already passed; the item
   effects they built stay.

**Also confirmed on 15 November 2026 (body item 6): the wording of the defeat card, as
written in Decision 1:** "The party has fallen." and "The DM will decide what happens next."
for players, with the DM's three choices "Go back to the start of the fight", "Go back to
the last rest" and "Carry on from here". What changed: nothing.

## Build notes

What was settled while building, and where the build differs from the text above.

### Engine, part 1 (T5e, T7e, T4e)

- **E1.** As written. `checkEnd` counts a party's characters (`kind: 'pc'`); a fight with none of
  them on the party's side counts that side whole, as before. A death save that leaves the last
  dying character Stable or dead ends the fight there, before the next turn starts. `fallen(s)` and
  `dying(e)` are exported from `engine.js` so the client reads the rule instead of repeating it.
  No existing fight test had to change.
- **E2, E3.** As written, with these settled: a fight pin is taken whenever an action's events hold
  `encounterStart` (a move or attack that starts a fight pins too), from the state before that
  action. Kept from now on a rewind, not from the pin: the dice stream (owner question 2's default,
  new dice; the dice are a stream in the state, so replaying actions from any saved state is still
  exact, and undo and redo of the rewind are exact), the id counter `seq` (the fight fought again
  has a new id), the timeline (the record keeps the lost fight) and who holds which character.
  Undo and redo leave the pins alone. Players are always sent `rewound { to }`; the undo step's
  label is shown to players too, since going back is something the whole table sees.
  `track()` returns whether the pins changed, so the solo transport writes `hextable.solo.pins`
  only then; if the browser refuses the space, `undoInfo.pinsError` says so and there are no pins.
  The server transport's `rewind` call is left to T5c.
- **E10.** The fight's id on `encounterStart` is named **`fight`, not `id`**: in an event `id`
  names a creature, and `viewEvents` drops an event whose `id` a player may not know. So both
  events carry `fight`. `where` is `null` only for a map with no name.
- **E11.** As written; the answer is `{ t:"history", fight, entries, cut }`, the first 500 entries
  of the fight as the asker may see them, `cut` true if there were more.
- **E12.** `spellKinds(def)` and `sp.kinds`. A spell whose steps are only `manual` (perhaps behind
  an attack roll or a save) gets **no kind**, `[]`, because the engine cannot tell what it is for
  and does not guess; today that is 211 of 339 spells. The client shows those under every kind,
  marked as not known. Steps under a teleport's `blocked` branch (what befalls the caster) do not
  count. `tempHp` and `cure` count as healing.
  **Amended 15 November 2026 (body item 9 of #193: "tag by hand now").** What was
  checked: kinds are **derived from steps today and nowhere stored**
  (`spellKinds` and `SPELL_KINDS` in `effects.js`; `content/schema.js` has no spell
  field for kinds, and `lintSpell` would not refuse an unknown key but
  `homebrew.md` strict mode would). So hand-tagging **needs a schema amendment**:
  an optional spell field **`kinds`**, a list drawn from `SPELL_KINDS` (`damage`,
  `healing`, `control`, `utility`), at most four, no repeats, named `kinds` and
  not `kind` because an `attack` step already has a `kind` of `weapon` or `spell`
  (the name is the lead's proposal). `schema.js` exports the list and
  `lintSpell` checks it; `spellKinds(def)` returns the tag when present and the
  derivation otherwise; `homebrew.md`'s `shapes.js` gets the field (B2). The
  211 untagged spells are then tagged by hand in `content/srd52/spells*.js`, a
  content change (data only, no function), done once and checked by a test that
  prints the split and fails if a manual spell is untagged. The client is
  unchanged. `npm run content` should count untagged spells.
- **E13** was done by #182 (`e.spellClass`, `e.classes`); nothing added here.
- **E14.** `stand { actor }`: in a fight only on its own turn and for half its Speed (refused with
  the feet needed if too little is left); outside a fight it costs nothing.

### Engine, part 2 (T6e)

- **E4.** `content/srd52/advancement.js`, read from `reference/srd52/srd52-flow.txt` (the Character
  Advancement table under Level Advancement) and checked against the page layout copy; linted
  (levels 1 to 20, XP rising from 0, Proficiency Bonus +2 to +6). `lintMonster` requires `xp`.
  `xpFor(level)` and `levelForXp(xp)` in `rewards.js`.
- **E5.** State version **19** (the spec said 18; #182 took 18). `xp` on every party character,
  set by `makeEntity` from its level and kept across `setSheet` and `levelUp` (never below the new
  level's threshold). `state.conclusion` is `null` in a new game; the migration drops one that is not
  whole. The settings are filled in by the migration and in a new game.
- **E6, E7.** In `rewards.js` (`concludeFight`, `rewardActions`), called from `endEncounter`. The
  conclusion's `id` is the fight's id. Events about it carry **`fight`, not `id`**, for the reason
  given for E10. Settled beyond the text: `edit.bonus` replaces the whole list; `edit.per` sets a
  share by hand, and that share is then kept when foes or bonus change (`xp.fixed` lists them),
  until `per: { id: null }` gives it back to the engine; loot lines have ids `l1, l2...`, bonus
  lines `b1...`; `edit.loot.add` takes `from` and `to`. A bonus is 0 or more (a penalty is a lower
  share). An unpublished conclusion is never replaced (#2459): what the next fight won or ended has
  to give is added to it (foes, each counted once; loot, bonus lines and the DM's edits stay; a share
  set by hand takes the new fight's share on top, unless set to 0), and it takes that fight's `id`
  only if the party knew of something it gave. A fight with nothing to give leaves it as it is. Publishing records `seen` on
  each foe (whether the party knew of it at that moment), which the players' card and the public
  chronicle use. `skip` sends `conclusionSkipped { fight }`, to players too. `levelReady { id, level }`
  is sent when this publish takes a character's total past a threshold above its level; `level` is
  the level its XP now reaches.
- **E8.** `gear` now has `why` (`dm` from `give`, `loot` from a conclusion) and goes to players for
  their own creatures; `with` is sent only if they know of that creature (E17 will use it).
- **E9.** As written.
- Levelling up from XP is not automatic, as the spec says.

### T1 and T2: the drawer, Settings, About, the splash, the tracker (PR for #173 and #181)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `drawer.js` (the drawer), `settings.js` (the Settings tab and `rulesLines`), `about.js` (every word of About, as data),
  `drawer.css`, and changes to `tracker.js`, `themes.js`, `index.html`, `style.css`, `app.js`. `.panel` stays in `style.css` because
  `#qe` and `#fgi` are still fixed panels; the drawer's tabs use `.tabpanel`.
- **Ids kept.** Every panel keeps its id (`tracker`, `sheet`, `log`, `handouts`, `dm`); `#btn-handouts` and `#ho-badge` are the Handouts
  tab and its badge, so `handouts.js` and `scenes.js` needed no change. A tab's `hidden` attribute says it is not the open tab, so the
  app draws only what is shown. New ids: `#btn-menu`, `#menu-badge`, `#drawer`, `#drawer-tabs`, `#tab-*`, `#set-*`, `#splash`, `#lobby-about`.
- **Wide**, the drawer starts below the top bar, not at the top of the screen: the burger can close it and Undo stays one
  tap. Below 1480 px it also stops above the dock, because the dock (760 px, centred) would otherwise sit under it. Pinned: Removed (owner, 28 Nov, #888).
- **Tablets (600 to 899 px)** get the phone behaviour (scrim, modal), (there is no pin any more).
- **Handouts tab:** players with handouts only; the DM's are in the DM tab (no empty list for the DM).
- **Splash:** static in `index.html`, so it shows before the script loads; it goes when a table or the lobby shows, after 10 s in any
  case, and by CSS alone after 12 s if the script never runs. It never waits for anything.
- **Settings.** Theme, floors look, cut-away, caves (stored as `hextable.floors`, `hextable.cutaway`, `hextable.caves`; `?hex`,
  `?nocut` and `?nocave` still win, and then the control is off and says so), drawer side, dice, animation, always throw my dice,
  and for the DM the monsters' dice. The renderer choice stays out, as the table in Decision 7 says. The table's rules are listed in
  plain words (`rulesLines`); for the DM each has a "Change" button that opens the DM tab. Not built: default action tab, spell sort and
  log filters (their features do not exist yet).
- **About.** The attribution is the SRD's own Legal Information text, which uses typographic quotation marks; `test/about.test.js`
  compares it with `reference/srd52/srd52-flow.txt`, the two licences with `LICENSE` and `vendor/three/LICENSE`, the version with
  `package.json` and the credited fonts with the ones `index.html` loads. The five fonts are SIL OFL 1.1; the copyright lines come from
  the Fontsource packaging of the Google Fonts files (see DEBT T12). Model packs: an empty list, rendered as "None yet".
- **Burger badge:** waiting players plus unseen handouts. The "undecided conclusion" part waits for Decision 4.
- **T2, the tracker.** Rows come from `trackerRows(S, { dm })` and `rowHTML`, pure and tested from a `playerView` and from the full state.
  Initiative shows where `order[i].init` is a number (own side for a player; everyone for the DM). A party member at 0 shows
  `Dying 1/0` or `Stable` (player characters only). "Reaction used" is shown only where the record has `reactionUsed`, which only open
  creatures do. The unseen slot is a ghost row, not a button, with no id. A tap on a row selects and focuses, and closes the drawer
  below 900 px; each row with a full record has a Sheet button; the order strip opens the drawer on Turns. On a phone the DM's tick
  boxes, amount, damage, heal and skip are behind an Edit button. The turn is spoken once per change in `#drawer-live`, and not when a
  table is joined.
- **Left out of T2, because the view does not send it:** an initiative number or Reaction used for a creature the party sees but does not
  own. Nothing is computed on the client.
- **Smoke.** `SMOKE_ONLY=drawer` is new. The other passes use `openTab(page, tab)` and `closeMenu(page)` where they used the old buttons.
- **Not checked:** a real phone's swipe (the test drives pointer events), a screen reader, and the three themes beyond Classic and Sunlit.

### T5c and T6c: the defeat card and the rewards (PR for #181)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `defeat.js`, `conclusion.js`, `defeat.css`, `conclusion.css`; small changes to `app.js` (`syncCards`, `describe`), `index.html`,
  `tablecontrols.js` (the two table settings), `settings.js` (two plain-words lines), `transport.js` (`rewind` and `pins` on the server transport).
- **Defeat.** `fallen(S)` from the engine decides; the card is drawn from the state (so a reload shows it) once the beats that led to it have played.
  Players: the card of the spec, the fallen named as "died", "down, stable" or "down, dying", "The DM will decide what happens next."; a close button
  and Escape put it aside, and a line at the top ("The party has fallen. Show") brings it back. The map around the card stays tappable (the dim layer
  lets taps through). The DM: three choices, each with its sentence; a choice the engine says is not available (`undoable.pins`, `pinsError` in solo)
  is greyed and shows the engine's words ("No fight to go back to.") in place of its sentence; a rewind asks first ("Undo brings it back"), and a
  refusal is shown on the card. Solo uses "Try the fight again" / "Go back to the last rest" / "Carry on". "Carry on" closes the card on the DM's
  screen only; the DM tab has "Show the card" to bring it back. Hidden while a reaction question is up.
- **Rewind returns to just before initiative**, not into the fight: the party is standing and no fight is on (the pin is the state before the action
  that started it). The card says "as it was when initiative was called".
- **Rewards.** The DM's form edits with the `conclusion` action exactly as PR #188 documents it: foe ticks, the whole bonus list, shares (a hand-set share
  shows "Set by you. Reset"), loot add, assign and remove. Numbers are sent as typed (a whole number as a number) and the engine's refusal is shown on the
  form. The form starts aside, so that a DM who wants to place, heal or look first is not covered: a new fight's rewards wait as a line at the top ("Rewards waiting. Show"; since #2457 not while a fight is running: the DM tab still opens them, and the line is back after it), and "Decide later" (or the close button) puts it back; the line at the top and the DM tab bring it back; the burger's badge counts it. Players
  see "The fight is over. The DM is working out the rewards." and nothing else until it is published, then the card; "Continue" dismisses it (remembered per
  table and fight in `hextable.conclusionSeen`) and the Log tab has "Show the last rewards". In solo the form's one button is "Done" and no card follows;
  with `auto` solo sees the published card. The DM sees the published card too.
- **XP on the sheet** is `XP n / next`; "Ready to level up" uses the engine's `levelForXp`, so it also shows after a reload, not only on the `levelReady` event.
- **Settings.** `conclusion` and `xpShare` are in the DM tab's Fight section (the note says `auto` shows players the XP of hidden foes too) and in the
  Settings tab's list of the table's rules.
- **Log.** The `conclusion` event is one line ("Experience: 87 XP each, including 50 for Freed the prisoner. Found: Shortbow (Brenna)."), plus lines for
  `levelReady`, `conclusionSkipped` and `rewound`; `xp` and `conclusionEdited` say nothing. Grouping under the fight is T7c.
- **Left out.** Who would pass a threshold before publishing (the engine does not say), a defeat entry in the Log, the foe names without their numbers when the
  pack names are numbered by the engine ("Wolf 1" is counted as "Wolf" for display only). See DEBT T13.
- **Smoke.** `SMOKE_ONLY=defeat` (solo, both sizes) and `SMOKE_ONLY=rewards` (a DM and a phone player) are new.

### T3: the action panel shell (PR for #231)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `actionpanel.js` (the panel; its top half is pure and has no page in it), `actionpanel.css`, `index.html` (the card's new elements and one
  Settings select), small changes to `app.js` (the card's head and status moved out, `startSpell` and `sizeDock` pulled out of the bar code, `AP.render`
  called from `refresh`), `reactionsheet.js` (`reactionsHtml(S, e, { panel })`: ids prefixed `ap-` so the sheet keeps its own, no heading). `features.js` was not
  touched: nothing needed exporting. `packages/client/test/actionpanel.test.js` is run by `npm test` (it matches `packages/*/test/*.test.js`).
- **Pure parts.** `panelContext(S, e, { mine, dm })` returns the spec's table (situation, every tab, default) with a `built` flag; `visibleTabs` is the built ones plus
  All; `defaultTab` applies the preference and "Reactions if available, else the last tab used"; `rankExplore(S, e, { dm, mode, found })` returns the ordered rows;
  `howItEnds` and `statusHtml` are the status line. Nothing in them computes a rule: they call `usesFor`, `blocked`, `hideProblem`, `reactionsOf`, `canReact`, `lightAt`.
- **Tabs drawn today.** Explore (not in a fight), Reactions (another's turn), Down (one tab, from the death-save count), and **All**, which holds `#actions`
  exactly as `refresh()` builds it (same ids, same buttons, same toasts). The strip of tabs is hidden when there is only one (on your own turn in a fight: All
  alone, so the card is as it was). The tabs the spec lists and T4a/T4b will fill are in `panelContext` already; the shell draws only those with rows.
- **Explore order.** Objects in reach (doable first), then Follow or Stop following (and Lead the party, for the DM only when T3 was built and now for everyone: Decision 6, "The lead"), then healing shortcuts when under half and the
  DM's rests (the rests come up here when a party member is under half or has used slots, else at the end), Search, Light a torch, Hide, rituals, Check. Search:
  with `passiveFind` `off` it is in the top four; with a `noticed` or `triggered` event in the last two updates it is moved up to at most the fourth place; otherwise it
  sits after the rows above. The first four rows are large buttons in a two-by-two grid, the rest under More. A greyed row writes its reason under its name
  and sets `aria-disabled`; a tap on it also shows the toast, as the bar does.
- **Healing shortcuts** jump to the matching button of the All tab (Spells and Features tabs do not exist yet) and focus it. **Light a torch** sends `setLight` for the DM and is
  greyed "Only the DM hands out light." for a player (E16 not built). **Rituals** are cast as ordinary spells (E15 not built).
- **Status line.** Conditions, the form, Dying and lasting effects are buttons (`data-how`); a tap opens a small card (`#ap-how`) with how it ends, as the spec's table says, and
  **End it** for an effect whose source you control (all such effects, not only Concentration, because the old `✕` pill ended any of them). The old `✕` pill is gone.
- **Reactions.** Greyed (aria-disabled, class `off`) with the reason shown in the pane when there are no reactions, the Reaction is spent or the creature cannot react; with a
  question for this creature (`S.prompt.reactor`, or `S.pending.ask.reactor` for the DM) the tab is chosen, pulses (steady fill under reduced motion), is announced to
  screen readers, and the pane says "A question is waiting." `#rp` is untouched.
- **Heights.** Compact: the open pane is at most 112 px (two and a half rows of Explore). **More room** (a button at the end of the tab strip, or a drag of 30 px or more on the head)
  raises it to about 55 % of the screen on a phone and 40 % on a desktop; the choice is kept until it is toggled. When something is armed (any `mode` but move) the rows step aside on a phone (up to 600 px) and the card is the head, the status and the tabs; the desktop keeps them. Explore's rows run in two columns from 900 px.
- **Keyboard.** `1` to `6` choose a tab when no field has focus; arrow keys move along the tab strip.
- **Preference `hextable.panelTab`.** `auto` (default), `remember` (the last tab used in each situation, kept in `hextable.panelLast`) and, until T4a, `all` (no tab strip, no collapsing:
  today's card). It is a select in the Settings tab ("Actions, on this device"). `hextable.panelLast` is written only under `remember`.
- **Smoke.** `SMOKE_ONLY=actionpanel` is new. Because the other passes tap `#actions` buttons while exploring, `open()` in `scripts/smoke/lib.mjs` sets `hextable.panelTab` to `all` for
  them (one line, outside the T3 file list; the alternative was editing every tap). The new pass does not use `open()`.
- **Not verified.** A real finger's drag on the head, a screen reader, the three themes beyond Classic, a real asked reaction with the new tab (the smoke sets a pending record in the page;
  `SMOKE_ONLY=prompt` covers the real one with the old bar).

### T4a: the Attacks, Bonus, Move and Features tabs (PR for #235)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `actionpanel.js` (the row builders `attackRows`, `bonusRows`, `moveRows`, `moveBudget`, `spellRow`, `tabRows`, all pure; the page code draws them), `features.js` (`featureRows`, `CHIP`,
  `rechargeText`), `classes.js` (`chooserButtons`, the pure half of what `buttons()` built, and `openFeature(e, id)`), `app.js` (the bar code is gone), `actionpanel.css`, `index.html` (four pane
  containers; the Settings select loses its "always the full bar" choice). Tests: `packages/client/test/actionpanel.test.js`. Smoke: `SMOKE_ONLY=paneltabs` is new.
- **One row shape.** `{ id, kind, label, sub, why, chip, time, armed, pips? }`. `kind` is what a tap does: `send` (an action), `arm` (a mode: `attack`, `action`, `feature`), `spell`, `chooser` (opens the
  card of `classes.js`), `fly` (Higher and Lower) or `none`. `why` is always the engine's own check (`blocked`, uses left, `actionSpent`, `usesFor`, `hideProblem`, `spellWhy`). A greyed row is
  `aria-disabled`, dashed, its name and numbers fade and its reason stays at full strength under it; a tap on it shows the toast and sends nothing.
- **Attacks.** A character's `attacks` (to hit, damage and type, reach or range), or a monster's `actions` (Multiattack, recharge, uses a day, reach or range). An attack taken from Extra Attack, a
  Multiattack pool or Flurry of Blows is checked against that pool and not the action (the old bar greyed the second attack); a bonus-time attack (the Monk's Unarmed Strike) is checked against the Bonus Action.
- **Bonus.** A filter by `time === 'bonus'` over attacks, features, spells (`def.time` bonus), the standard actions that are a Bonus Action for this creature (Nimble Escape: Disengage and Hide; Cunning
  Action, `e.bonusActs`: Dash, Disengage and Hide, sent with `bonus: true`). With no Bonus Action left the tab says `No Bonus Action:` and the engine's words, and every row carries them; with nothing
  to offer it says so. This tab is always on your turn, empty or not.
- **Move.** The Speed left as a number and a bar (the walking Speed with each Dash added), Dash, Disengage, Dodge, Hide, Search, the objects in reach, Higher and Lower for a flyer. A prone creature gets
  the spec's sentence. No stand-up row (engine item, as the text above says).
- **Features.** Every feature that has a button (a self feature, an aimed one, or one that opens a chooser) or uses to count, with its cost chip, pips (`●●○ 2 / 3`, or the number alone above eight),
  and "Back on a Short Rest" or "Long Rest". The pool a feature spends (Divine Spark spends Channel Divinity) is shown on its row. A feature with uses and no button is an info row (a Reaction: "set on the
  Reactions tab"; a pool: "the pool the features above spend"; a feature the DM applies; one that works by itself). Features with no uses are on the Sheet. The older hand-typed Second Wind is a row too.
  Outside your turn the rows are browsable and greyed with the engine's "It isn't X's turn".
- **Which tabs are drawn.** Exploring: Explore, Spells (the `all` tab), Features. Your turn: Attacks (not for a creature with no attack: a wizard opens on Spells), Spells, Bonus, Move, Features. Another's
  turn: Reactions, Spells, Features. A tab with nothing in it is not drawn (Attacks, Spells, Features); Bonus and Move always are on your turn. The Items tab is T4b's.
- **"All" is not gone.** Spells are T4b's, so the tab with id `all` stays and holds the spell buttons and Metamagic as the bar built them, in the Spells position and labelled **Spells**. Everything else
  has a row elsewhere. The `hextable.panelTab = all` preference value and the `open()` line in `scripts/smoke/lib.mjs` are removed: with the bar gone the value would hide Explore and every other row.
  `panelTab(page, id)` in `lib.mjs` opens a tab by tapping it, for the passes that drive a button. The Explore healing shortcuts go to the Features row (Second Wind, Lay On Hands); the spell ones to the
  spell button.
- **Heights.** The compact pane is cut back to whole rows (a row is never cut through the middle), at most 132 px, and a dashed line under it says how many are below and raises the panel when tapped.
  The "more room" button is a small arrow at the end of the strip (it has a label for a screen reader) so five tabs fit at 390 px. Raised: 55 % of the screen on a phone; on a wide screen
  `max(184px, 40vh - 130px)`, since 40 % of the screen minus the head and the tabs left no more rows than compact.
- **From the martial-class pull request (#230).** Rows come from the record, so Patient Defense, Step of the Wind, Stunning Strike, Flurry of Blows, Wholeness of Body and Rage appear with what the engine
  already exposes. Not in the panel yet (DEBT T19): the Brutal Strike and Cunning Strike choices on an attack, Intimidating Presence's targets, Self-Restoration's `cure`, the `free` standing instructions on
  Reactions, and the new events.
- **Not verified.** A real finger; a screen reader on the new rows; the three themes beyond Classic; objects in reach and a prone creature in a browser (the unit tests cover the rows; the send is the old one).

### T4b: the Spells tab (PR for #277)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `actionpanel.js` (pure: `spellRow`, `spellRows`, `slotStrip`, `filterSpells`, `sortSpells`, `castGroup`, `noFilters`, `filtersOn`; the page code draws them), `actionpanel.css`, `style.css` (the old bar's `#actions` rules are gone),
  `app.js` (the spell-button builder in `refresh()` is gone; the panel is given `metamagic(e)`, the Metamagic button of `classes.js`), tests in `packages/client/test/actionpanel.test.js`, and the Spells steps in `SMOKE_ONLY=paneltabs`.
- **The tab id `all` is gone.** The tab is `spells`, its pane `#ap-spells`. `index.html` was not on the issue's list and still carries the temporary pane (`#ap-all` holding `#actions`): `initActionPanel` takes that element, renames it `ap-spells`
  and empties it. The markup should be tidied the next time `index.html` is touched. (The `all` value of `hextable.panelTab` and the `open()` line were already gone with T4a.)
- **Slot strip.** `Level 1 ●●○ Level 2 ●○` from `e.slots` and `e.slotsMax`, in a bar that sticks to the top of the pane, so it stays whatever the sort, the filters or the scroll; a screen reader hears "2 of 3 left". Pact slots are one entry,
  "Pact slots, level N". A creature with no slots has no strip. The strip shares its line with the Sort select and the Filters button (the compact pane is short).
- **Sort** (Level, Name, School, Casting time) is kept per device in `hextable.spellSort`. Level groups Cantrips first; Name is one list; School and Casting time group under headings. Within a group: level, then name.
- **Filters**, kept while the page is open and not between sessions: Casting time (Action, Bonus, Reaction, Longer), Cantrips, Prepared, Kind (Damage, Healing, Control, Utility), Concentration, Ritual, Can cast now. One chip of a group is enough
  (Action or Bonus; Cantrips or Prepared); every group that has a chip on must pass. They sit behind a Filters button with a count (and Clear) so the compact pane keeps room for rows. **Class is not drawn** (#175).
  A spell with `sp.kinds === []` (the engine cannot tell what it is for, E12) passes every Kind chip and says "kind not known" on its row while a Kind chip is on. Prepared is "not a cantrip" (the engine has no spellbook).
- **Greyed.** `spellWhy` (turn, action, no slot, one slot a turn), then range: a spell aimed at a creature with nobody in `targetsFor` says "Nobody within N ft." The engine's list counts allies, since it lets a harmful spell be aimed at
  one, so the reason shows only when nobody at all is in range. The same row feeds the Bonus tab, so it has the reason too. A tap on a greyed row shows the toast and sends nothing.
- **Metamagic** is a row at the top of the list (not sorted or filtered away) with the Sorcery Points; it opens the same card as before.
- **A spell armed** collapses the card on a phone (the shell's rule: any mode but move, up to 600 px) and Cancel puts it back, from this tab as from any other; checked in the smoke at both sizes.
- **Explore's healing shortcuts** for spells now jump to `spell:<id>` in the Spells tab; the filters are cleared first so the row cannot be hidden.
- **Items** was built in the next job (see "T4b: the Items tab" below).
- **Not verified.** A real finger, a screen reader, the themes beyond Classic, and "Nobody within N ft." in a browser (the valley's map is too small to put everyone out of a cantrip's range; a unit test covers it).


### T4b: the Items tab (PR for #285)

What was settled while building, where it differs from the text above, and what was left.

- **Files.** `actionpanel.js` (pure: `itemRows`, `gearRows`, `lightRow`, `potionTargets`; the page code draws them), `actionpanel.css`, `app.js` (the log's lines for `item`, `equip`, `attuning`, `attuned`; nothing else),
  tests in `packages/client/test/actionpanel.test.js`, and `SMOKE_ONLY=items` (`scripts/smoke/items.mjs`). `index.html` has no element for the tab, so `initActionPanel` makes `#ap-items` after `#ap-features` (as the Spells pane did).
- **Drawn when** the creature carries something: a magic item on its sheet, kit by name, or a light. A monster has no tab. In a fight the tab is there on every turn, since `itemUsesFor` greys a use with the engine's own reason ("It isn't Orla's turn.").
- **Three parts.** *Use*: one row for each use from `itemUsesFor(S, e)`, the ones that can be done first, then the greyed with the reason written on the row; the cost chip (Action, Bonus, Free) and charges as pips, `7 / 7 charges` and `1 a use`. Identical
  rows without charges (two Potions of Healing) are one row with `x2`; a tap uses the first. *Carried*: each magic item of the sheet with where it is (Carried, Held or Worn, Not held, Needs attunement, Attuned, Attuning at the next Short Rest) and its buttons;
  kit that is only a name (a hand-typed creature's `gear`) is one "Also carried" line. *Light*: the light carried, or Light a torch.
- **Buttons.** Wield and Put away (a weapon or Shield) or Wear and Take off (the rest) send `equip`; Attune, End attunement, and Cancel attuning (or Keep attunement, for an end that is waiting) send `attune`. An item that is only carried has neither. The reasons are the engine's words,
  worked out in the panel where the action allows no dry run: "can't change what they wear in the middle of a fight", "can't attune ... in the middle of a fight", `attuneProblem` and the three-item limit. A greyed button shows its reason under it, and a tap on it shows the toast and sends nothing.
  What the panel cannot know (an Attunement to a second copy of an item) the engine refuses and the toast says.
- **Spells from items (after E18b).** A use with `spell` is aimed as the Spells tab aims: a tap arms the row (`mode = { kind: 'spell', id, item: { key, which, base, level? } }`), the usual target or hex taps and Cast follow, and `castAct` in `app.js` sends
  `{ type: 'use', item, which, ...aim, level? }` instead of `cast`. The engine greys such a use "Pick a target for X." (or a direction, or where it goes off) until it has an aim; that reason means arm, so the row is not greyed for it (`aimOnly`: a
  reason that starts "Pick a target", "Pick a direction" or "Pick where", on a spell use that is not `self`/`none`); any other reason (not held, not attuned, no charges, not your turn) still greys it. A `self` or `none` spell (Ring of Jumping) is sent at once.
  A use with `upTo` first offers "Cast at level" (`1`, `2 (2 charges)`, `3 (3 charges)`); `level` is sent only when raised, and the number of darts or targets follows it (`targetCount` at the lowest caster level and that slot). The armed row is highlighted and does
  not arm the same spell in the Spells tab. A harmful spell outside a fight only starts the fight (engine rule): the smoke fires the wand on the user's turn.
- **Whom a potion is for.** The row for a potion has a target picker, built in the pane and not on the map: tapping it lists the drinker and each creature not dead within 5 ft (in the fight, if there is one; at 0 Hit Points counts, as in the SRD) and sends `target` only when someone else is chosen. With nobody near, one tap
  sends it. The map is not tapped for a target: the pane is already open, and the picker is large enough for a thumb. The engine still checks reach, walls and height.
- **Light.** `setLight` is the DM's: for a player the row is greyed "Only the DM hands out light." as in Explore. A carried light shows "Put out the torch" for the DM.
- **Log.** `item`: "Orla uses Potion of Healing: Drink on Ilya (6/7 charges left), used up."; `equip`: readies or puts away; `attuning` and `attuned`.
- **Not verified.** A real finger; a screen reader; the themes beyond Classic; a player's own table (the smoke is solo as the DM; the panel reads `e.sheet`, which a controller is sent); a scroll (the pack's `spell-scroll` needs a `spell` on the sheet; `itemUsesFor` is tested in the engine's own tests).
- **Left out.** Give and drop (E17, T6g). A dice tray for an item's roll (`rollsDice` in `app.js` does not know item uses, so the engine rolls at once). Choosing among several spellcasting abilities (the engine gives one).

### The martial classes in the action panel (PR for #294)

What was settled while building, and what was left. The engine side is #230 ("For the client job"); only what it already takes is sent.

- **Files.** `classes.js` (the pure helpers `strikeChoices`, `brutalOf`, `cunningOf`, `payFor`, `optionWhy`; the cards `strikePanel`, `targetsPanel`, `curePanel`; `openAttack`, `askCure`), `actionpanel.js` (`featureRows` wraps the one of `features.js`; `strikeRow`), `reactionsheet.js`,
  `actionpanel.css`, `classes.css`, `app.js` (hooks and log lines only: the attack carries `mode.extra`, the hint names it, `btn-end` asks `CLS.askCure` first, `words` for `save` and `check`, and `window.hextable.describe` for the smoke), tests in `packages/client/test/actionpanel.test.js`,
  smoke steps `martial()` in `paneltabs.mjs` (1280x800) and, from `classes.mjs`, the same at 390x844 with touch.
- **Brutal Strike and Cunning Strike (`attack.brutal`, `attack.cunning`).** A second row follows each attack that can take them ("Greataxe with Brutal Strike", "Rapier with Cunning Strike"), so a plain attack stays one tap. It is offered for a Strength attack
  (Brutal) and a Finesse or Ranged one (Cunning), the engine's own conditions. A tap opens a card: the four Brutal options as buttons (one or none), the Cunning options as checks with their cost in dice, "N of M dice spent" and the limit of effects (`max`: one, two from level 11). **Choose target** arms the
  attack with the picks (`mode = { kind: 'attack', id, label, extra: { brutal } | { cunning: [...] } }`); the hint says "Greataxe with Hamstring Blow: tap a target", and the tap on a creature sends `attack` with `...mode.extra`. The panel collapses on a phone as for any armed attack.
  A choice is greyed with the engine's words, worked out from what the view sends (the turn's flags `reckless-attack:<id>`, `brutal:<id>`, `sneak:<id>`, `hiding`, `gear`): "Brutal Strike needs Reckless Attack this turn.", "has already used Brutal Strike this turn", "has already dealt Sneak Attack this turn", "Poison needs a
  Poisoner's Kit on X's person.", "Stealth Attack is for an attack made while hidden.", and "costs N dice; one must stay to deal Sneak Attack". What only the roll or the target settles (Disadvantage on the attack roll, the target's size for Trip, a Sneak Attack that is not dealt) is left to the engine and its refusal shows as a toast; "No Sneak Attack, so no Cunning Strike" is its own `note`.
  The row is greyed with the attack's reason first, else the reason both choices share.
- **Intimidating Presence.** Any feature whose action aims at more than one creature (`target.creature.count` a number above 1: Intimidating Presence, and the Paladin's Channel Divinity whose count `derive` bakes from Charisma) opens a card of creatures instead of arming a one-creature tap. Those within the range are listed
  by distance, foes first, with checks (up to the count); the ones beyond it are a count line. **All foes in range** picks the foes; **Use** sends `feature` with `targets`. When its own use is spent and a use of the pool in `orCost` (Rage) is left, the card and the row say that it is paid from Rage, and the row is not greyed for the empty use.
- **Focus Point versions.** Patient Defense and Step of the Wind are Features and Bonus rows that already sent `feature`; the row now says "Spend 1 Focus Point: Disengage and Dodge" (or "and Dash"), and is greyed with "X has no uses of Monk's Focus left." (the pool is not the feature's own, so `features.js` did not grey it). The free versions are the Bonus tab's "Disengage (Bonus)" and "Dash (Bonus)".
- **Self-Restoration.** `endTurn` with a monk that has two or more of the conditions it ends opens a card "End Charmed / End Frightened ...", which sends `endTurn` with `cure`; **End turn, DM chooses** sends it without, which is the engine's `manual` event. With one condition it ends by itself and the button sends at once.
- **Standing instructions that are not Reactions (`kind: 'free'`).** Listed in their own group under the real Reactions (the panel's tab and the Sheet's list): "Chosen in advance, not Reactions", a line that each does nothing until set to Always and then spends a use, and per row when it waits ("when you roll Initiative", "when you fail a saving throw"). `reactionState` counts
  only real Reactions for "has no reactions" and "ready", so a fighter with nothing but Indomitable still shows the line "has no reactions" and has the group below it; the tab is not drawn as off while it has free rows. A Features row for such a feature (Indomitable, Uncanny Metabolism, Persistent Rage) says "Not a Reaction" and what it is set to now.
- **Log.** `save` events with `reroll` ("Indomitable: rolled again, the first roll was 3 and +13 is added."; `reroll: true`, as from Countercharm, says "Rolled again.") and `check` events with `floor` ("Reliable Talent: the d20 showed 4 and counts as 10."). They are fields of the `save` and `check` events, not events of their own. The other new lines were `note` and `std` events, which `describe` already had.
- **Not verified.** A real finger (the smoke taps with `touchscreen` on an emulated phone); a screen reader; the themes beyond Classic; a player's own table (the smoke is solo as the DM, so the view's flags and `gear` as a controller is sent them are read from the full state); Retaliation's `ask` prompt with `trigger: 'damaged'` (the prompt text exists in `reactionprompt.js`; not driven here); a Features row for Disciplined Survivor (it has no uses of its own, so it is on the Reactions list only), and Persistent Rage's and Uncanny Metabolism's rows are checked by the unit test for Indomitable's only.
- **Left out, and why.** The Reactions tab is drawn only on another's turn (T3), so a standing instruction can be set on the Sheet when exploring or on your turn but not on a tab then; the spec's tab strip has no room for a seventh tab at 390 px. Retaliation's choice of attack, Forceful Blow's move and Withdraw's move are the engine's and the DM's (DEBT C15).
  The `aria-pressed` of the Font of Magic and Cunning/Brutal toggles: `h()` sets an attribute for `true` as an empty string, so the Font of Magic card's pressed state is not styled (found, not changed: it is the engine job's `exchangePanel`; the new cards pass `String(...)`).
  The Wizard, Ranger and Warlock choices of #234 (`empower`, `overchannel`, `repel`, `prey`, `slot`, `via`) are a separate job.

### E18: using items, engine (PR for #276)

- **The action is `use` with `item`, not a new `item` action.** `{ type: 'use', actor, item: key on the sheet, which?, target? }`
  (`which`: the item's `activate` use, 0 for the first). A new action type needs a label in `history.js`, which was not
  among the files of this job; `use` already reads "used something", which also tells players nothing of what. `use`
  with `object` is unchanged; both at once is refused.
- **What it checks.** A built character (a hand-typed one holds pack items by name only); the item worn or held where its
  magic works and attuned if it needs it (`itemActive`); up and able; in a fight its own turn and the use's time (an
  `action` use is a Magic action, refused on Action Surge's extra action after another, as casting is; `free` takes
  nothing); `cost` charges of what is left (a sheet entry's `charges`, full when not set). A refused use changes nothing.
- **What it does.** `effects` run on the effect runner as a feature's steps do, on the user, or for a potion on
  `target`, a creature within 5 ft (SRD "Potions": drinking it or administering it is a Bonus Action; a creature at 0
  Hit Points can be given one). `consumed` takes the entry off the sheet (and `attuning` that named it); an item that
  gives its holder something would be taken off by remaking the character, checked first (none consumed does today).
- **Spells from items go to the DM.** SRD "Spells Cast from Items": no slot, no components, the lowest level, the user's
  spellcasting ability unless the item gives a DC (+0 with the Proficiency Bonus for a user with none). `cast` would
  open a Counterspell window and give a hider away for a Verbal component, which a spell with no components does not,
  and casting.js was not in this job, so the engine spends the time and charges and sends a `manual` naming the spell,
  its level, DC and attack bonus. **Next:** a way into `cast` for an item (no slot, no components, a given DC and attack,
  the use's time), after which these uses run as spells.
- **Spell Scrolls.** Read at the spell's casting time; refused if no class of the reader has the spell on its list
  ("unintelligible"); a spell above the highest slot level the reader has takes an ability check with that class's
  spellcasting ability (the best, if several) against DC 10 + its level; on a failure the scroll is gone and the spell
  with it (`std` "the spell fades"). DC and attack from the spell's level (`scrollStats`, the SRD table).
- **Events.** `item { id, key, item, pack, use, target?, charges?, max?, consumed? }`; a consumed item also a
  `gear { why: 'used', taken: true }`; then the steps' events or the `manual`. Spending the last charge tells the DM
  (`manual`, partial) that the description may say what that does. Players: their own `item` whole; another creature's
  they know of without `key`, `pack`, `charges`, `max` (view.js).
- **Tiers.** The linter counts a use whose steps are not all `manual` as something the engine applies, so the Potions
  of Healing are `auto` and the Potion of Heroism `assist` (its Temporary Hit Points; Bless is the DM's). Every other
  item keeps its tier.
- **Left out.** Charges back at dawn (rests.js was not in this job; the DM sets `charges` on the sheet), "once a dawn"
  uses, extra charges for a higher spell level (Wand of Magic Missiles, Staff of Healing), Use Magic Device's 1d6 and
  any-scroll reading, the d20 on the last charge, an interrupted reading keeping the scroll.

### E18b: spells from items, and charges at dawn, engine (PR for #284)

- **A spell from an item goes through `cast`.** `use` with `item` on a use with `spell` (or a Spell Scroll) calls
  `castFromItem` (casting.js), the cast path with an item record: the action's aim goes to it as on `cast`
  (`target`, `targets`, `hex`, `choice`, `spare`), and `level` raises the spell where extra charges may. Refused with an
  item: `via`, `slot`, `metamagic`, `empower`, `overchannel`, `repel` (those are a class's own casting). Everything is
  checked before anything is spent; a harmful spell outside a fight starts it, as `cast` does, and spends nothing.
  features.js imports casting.js for this (handler modules did not import each other before; there is no cycle).
- **What it is, by the SRD ("Spells Cast from Items").** No spell slot, so not the one slot spell of a turn; the
  lowest caster level (a cantrip's damage as at level 1); the spell's own casting time, range and duration, whatever
  the use's `time` says (Lesser Restoration from the Staff of Healing is a Bonus Action; Scrying from the Crystal Ball
  takes 10 minutes, so not in a fight); Concentration if the spell needs it; a Magic action is still refused on Action
  Surge's extra action after another. Save DC and attack: the item's `dc` if it gives one (Helm of Telepathy 13), else
  the user's own (`spellStats`, with modifiers), else 8 + Proficiency Bonus and the Proficiency Bonus; a heal's
  "spellcasting ability modifier" is the user's, +0 for a user with none. A user with several spellcasting abilities
  gets the one `castAbilOf` gives (the SRD lets them choose; not offered).
- **Components, Counterspell, hiding.** A wand, staff, ring or helm casts with no components unless its text says
  otherwise (none in the pack does), so nobody can see it being cast: no Counterspell window and a hiding user stays
  hidden. A Spell Scroll loses only Material components: its Verbal and Somatic ones open the Counterspell window,
  and a Verbal one gives a hiding reader away. A countered reading is interrupted, so the scroll is kept (SRD "If the
  casting is interrupted, the scroll isn't lost"); the action is spent.
- **More charges, higher level (`upTo`).** A use with `upTo` costs one charge more a level past its own: Wand of
  Magic Missiles 1 to 3 (cost 1, `level: 1`, `upTo: 3`), Staff of Healing's Cure Wounds 1 to 4. `level` outside that
  is refused, and on a use without `upTo` (Mass Cure Wounds, a scroll). The `item` event carries `level` when raised
  and the `cast` event `slot` (the level it was cast at, as for a slot) and `item` (the item's name).
- **`self`.** Ring of Jumping: Jump on its wearer only.
- **A Spell Scroll's order.** Checked (list, casting time, aim), then the time spent and the `item` event (without
  `consumed`), then the ability check if the spell is above the reader's level (a failure: "the spell fades", the
  scroll is gone, nothing cast), then the Counterspell window, then the scroll goes (`gear` with `why: 'used'`,
  `taken`) and the spell is cast.
- **Dawn (rests.js).** The clock counts minutes from midnight of day 1; dawn is 06:00 (`DAWN`, `dawnsBetween`).
  When `rest`, `shortRest` or `advanceTime` carries the clock past dawns, each built character's item entry with
  `charges` set below its most and a `charges.regain` rolls that many times (once a dawn), up to the most:
  `recharged { id, key, item, pack, gained, charges, max, dice, rolls }`, sent to players for a party creature only. An
  item with no `regain` (the Chime of Opening) gets nothing back. Items whose text says a use comes back once a dawn
  (Helm of Telepathy, Dagger of Venom, Iron Bands) are not tracked: the DM gets one `manual` (partial, DM only)
  naming them at each dawn. The text is read only to word that reminder; nothing is applied from it.
- **Tiers.** The linter now counts a spell use as something the engine applies. Wand of Magic Missiles, Staff of
  Healing, Spell Scroll and Helm of Telepathy are `assist` (the last-charge d20, "once a dawn", and the Helm's
  Detect Thoughts are the DM's); Ring of Jumping, Ring of Shooting Stars, Chime of Opening and Crystal Ball stay
  `manual`, as their spells are (the cast path hands a manual spell's text to the DM, as for any caster).
- **Left out.** The clock moving by rounds in a fight is not watched for dawn; "once a dawn" uses (a sheet entry has no
  field for them: derive.js); Use Magic Device; the d20 on the last charge; Metamagic and the Evoker's additions on a
  spell from an item (refused: they are for the class's own spells, a reading the SRD leaves open); choosing among
  several spellcasting abilities.

### T7c: the log by combat (PR for #286)

What was settled while building, where it differs from Decision 5, and what was left.

- **Files.** `logview.js` (new: the model, `kindOf`, `view`, `html`, and `initLogView` for the page), `app.js` (`beat`, `renderLog`, `describe`, and the `history` handler), `style.css` (`.lg-*`), `smoke/log.mjs`
  (`SMOKE_ONLY=log`), `test/logview.test.js`. `index.html` is not touched: the chip row is made by `logview.js` and put in front of `#log-list`.
- **Model.** The log is a list of blocks, not a flat list: a fight block (by the engine's `fight` id) or an Exploring block (ends at the next fight or after 60 minutes of world time, read from `ev.t`, or the
  state's clock for a live event). Each entry is `{ type, kind, text, cls, dice, round, spoils, t }`. `describe` now returns `[text, class, kind]`; `kind` is `combat`, `explore`, `loot`, `talk` or `dm`, decided by event
  type (`kindOf`). Inside a fight everything that is not loot, talk or DM-only counts as `combat` for the filters; outside a fight a stray blow counts as `explore`.
- **Fights.** Opened by `encounterStart`, closed by `encounterEnd`. What follows belongs to the fight until its `conclusion` or `conclusionSkipped`: `gear` with `why: 'loot'`, `levelReady`, `conclusionReady` and the
  conclusion itself, under "Spoils". The matching `chronicle` (tag `fight`) is dropped inside the group. `undone` of "The fight began" and `rewound` to the fight close it as "Taken back". A fight is open while
  it goes on and collapsed once over; the last Exploring block is open; what a person opens or closes stays so across redraws.
- **Summary.** Place, rounds, outcome, then "Party beat Foes", XP each (or per name when they differ) and the number of items, each only if the view sent it. A fight with no conclusion shows the first three.
- **Filters.** Chips as in the decision, several at once, empty meaning everything; kept as `hextable.logFilter` (a list of kinds). A player has no DM only chip and a stored one is ignored. A fight keeps its summary
  under any filter; an Exploring block with nothing that matches is left out.
- **After a reload.** Online: the `recent` 50 are read first (a fight that began before them is marked as not loaded), then `{ types: ['encounterStart','encounterEnd','conclusion'], limit: 200 }` makes one collapsed block
  per older fight, and opening one asks `{ t:"history", fight }` (once; "Loading" shows meanwhile; `cut` is said). Solo: the whole local timeline is read (`recall`), so a reload rebuilds the groups and nothing is asked for.
  Older fights come in front of everything, in the order of their ids; Exploring between old fights is not rebuilt (only fights are asked for).
- **Gear lines.** `describe` says `pass`, `drop` and `pickup` (`why`, `with`) as the spec's table has them; the engine does not send those yet (T6g), so today only the DM's gift and loot appear.
- **Left out.** Numbering of fights counts the fights this device holds (it is stable once the summaries have come); a log that holds more than 2500 entries drops its oldest blocks; the whole list is drawn again on
  every entry while the Log tab is open (fine at this size, a windowed list if it is not); no defeat entry (see DEBT T13 (5)).

### E17: items between creatures, engine (PR for #290)

- **Actions** (engine/characters.js). `pass { actor, item, to }`, `drop { actor, item }`, `pickUp { actor, object, item? }`,
  by the actor's controller or the DM. `item` is what `give` takes: a magic item's key on a built character's sheet
  (`"i1"`), else a name in `gear` (any case). `pickUp`'s `item` is the id of one thing on the pile (`contents[].id`);
  without it everything on the pile, which in a fight is refused for more than one thing.
- **Who and where.** `pass`: the taker is on the actor's side (`!hostile`: a party member for a player's character),
  not dead, up and not Incapacitated, within 5 ft by `apart` (the map's grid, both grids, height by the `vertical`
  rule), with no wall between (`walled`). `to` naming a creature the party does not know of gets "No such creature.",
  as an id that is nothing (dispatch does not walk `to`, so the handler does; the hidden-ids test walks it). `drop`:
  onto the pile in the creature's cell on the surface under it (in the air: the surface below), or a new pile there.
  `pickUp`: a pile within reach as for using an object (`nearObject`, moved from features.js to world.js so that
  characters.js need not import a handler module).
- **In a fight** (SRD "Interacting with Things"): on the creature's own turn; the first object interaction of the
  turn is free (`flags.interact`, shared with `use` on objects), any more takes the Utilize action, then nothing.
  Fast Hands (a Bonus Action Utilize) is not offered. Outside a fight they cost nothing.
- **What is refused as in use.** A magic item `equipped` (worn or held): "take it off first", and taking off is
  `equip`, outside a fight (so a held magic weapon is not dropped in a fight; DEBT C14 "equipping in a fight").
- **Attunement.** By the SRD an Attunement lasts until the item has been 100 ft away for 24 hours or another
  attunes; the engine keeps Attunement on the sheet's entry, so it ends when the item leaves the sheet. The giver's
  `gear` event says so (`unattuned: true`); an `attuning` (the next Short Rest's) that named it is cleared with an
  `attuning { cleared: true }` event. The taker holds it unattuned.
- **What moves.** A magic item to a built character lands on its sheet (carried, a new key, its `charges`, `base`,
  `type`, `spell` kept); to a creature with no sheet, its name in `gear` (`nameOnly`, as `give`). Names go to `gear`
  (at most 60, `GEAR_MAX`). A sheet that can't take it (60 items) refuses the whole action and both creatures stay
  as they were. A name that is the creature's lit light (a `setLight` torch or lamp, and the only gear of that name)
  carries the light: passed, the light goes to the taker (refused if it has one); dropped, the light goes out on the
  creature and the DM gets a `manual` (partial) that it burns on where it fell.
- **Events.** `gear { id, item, pack?, key?, why: 'pass' | 'drop' | 'pickup', with? | object?, taken?, unattuned?,
  nameOnly? }`, one per side for `pass` (giver first, `taken`, then the taker with its new `key`), one for `drop`
  (`taken`, `object`), one per thing for `pickUp` (`object`). Then `object { object, name, state, stateName, actor,
  verb: 'drop' | 'pickup', placed? | gone? }` for the pile. Players: `gear` for their own (party) creatures, `with`
  if they know the other, `object` only if they are sent the pile, `unattuned` (view.js); `object` as any object
  event, if they see the pile (a pile emptied is gone, so its last event does not reach them).
- **Piles** (`maps-and-objects.md`, build notes, "Piles"): seen where in view, with `contents` only while in view.
- **History labels.** "X handed something to Y", "X dropped something", "X picked something up": never the item,
  since a label goes to players who may not be sent the gear event. `pass` counts `to` among the creatures a player
  must know of for the step to be shown.
- **Helpers for the client** (engine.js): `passTargets(s, e)` → `[{ id, name, why, time }]` (creatures on its side
  within 5 ft), `pickUpsFor(s, e)` → `[{ object, name, items: [{ id, name, pack? }], why, time }]`, `interactionOf(s, e)`
  → `{ why, time: null | 'free' | 'action' }`; `pileContents`, `contentName`, `isPile`.
- **Review of #291.** (1) What a creature the party does not know of drops goes onto a pile of its own in the
  cell, marked `by`, beside the pile the party sees and never merged with it while marked (second round: a party
  drop where a hidden pile lies must be, for players, a drop onto a bare cell: ids, `placed`, the room for 40, the
  `gone` when they empty theirs, the record). A marked pile is not sent and not nameable by a player (`pileOpen`;
  `objectOf` answers "No such object."). When the party knows of the dropper, or it is gone, `seePiles` (from
  `watch`) merges it into the cell's open pile (new `c` ids) or makes it that pile (its id becomes the cell's).
  Pile ids come from the cell (`pile-ground-3_-1`; a marked one `...-h1`), so they count nothing players can't see.
  Third round: the merge moves everything, past 40 if need be (40 only limits a drop onto a pile), so no thing is
  lost on `reveal` or `remove`; a concealed dropper that dies keeps its record marked until revealed or removed.
  `pickUpsFor(s, e, { dm: true })` lists every pile in reach for the DM's screen, the marked ones with `unseen: true`.
  Under los and light a hiding creature's drop seen by the party's own eyes stays marked too: the mark goes with
  the dropper, not the cell (it never leaks; the cost is a pile shown a little late). (2) `pickUp` is refused
  through a wall, as `pass` is. (3) `drop` and `pickUp` events carry `seen` (not sent) when the party saw the
  pile, so the gear event's `object` and the pile's `object` event (`gone` too) still reach them after the pile
  has left the map.
- **State.** No new state version: piles are map objects, `contents` a field on them; older tables have none.
- **Left out.** `map.js` does not lint `contents`; a pile remembered under los/light leaves the view when emptied
  unseen (players learn it was taken); Fast Hands; dropping a held weapon in a fight; Attunement kept at a distance;
  the light of a dropped torch; a creature carrying a pile's contents by weight (encumbrance).

#### For the client job (Items tab: Give..., Drop, Pick up)

- **Give...** on a gear row or a magic item row: list `passTargets(S, e)`; a row with `why` is greyed with that text;
  `time` says "free" or "uses your action". Send `{ type: 'pass', actor: e.id, item, to }`, `item` the sheet key for a
  magic item, else the gear string. An item with `equipped` has no Give or Drop: show "Take it off first".
- **Drop** on the same rows: `{ type: 'drop', actor, item }`; reason from `interactionOf(S, e).why`.
- **Pick up**: the Move tab's objects in reach (or the Items tab) from `pickUpsFor(S, e)` (walls already counted; the DM's screen passes `{ dm: true }` to see piles dropped unseen, `unseen: true`): one row per thing,
  `{ type: 'pickUp', actor, object, item: thing.id }`, and outside a fight "Take all" without `item`.
- **The map** draws a pile (`def: 'pile'`, id `pile-<level>-<q>_<r>`) as a small heap in its cell (the DM's view may
  hold a second, marked `by`, in the same cell: draw them as one heap and list both); an `object` event with
  `gone` removes it; its card lists `contents` names
  (`contentName`, or `name` / the item's name) when sent, "you can't see what is there now" when not.
- **Log** (`logview.js` already reads `why`/`with`): "Brenna gave Tavin Rope", "Brenna dropped Rope",
  "Tavin picked up the Wand of Magic Missiles"; `unattuned` adds "(no longer attuned)".

### The caster classes at levels 7 to 15 (#302, DEBT C16, C10, C13)

The client side of what #232/#234 made the engine take. Built in `classes.js` (chooser panels), `buildsheet.js` and the DM's Short Rest; no engine change. Each feature is a row of the Features tab (`chooserButtons`) that opens a card; the card arms the cast or attack and the choice rides along (`setPending` / `armAttack` / `arm`), as Metamagic does.

- **Evoker** (`kindOf` 'evoker', one card for Empowered Evocation and Overchannel): the spell (only those a feature applies to), the slot level (the first slot choice anywhere; sent as `slot` only above the spell's level, or with Overchannel), Empowered Evocation as "let the engine decide" (nothing sent), "do not add" (`empower: false`) or the damage roll or ray from 0 (`empower: n`; a spell of several rolls or rays starts on roll 1), and Overchannel (`overchannel: true`, off for a cantrip or a slot over the feature's maximum). The cost is read from `uses.overchannel`: free first, then `n + 1` dice a slot level.
- **Repelling Blast** ('repel'): 5 ft steps up to the feature's feet, or none; arms the cantrip with `repel`.
- **Free casts** ('free', existing card, fixed): `atWill` says "as often as you like" and has no count; `self` sends the cast at once aimed at the caster; `dark` and `sureSave` are in the note. Mystic Arcanum, Contact Patron, Favored Enemy and Gift of the Depths use the same card (`via`).
- **Superior Hunter's Prey** ('prey', a Features row, since the Attacks tab's strike row is Brutal or Cunning only): greyed with the engine's words until it is the ranger's turn in a fight, with a creature marked (`markedBy`: the view's lasting effect of Hunter's Mark with a part against it) and the once a turn flag clear. Choose the weapon attack and the second creature (within 30 ft of a marked one: `preyCandidates`), then tap the marked creature; sent as `attack { prey }`.
- **Hurl Through Hell** ('hurl'): with a use left it arms the feature; with it spent the card offers the Pact Magic slot levels (`slot`). Then tap the creature.
- **Short Rest** (`recoverOf`, `recoverLevels`): a fieldset for each member with Arcane Recovery or Natural Recovery and a use left: steppers per spent slot level (up to the feature's `max`, a combined level of half the level rounded up); `decorate` adds `recover` to the `shortRest` action. features.js draws the box; app.js calls `CLS.restRows` after it (one line).
- **Build screen**: the invocation list counts "n of m chosen" (`pickLimit`, checked in a browser at level 5 and 15), greys an option whose `requires` is unmet and says why (`optionWhy`); a **Feats** section from `featChoices` (a select for each place; ability points as `featPoints`; Skilled's skills; Magic Initiate's list, ability and spells). `sheet.feats` is kept through edit and level-up, and so are `items` and `attuning` (they were dropped before).
- **A refusal** from the engine reopens the card it came from with the choice kept (`pend.reopen`); a refusal of some other action no longer does (the DM's spawn used to reopen the last card).
- **Left out.** Feat tools (Skilled's tools are not offered), Species feat checks, the Prey spread from a spell's damage (the DM's). No `dtype` on the Superior Hunter's Defense prompt (reactionprompt.js is not in this lane). Hurl Through Hell's slot path and Superior Hunter's Prey's spread are unit-tested against the engine, not driven to success in the browser (a hit cannot be forced).

### Items between creatures in the Items tab (PR for #301)

What was settled while building, and what was left. The engine side is E17 (#290, "For the client job").

- **Files.** `actionpanel.js` (pure: `handRows`, and `itemRows` now carries `names`, `targets`, `time`, `ground`; the page code draws them), `actionpanel.css`, `app.js` (`describe` only), `logview.js` (`kindOf`), tests in `packages/client/test/`, `SMOKE_ONLY=items` (new steps; screenshots in `/tmp/items-give/`).
- **Give... and Drop** are buttons on every gear row (a magic item, by its sheet key) and on each name carried (a hand-typed creature's `gear`, or kit; one row for each name, `x2` for two of it, sent as the string). Give... opens a chooser under the row (`#ap-items [data-give-to]`) that lists exactly `passTargets(S, e)`; a creature with a `why` is a greyed button with the engine's reason on it, and a tap on it toasts the reason and sends nothing.
  A tap on a name sends `pass { actor, item, to }` only if that id is still in the engine's list at that moment. Nobody within 5 ft: Give... is greyed "Nobody is within 5 feet." (the client's own words, as the engine has no creature to name). `interactionOf`'s `why` greys both buttons ("It isn't Orla's turn."), and in a fight a line says "Free: the first thing you handle this turn." or "Uses your action.".
- **Held or worn.** A magic item with `equipped` has no Give or Drop; the row says "Take it off first." (its Put away or Take off button is the way, as before).
- **Hidden information.** The list is the engine's own on the state the client holds, which for a player is the view: a creature the party does not know of is not in it. As a second guard a creature marked `hidden` is dropped from the list for anyone who is not the DM. `pickUpsFor` gets `{ dm: true }` only on the DM's screen; there a pile dropped unseen is marked "Not seen by the players" and is a pile of its own.
- **Pick up.** "On the ground here" in the Items tab, one card for each pile in reach: a line for each thing with Pick up (`pickUp { actor, object, item }`), and Take all (no `item`) only outside a fight and only for a pile of two or more. The tab is drawn for a creature that carries nothing when a pile is in reach (`any`).
- **The map.** Nothing was needed: `render.js` (since deleted, #355) and `three-build.js` already drew any object in a hex that has no edge as a small floor marker, so a pile appeared in both renderers. It is not a heap of its own, and a second (marked) pile in a cell is the same marker. Reported, not patched.
- **Log.** `gear`: "Orla gave Pip Rope.", "Pip received Rope from Orla.", "Orla dropped Rope.", "Orla picked up Rope.", with " (no longer attuned)" when `unattuned`. `object` with a `verb` (a pile): "Orla leaves a pile on the ground.", "adds to the pile", "takes something from the pile", "The pile on the ground is gone." (never what is on it); in the log these are Loot and trades, as `gear` is.
- **Not verified.** A real finger; a screen reader; a player's own table (the smoke is solo as the DM: the player's view filter is covered by a unit test on `view()` only); the DM's marked second pile in a browser; Take all in a browser (unit test only); the themes beyond Classic; a creature that is not the party's holding the chooser.
- **Left out.** Fast Hands; dropping a held weapon in a fight; a heap drawn in the renderers; picking up from the map by tapping the pile (the Items tab is the way in).

### E20: stepping away, engine (PR for #300)

From the owner's first comment on #246 (13 November): the DM can push someone down the turn order to cover a
disconnect, a break or a phone call; a player has a "need a break" button that tells the table and offers the DM the
same choices; a stand-in may play the character until the player is back. The SRD has no rule for any of it (no
"delay your turn"; a creature takes one turn a round, in initiative order, SRD "Combat"): it is a named table rule.

- **State.** `e.away = { how, by: 'dm' | 'player' }` on the creature, or `{ asked: true, by: 'player' }` for a request
  not yet granted. Only in a fight ("can be set aside only in a fight"); the end of the fight brings everyone back
  (a `back` event with `why: 'fightOver'`), a request too, so the next fight starts with nobody aside (review of #306).
  `by` is `player` for a player's break, also once the DM grants it or changes `how`; `dm` only when the DM set the
  creature aside. A player may `stepBack` only a `player` one; the DM, any. In the encounter,
  `moved = { [id]: { n, keep, round, after?, turn? } }` (who was moved where; `turn` is the budget and flags of a turn
  set aside part-way through) and `held = { [id]: round }`. All absent when unused, so no state version bump and no
  migration for these: an old table plays as before, and its settings read as the first value of each rule (the
  version moved to 22 for turn stamps, below).
- **Actions.** `stepAway { actor, how? }`: the creature's controller or the DM. `how` is the DM's only (one of
  `AWAY`); without it the table rule `away` applies. Sent again by the DM with another `how` it changes it.
  `stepBack { actor }`: the DM, or the controller when the break is theirs (`by: 'player'`; "The DM set Pip aside;
  only the DM can bring them back."); also takes back a request. Both in `engine/dm.js`; the turn-order
  helpers (`awayHow`, `presentAfter`, `moveToEnd`, `heldBack`, `settleOrder`, `newRound`, `awayTurn`, `finishTurn`) in
  `engine/resolve.js`. `endTurn` (attacks.js) now ends its turn through `finishTurn`, the same code as before.
- **`away`, what is done with its turns** (`SETTING_TEXT.away` has the DM's words):
  `dodge` (default, the brief's: never moves into harm) the turn starts as usual, the Dodge action is taken if the
  action is there, nothing else, the turn ends; `end` its turn moves to the end of the round when it comes, is played
  there by its player if back, else Dodge, and the place comes back next round; `endKeep` the same, the place at the
  end kept; `hold` its turns pass untaken, and back within the round it takes that round's turn right after the turn
  going on; a turn passed in an earlier round is gone (one turn a round); `standIn` the turn starts as usual and waits,
  for the DM's screen to play with `aiStep` (ai.js) as it plays monsters.
- **Set aside on its own turn.** `standIn`: the turn goes on. `end`/`endKeep`: the rest of the turn (its budget and
  flags) waits at the end of the round and goes on there, without a second start of turn. `dodge`: Dodge if the action
  is left, then the turn ends. `hold`: the turn ends (a turn already started is not held; `end` is the way to postpone it).
- **Who may.** The rule `breaks`: `on` (default; the player's press takes effect at once, the owner's "so the rest
  can keep playing"), `ask` (the press is a request the table sees; the DM grants it by sending `stepAway`), `off`
  (the DM only). Not built: "auto after N seconds". The engine has no wall clock (it would break replay), and it never
  acts on a connection's state. A timer, if wanted, belongs to the server, sending the DM's `stepAway` (see below).
- **Turn names (review of #306).** `turnKey` (durations.js), which names the turn a lasting effect's part was made in
  ("until the end of its next turn") and a zone's once-a-turn marker, was the fight, the round and the place in the
  order. A place can now move while a turn goes on (a turn resumed at the end of the round, a held turn put in before
  the one going on; a creature joining the fight already re-sorted the order mid-turn), so it is now the fight, the
  round and whose turn it is: a creature has one turn a round (stepping away moves a turn at most once a round, and a
  held turn is one never begun). A part made in a saved game during the turn going on, under the old name, may end one
  turn early once after the update, so (second review round) the state version is 22: `migrate.js` names the old
  stamps of the fight going on (`born`, `zone.last`) by the creature at that place in the order (`restamp`,
  durations.js). An old stamp that comes back unmigrated (an undo step or a pin from before) is still read as the
  turn at that place (`thisTurn`; no creature's id is only digits), and `settleOrder` names it by creature before
  a place moves. The server already drops a saved undo history when a table's version changes on loading, and solo
  drops pins of another version. ~~Left: a creature joining the fight re-sorts the order (world.js) without renaming an
  unmigrated old stamp first.~~ (PR for #303: `joinEncounter` renames them first, as `settleOrder` does.) Nothing else keeps a place in the order: the budget and flags of a turn set aside
  go with it, a waiting reaction stops any stepping away, and the engine has no readied actions.
- **`hold` skips the turn entirely.** A held turn that is passed over is no turn: nothing at the start or the end of
  its turn happens (a save to end a condition at the end of its turn, a zone's damage at the start, effects that end
  then, its Reaction coming back). By the SRD every creature takes a turn each round, doing nothing if it likes, so this
  is a table convenience the SRD does not give: the SRD's own course for a player who is away is closest to `dodge`
  (the turn is taken, start and end included). That is why `dodge` is the default; `hold` is there because the owner
  listed it.
- **Safety.** A creature moved to the end only goes there if someone present is after it, once a round. After a whole
  lap of turns played for creatures set aside (everyone away), the next turn starts as an ordinary one and waits for the
  DM: no endless loop, no stalemate. Death saves are rolled as always. A creature joining the fight sorts the order by
  initiative (`joinEncounter`, world.js, not touched); `settleOrder` puts the moved ones back when the turn next passes.
- **Turn stamps are not sent (second review round).** A stamp now holds a creature's id, so `viewEffects` drops
  `born` from every part sent. While at it: inside a party creature's record and the parts sent, a mention of a
  creature the party does not know of becomes `'someone'` as a value and is dropped as a key (`scrub` in view.js;
  a condition's `source`, a part's `against` or `except`). Players learn that something did it, not who.
- **Hidden information.** Players are told of a party creature's stepping away: its `away` field (in its open
  record), and events `away`, `back`, `awayTurn` (`how`: `dodge`, `hold`, `standIn`, `resumed`) and `turnMoved`
  (`to: 'end' | 'next'`). Of a creature not of the party nothing: `seenRecord` and `viewEncounter` are allow lists,
  so `away`, `moved` and `held` are not sent, and those four events are dropped unless the creature is open; players
  see its place in the order and what it does (a Dodge is a Dodge), as for any creature. A hidden creature's events are
  dropped as every hidden creature's are. Undo's words: "Pip stepped away / came back / asked to step away"; for a
  creature not of the party the DM reads "Goblin 2 was set aside" and players at most "The turn order was changed"
  (null when they saw nothing). Error texts come after `control`, so a player learns nothing of a creature not theirs
  beyond the usual "isn't yours to control"; a hidden id is "No such creature." (dispatch).
- **Left for the owner.** (1) Which `away` is the default: `dodge` until he says. (2) The order a seen foe is moved to
  is visible (it is the order); the ghost slot of a hidden creature moved to the end shows at the end of the round, under
  `unseenTurns: 'say'`, so a watchful player may notice that something unseen was put back. (3) While a reaction waits
  (`pending`) nobody can step away (`WHILE_WAITING` in reactions.js, not touched); the DM answers for the player as now.

#### For the client job (tracker, break button, rule controls)

**Built (#2272)**, with these differences from the list below. The DM's "Set aside" and "Back" stay outside the phone's Edit fold, so it is two taps; "Set aside" opens the ways, the table's first. A player's
"I need a break" / "I'm back" is a line over the Turns list, not on the card. The DM is also asked by a card on the map, about a link lost for `LINK.asideMs` (15 s) in a fight or a request under
`breaks: 'ask'`; "Not now" holds until the link is back or the request is gone. Nothing is sent without a tap. **#2276:** when the player of a hero the DM set aside was gone that long (or gone as the DM
set them aside) and their link has held for 3 s, the card reads "Pip is back: bring Jed in?" with "Back"; and the player reads over the die that the hero is set aside and who can bring them back, with
"I'm back" for a break of their own. Not remembered across a reload of the DM's page. The two rule selects are in Table rules
(#2275), under the hands rules; a way is named as the row's button names it (`WAY_WORDS`), and a change is told to every screen as other table rules are.

- **The tracker row (DM).** On every row in a fight: "Set aside" (`{ type: 'stepAway', actor }`), with a small choice
  of how (`SETTINGS.away`, words from `SETTING_TEXT.away`; sends `how`); on a row with `e.away`: a tag "Away (Dodge)"
  etc. and "Back" (`{ type: 'stepBack', actor }`). A request (`e.away.asked`): "Pip asks to step away" with Grant
  (`stepAway`) and Decline (`stepBack`). Keep it on the existing Edit fold on a phone.
- **The hint.** When the DM's screen calls a party member's link `lost` (the `{t:"link"}` report, #257), the row
  shows "Pip's connection is lost: set them aside?" with the same Set aside button. It only offers; it never sends.
- **The player's button.** "Need a break" on the card or the drawer for a character they control, in a fight, when
  `S.settings.breaks !== 'off'`: `{ type: 'stepAway', actor }`; while `e.away` with `by: 'player'`: "I'm back"
  (`stepBack`; with `by: 'dm'` show "Set aside by the DM" and no button); while
  `e.away.asked`: "Asked the DM..." with a Cancel (`stepBack`). Never shown in solo unless the DM wants it (solo is the DM).
- **The stand-in.** In `idled()` (app.js) the DM's screen runs `aiStep` for the current creature when it is an NPC; run it
  too when `awayHow(S, cur) === 'standIn'` (exported from `engine.js`), with the same `dm-auto` box.
- **The rules.** Two selects in the DM tab's table rules: `away` and `breaks`, each with its `SETTING_TEXT`.
- **Log.** `away`: "Pip stepped away" (`by: 'dm'`: "The DM set Pip aside"; `asked`: "Pip asks to step away"); `back`:
  "Pip is back"; `awayTurn`: "Pip is away: takes the Dodge action" / "...: turn held" / "...: a stand-in plays" /
  "Pip takes the rest of their turn"; `turnMoved`: "Pip's turn moves to the end of the round" / "Pip takes the held turn next".
- **The server (not touched here).** Nothing is needed for the actions: they are ordinary actions through `apply()`.
  If the owner wants "auto after N seconds", `tables.js` would keep a timer per player from the link reports and send
  `{ type: 'stepAway', actor }` as the DM when it runs out, recorded as any DM action; the engine stays clock-free.

### E21: formations, engine (PR for #303)

The owner (14 November): "Typically when gaming they like to go two abreast, maybe four across when exploring. Can we
set it so they remain in whatever config they're in when someone first starts leading, or at least let them move around
in the app." Not an SRD rule (the SRD has a marching order only as table practice): a table convenience on top of
following, which stays as it was.

- **State.** `formation` on the leader (a party member), absent when unused: `{ shape, slots?, face? }`. `shape` is
  `column` (no slots: the trail, exactly as before), a preset `pairs` (two abreast), `line` (four across) or `wedge`
  (dealt to the leader's direct followers in marching order each time it walks, so whoever joins gets a place),
  `held` (captured: the shape the party stood in), or `custom` (set by hand). `slots = { [id]: { back, side } }` in
  cells, half steps, `back` 0 to 12 behind the leader, `side` -12 to 12, positive to its right. `face` is the
  direction the leader last walked, an index into the grid's neighbours (`G.neighbors`), kept for capturing a
  newcomer. Helpers in `engine/world.js` (`SHAPES`, `presetSlots`, `captureSlots`, `slotsFor`, `frameOf`,
  `validFormation`); the walking in `engine/movement.js` (`formation`, called by `march`).
- **No state version bump.** The field is absent on every saved table, and a leader without one walks its followers
  as the column, as they always walked; `migrate` drops a `formation` that is not whole (idempotent, no version of its
  own, as #300 did for `away`; `migrate.js` imports the check from `engine/world.js`, not `engine.js`, and
  `test/imports.test.js` fails on any new import cycle). A bump would also have changed the server test that pins version 22, which this job
  may not touch.
- **The frame.** The leader faces the grid direction of its last step that went somewhere on the map (6 on hexes,
  8 on squares). On squares a diagonal frame is the square frame turned, so `back: 1` is one diagonal step and the
  shape stays on cells; on hexes the side axis is not a hex direction, and a slot is the point it names. Each
  follower's place is the cell nearest that point.
- **Room, or the column.** After the leader walks, every follower with a slot is laid out before anyone moves: a place
  within 0.75 cell of its slot's point, that it can reach and stop on, that nobody stays on (those still to walk do
  not count), not more than half a cell ahead of the leader (beside it, never in front: the leader goes first into
  whatever is there), and joined to the leader (the leader would walk there in at most twice 5 ft times the distance
  plus 2 cells, so nobody is set behind a wall or across a chasm). Two never get one place (footprints and heights by
  `overlapAt`, so a Large follower's whole footprint, and a flyer above someone is not on their space; a flyer keeps its
  height where it can). If **every** follower has such a place, they walk to them, each when its place is clear; a
  follower whose place is still held by another (a swap) takes the best place free then. If **any** has none (a
  corridor, a door, a crowd), nobody is laid out: the column takes them all, in marching order along the leader's
  trail, with today's keep-up rules unchanged (a follower left behind is told why: too far, the way is perilous, or not able to move; #1766). The next walk with room brings the shape back.
  Followers of followers, and followers with no slot, walk as the column after the formation. A follower who is
  down, cannot move (Speed 0, Grappled) or cannot get up beside the leader is left out of the layout and walks (or is
  dropped as not keeping up) in the column after the others, who keep their places (review of #310).
- **Where a careful walker does not stop (review of #310).** A place is never on a trap the party knows of (an
  object whose state is not hidden, with a trigger that would go off on entering it or coming near it: a spotted
  pit, as `moveOptions` already keeps every way off one), nor inside a lasting zone whose maker the party knows of
  (Web, Spirit Guardians, Moonbeam: one cast by a creature hidden from them is not counted), unless the follower is
  in it already. Deep water and rock are never places (their tiles cannot be stood on). Difficult Terrain is a place
  like any other. A trap or zone the party does not know of plays no part in the choice, so the shape never gives
  one away; it goes off on a follower's walk as on any walk.
  The column holds to the same rule (#1749, playtest E1): the place a follower takes behind the one in front is
  never one `peril` names, unless it stands there already. Until then only a formation's places were held to it,
  and a follower in a column took the cell of a pit the party knew of as its place when that was the nearest one
  (a leader turning back through its column, a narrow passage), though its leader's way and its own both kept off
  the pit. `packages/rules/test/follow-known-trap.test.js`.
- **Capture.** `partyFollow` without a shape, for a leader with no formation, captures where everyone stands, facing
  away from the middle of those following (one standing ahead is taken as beside the leader). A held shape that is
  single file (every `side` 0) is walked as the column, by the trail in marching order: a party lined up in a
  passage walks as it did before (the existing test of the marching order is unchanged). A `follow` to a leader with no
  formation captures the same way; to one with a held or custom shape it adds the newcomer where it stands. Presets and
  the column deal newcomers a place as they walk.
- **Per leader.** A formation is kept on its leader: `partyFollow` to a new leader keeps that leader's own formation if
  it has one (else captures); the old leader keeps theirs for when they lead again. `partyFollow { shape }` or
  `formation` picks another.
- **Actions.** `partyFollow { leader, shape? }`: now the DM **or whoever controls the leader** (the owner's "a player may
  lead"); it puts every other party member who is up behind the leader, as before (for a player, only the heroes they control and those already following: the rest are asked, #1811). `shape` is one of
  `column, pairs, line, wedge, held`. `formation { leader, shape }` or `formation { leader, slots }`: the DM at any
  time outside a fight; a player only for a leader they control and only while someone follows it ("Pip isn't leading
  anyone."). `slots` places some by hand; the others keep theirs (from a preset, its places are written out first) and
  the shape becomes `custom`. A slot only for a party member following the leader; any other id, a creature that is not
  there, one not of the party or a hidden one, gets the same answer ("Only those following Pip can be given a place
  behind them."). Refused in a fight ("Nobody falls into line in the middle of a fight."), as following is. Every
  refusal changes nothing. New places are taken on the leader's next walk; setting them moves nobody.
- **A lead asks (#1811).** `partyFollow` sent by a player (`ctx.role !== 'dm'`): the creatures that fall in are those that
  player controls (the same test as `control`: its owner, or its master's) and those already following this leader. Every
  other party member who could have followed keeps their `follow`, `march` and place, and is named in one event
  `followAsked { leader, ids }`. If nobody falls in and somebody was asked, that is not a refusal ("There is nobody to
  follow Pip." stays for a party of one). A leader who was following someone stops, as before. No new state and no state
  version: an ask is only the event. The client shows the page of whoever controls an asked hero (the DM for a hero nobody
  plays) "Jed wants to lead. Follow with Sanator?" with **Follow** (the existing `follow`) and **Not now**; it goes by itself
  when the hero follows, when a fight starts, when either is gone or down, or after 45 seconds. The asker gets a short toast
  naming who was asked. The Party walk button (`groupmove.js`, `needsFollow`) sends `partyFollow` for a player only while one
  of their own heroes does not follow, the leader follows another, or a hero has not been asked yet by this page; a hero
  asked and not agreed does not make every walk ask again. Events: `followAsked` is sent to everyone as it is (it names
  party members only, as `follow` does); the log's step label reads "Pip asked Sanator and Mira to follow" (or "Pip led and
  asked ..." when some fell in).
- **Events.** `formation { id: leader, shape, slots? }` (from `partyFollow` and `formation`; a capture by `follow` is
  in the leader's record only). `follow` events as before. Undo's words: "The party fell in behind Pip two abreast",
  "The party walks behind Pip four across", "The places behind Pip were changed".
- **Hidden information.** Formations are the party's only: slots name party members, the leader's record is open and
  carries its formation, and the `formation` event goes to players; a slot for anyone else (a creature since removed or
  no longer of the party) is taken out of the record and the event (`view.js`). The shape is laid out as if creatures
  the party does not know of were not there (one the DM hid, one hiding from that follower, under `los` and `light` one
  nobody in the party can see), so the way the party lines up never gives one away; a follower whose place a hostile one
  holds stops beside it and finds it (`revealed`, then `found` as for a move onto it), and the others end where they
  would have. Walking itself (traps, noticing, lookouts, fights starting) is the same `walk` every move uses; the leader
  still walks first, and a follower is never laid out ahead of it.
- **Places forgotten.** A follower who stops following loses its place in a held or custom formation (`unfollow`);
  one dead or gone, or no longer following, is dropped from `slots` when the leader next walks.
- **Accepted (review of #310).** A party-side creature the DM hid that stands on a slot's place changes the shape
  without a word (the follower takes another place), as a plain `move` onto that cell says "occupied".
- **Fight start.** `catchUp` brings everyone up (followers are set down, not walked). Amended by E-P4 (#615): see the build notes of `docs/specs/player-screen.md`.
- **Also in this PR.** `joinEncounter` (world.js) renames stamps still in the old index form before it re-sorts the
  order, as `settleOrder` does (review of #306); a test in `step-away.test.js`.
- **Left** (DEBT P28): no narrowing from four across to two abreast, the whole shape falls to the column; a
  non-hostile creature unknown to the party at a slot sends the follower elsewhere (as `move` calls that cell occupied).

#### For the client job (Lead, the formation popup)

- **Lead the party for a player.** Show "Lead the party" to the controller of the selected party character outside a
  fight (not only the DM): `{ type: 'partyFollow', leader: e.id }` (keeps the shape they stand in, or the leader's own
  formation). Hide it in a fight; the engine refuses it there.
- **The popup.** After a Lead (or from a "Formation..." row while `e` leads, i.e. someone has `follow === e.id`, or
  always for the DM), offer the presets: Column (`column`), Two abreast (`pairs`), Four across (`line`), Wedge
  (`wedge`), As we stand (`held`): `{ type: 'formation', leader, shape }`. Show the leader's current
  `S.entities[leader].formation.shape` as chosen. Lay out a small grid of the grid's kind (hexes or squares) with the
  leader at the top facing up, and each follower at its slot: for presets compute them with `presetSlots(shape,
  followersInMarchOrder)` (exported from `engine.js`), for `held`/`custom` read `formation.slots`. Dragging a token
  to another cell sends `{ type: 'formation', leader, slots: { [id]: { back, side } } }` with `back` the rows behind
  (0 to 12) and `side` the columns to the right (negative left, -12 to 12), in half steps (whole steps on squares).
  Do not offer cells ahead of the leader. On a phone this is a bottom sheet with large tokens.
- **Greyed with reasons** (`pickFor`-style): "Only the DM or Pip's player can lead with Pip" (not theirs),
  "Nobody falls into line in a fight" (in a fight), "Pip isn't leading anyone" (a player, nobody following),
  "Nobody else in the party can follow" (alone).
- **Log.** `formation`: "The party walks behind Pip two abreast / four across / in a wedge / in single file / as they
  stand", or "Places behind Pip were changed" with slots. A follower dropped is told why, as #1766 has it (too far to keep up, the way is perilous or dangerous, not able to move).
- **Moves.** Nothing new to draw: followers' `moved` events come as before (in the order they walk).


### E22: formations, client (PR for #304)

The popup of "For the client job" above, built. Files: `packages/client/formation.js` (pure helpers, then the popup), `formation.css`, `app.js`
(wiring, `describe`, the DM's marching order), `actionpanel.js` (two Explore rows). Test: `packages/client/test/formation.test.js`; smoke pass
`SMOKE_ONLY=formation` (hexes and squares, 1280x800 and 390x844 with touch).

- **Rows.** `lead` (Lead the party) is offered to whoever controls the selected party creature outside a fight, not only the DM: the panel is only ever
  drawn for a creature the viewer controls, so the "not theirs" reason only appears in the DM's marching-order list (`formationWhy`). `formation`
  (Formation...) appears while someone follows the creature. Greyed with the spec's reasons: a fight, alone, "isn't leading anyone".
- **Flow (#1828).** Lead sends `partyFollow { leader }` and nothing opens: the party falls in at once, and the sheet is one tap on, on the Formation row
  that is then there. The send carries `shape` when one was used before at this table in this browser (`leadAction`, `lastShape`; the browser's `prefs`
  under `hextable.leadShape.<table code or solo>`, which never throws; only a preset, `held` or `custom` is believed, `custom` sends no shape so the leader
  keeps its places); the first time it is the engine's own default. OK remembers the shape it sends (`custom` after a hand edit). From a hero selected
  outside a fight Lead is three taps (the die, the hero, Lead) for the DM, a player and solo, measured at 390x844 with touch (before: the same three and
  then the sheet, a shape and OK, five). `pendingLead`, which was set before the send and cleared only by an answer, is gone: `act()` drops a send
  silently while beats play or the link is down, and a flag left behind could open the sheet at some later update, even straight after Done. Preset
  buttons change the draft only; OK sends `formation { shape }` for a preset picked, or `formation { slots }` (every follower's place) after a hand edit,
  or nothing when nothing changed ("Done"). Cancel and Escape and a tap outside send nothing. The preset shown as chosen is `formation.shape`; a `custom`
  shape shows none chosen.
- **Who is offered.** `followersOf`: party, alive, not hidden, `follow === leader`, in marching order: the engine's own list for a slot. A token appears only
  for those. The leader is a fixed token at the front, and no cell ahead of it or on it can be dropped on. Presets are drawn from `presetSlots`, held and
  custom from `formation.slots` (a follower with none is shown in the first free place at the back), the column single file.
  "Keep as they stand" when the leader keeps no held shape yet cannot be drawn by the client (the capture is the engine's): the popup says the party stays as it
  stands, and OK sends `shape: 'held'` for it.
- **Board.** One grid of the grid's kind: hexagons or rounded squares, rows behind the leader (4 to 12), columns each side (3 to 12). Tokens are drawn
  at their true place, so a held place at a half step sits between cells; a drop lands on a whole cell (half steps are not offered by hand). Drag by pointer
  (mouse or touch; `touch-action: none` on a token), or tap a token and then a cell. A token dropped on another's cell swaps with it. Wide: a card;
  at 600 px or less: a bottom sheet with 44 px+ targets.
- **Ghosts.** While the popup is open the places are added to the renderer's `hl.move` (the highlight both renderers already draw), by the cell nearest each
  place in the leader's frame (`formation.face`). Before the leader has walked there is no `face` and so no ghosts. They are the move colour, not fainter.
- **Log.** `describe` reads the `formation` event as "The party walks behind Pip two abreast..." or "Places behind Pip were changed."
- **Not done.** No `index.html` change was allowed, so the popup builds its own element and injects its stylesheet link. No half steps by hand.

### Companions in the client (#318)

Build notes for the client side of companions C1 (`docs/specs/companions.md`; engine #311, #313). Nothing here changes a rule.

- **Control.** `mine(e)` is `isDM() || ownerOf(state, e) === you`, the rules' own `ownerOf`, so a master's player drives a companion. Other "my character" lookups stay on `.owner`: a player still owns one creature.
- **Name.** A creature the viewer was sent the bond of reads as "Brenna's wolf" (`shownName` in `tracker.js`): the tracker, the card, the turn line, the order strip, the chips and the log. A creature already named after its master ("Brenna's Owl") is left alone. The map's pawn label is not changed yet (DEBT T27).
- **Chips.** A player's chips are their character and its living companions; the DM picks a companion on the map or in the tracker.
- **Card.** A "Let it act" checkbox on a bonded creature's card sends `companion { auto }`. A `noAttack` creature has no attack rows, no Attacks tab and no tap-to-attack.
- **DM panel.** Under Creatures: a master, a kind and "Can't attack" with Bond selected, and Free selected. Refusals are the engine's words.
- **Log.** `bonded`, `unbonded`, `companion` and `vanished` have lines. The log keeps the last name it saw for each creature, so what is said before a `vanished` still names it. `vanished` is a combat line.
- **Fade.** For each `vanished` the client adds a `removed` for the same id to what it hands the timeline, so the renderers fade the pawn as for a removal.

### E23: a hostile cast lands, then the fight starts, engine (PR for #372)

Built for casts only, as #372 has it. What was settled where the row left room; what goes beyond the SRD and the spec
is marked **new rule**.

- **When.** `casting.js`, `castSpell`: the table rule `autoEngage` on, no fight going on, the DM's `cast` (or `use` of an
  item's spell) of a harmful spell aimed at creatures or an area, by a creature not of the party, aimed at or catching at
  least one party member (`landsFirst`). Then the cast runs as any cast outside a fight does: the slot (or the item's
  charge) is spent once, the Counterspell window, the attack roll and the reactions to it (Shield), the saves, damage,
  conditions, a lasting effect and Concentration, zones, the `manual` notes. Then, in the same action, the fight starts:
  `startEncounter` round the caster for an area, `engage` round the caster and the first creature it was aimed at for one
  aimed at creatures, as the dropped cast did, with the two where they stand after the spell. Initiative is rolled as for
  any fight (`encounterStart` after the cast's events); then `checkEnd`, so a cast that dropped the whole party ends the
  fight as Decision 1 says. A countered spell, and a Spell Scroll that fades, still start the fight: the hostile casting
  was made. If nobody is left to fight there, no fight starts (`startEncounter` refuses before it changes anything, and
  that refusal is caught). Everything else is as before: with `autoEngage` off, a player's cast, the DM casting a party
  member's spell, a harmful cast at nobody of the party, and a DM's `attack` and a monster's `act` (`attacks.js` was not
  touched; the lead's proposal that they land too is not confirmed) start the fight and are not cast. Proved byte for
  byte against main by `e23-replay.test.js` (scripts recorded on main 727d590: every E23 cast with `autoEngage` off, the
  casts and the attack E23 leaves alone, moves with nothing hidden).
- **The caster's first turn.** `CAST_TAKES_FIRST_ACTION` (casting.js), `false`: the cast was made before the fight and
  the caster's first turn is a whole one (the issue's default; the spec's proposal is unconfirmed). Set to `true`, the
  fight carries `encounter.owed = { [caster]: { time, slot, spell } }` until that creature's first turn begins, which
  then has no action (or Bonus Action, for a Bonus Action cast), counts as having spent its one spell slot for a slot
  spell, and says so (`note`). Both are tested (`e23-hostile-cast.test.js`, the `true` case on a copy of the rules with
  that one line changed). With `false` nothing is added to the state: no state version.
- **Reactions asked during the cast, with no fight yet.** They work by the existing rules outside a fight: a creature's
  standing instruction is read at the trigger (Counterspell at the casting, Shield at the hit, Hellish Rebuke at the
  damage), a player whose instruction is `ask` is asked and the whole cast waits in `pending` (nothing starts; the
  answer runs the cast again from the start with it, then the fight starts in that `react` action), and the DM is told of
  one of the DM's own by a `manual` event. Such a Reaction is spent (`reactionUsed`, the slot) as it is outside a fight.
  **New rule**: when the fight starts, whoever took a Reaction during that cast keeps it spent until the start of its
  first turn in the fight (SRD "Reactions", 1434-1435: "When you take a Reaction, you can't take another one until the
  start of your next turn"); everyone else gets theirs back, as every fight's start gives it.
- **Hidden information** (hidden-information.md, sections 3 and 5). A caster the DM has hidden is told as an unseen
  creature is while it casts, and revealed by the fight's start, as every fight reveals whoever is in it. The cast's
  events are marked `unseen` with the creatures the party did not know of at that moment (the caster), before the fight
  starts, so `viewEvents`, live and from the record, treats them as it treats an unseen creature's: its `cast`, `attack`,
  `concentration` and `item` events are not sent, an `effectStart` has no `source`, a save of a creature not the
  player's own has no DC, damage carries no `by`. Then `revealed` (sent first in the batch) and `encounterStart`, whose
  order entry for it is `{ id }` alone. The cast also shows its place (`showPlace`), as every cast does, which reveals the
  region the caster stands in. Twin runs (`e23-hidden-caster.test.js`): two worlds differing in the hidden caster's name
  and sheet give every player the same events up to the fight's start, and none names it, its name or its cell. The
  record keeps the mark (fix round 1, L1).
- **Undo.** The cast and the fight are one action, so one undo takes back both (`describeStep` names it after the cast,
  as before). A cast that waited for a player's reaction is two steps, as any cast that waits is.
- **Not built.** Surprise (DEBT W31). `attack` and `act` (W30).
- **Changed in fix round 1 (review of #373).** Rules that are new, not repairs, are marked **new rule**.
  - *M1* (repair, to the SRD's words; resolve.js `seesFor`, used in `reactAgainst`, `reactToHit` and the Shield-against-a-
    spell prompt in casting.js, and movement.js `threatsAt`): a reaction whose trigger needs sight is never offered or taken
    by a party creature against a creature the party does not know of (vision.js `unknown`: the DM's hidden switch,
    hiding, a place not yet revealed, or under `los`/`light` one nobody in the party sees). Counterspell: "which you take
    when you see a creature within 60 feet of yourself casting a spell" (srd52-flow.txt 25599-25601); Hellish Rebuke:
    "taking damage from a creature that you can see" (27951-27953); the Opportunity Attack: "when a creature that you can
    see leaves your reach" (2093-2094); a feature with `seen` (Uncanny Dodge: "an attacker that you can see"). Shield
    ("when you are hit by an attack roll or targeted by the Magic Missile spell", 30659-30660) and Parry ("hit by a melee
    attack roll") need no sight and are unchanged; a prompt for them names the attacker (`by`) only where the party knows
    of it. Before, `canSee` alone decided, and it knows nothing of the DM's switch, so a hidden caster's E23 cast could
    be countered (and the player asked) before anything revealed it. In a fight a hiding caster's Verbal component gives
    it away first (an existing rule), so it may then be countered; a cast with no components has no moment to counter.
    Twin runs (`e23-fix1.test.js`): with the caster hidden, every player's events and view are those of a world where the
    wizard has no Counterspell, under `always` and `ask`.
  - *L1* (repair, engine.js `record`, one line): the record keeps an event's own `unseen` together with the creatures
    still unknown at the end of the action. It replaced it, so with a hidden mage and a hiding goblin in a Fireball's
    area the recorded `cast` named the mage, the spell and its cells (history, the log on reload) though the live view
    did not (DEBT W32, struck). Test: the reviewer's reproduction, the recorded view equal to the live view for every
    player. For an event with no `unseen` of its own the record is as before.
- **Tests** (new files): `e23-hostile-cast.test.js` (Sacred Flame, Fire Bolt, Fireball catching three party members,
  Hold Person, a Wand of Magic Missiles; Shield, Counterspell, a player asked; undo, redo, replay, save and load; saves
  from main, `fixtures/e23-main-saves.json`; the constant both ways), `e23-hidden-caster.test.js`, `e23-replay.test.js`
  (`fixtures/e23-main-replay.json`, made by `fixtures/e23-record.mjs` from main's rules); on hexes and the square room.

### Strike first (#585): the SRD by default, landing first a table rule

The owner, 20 November 2026, 06:50 ET: follow the SRD by default, and offer landing first as a house rule. Review of
#594: three values, so a table saved before keeps exactly what it had (the owner's default). What goes beyond the SRD
is marked **new rule**.

- **The setting.** `strikeFirst`, `['off', 'casts', 'all']` (engine/dm.js `SETTINGS`), the DM's to switch with
  `setting`. Absent means 'off': `newGame` does not set it, so a new table plays by the SRD. Words for each value in
  `SETTING_TEXT`. The decision is resolve.js `strikesFirst(s, e, targets, kind, ctx)`.
- **'off' (the SRD).** A harmful cast aimed at others, an `attack` (a weapon attack or a monster's action) and a harmful
  `act` aimed at others, outside a fight, start the fight (`startEncounter` round the actor for an area, `engage` round
  the actor and the first creature aimed at) and are not made; nothing is spent. Everyone rolls Initiative as for any
  fight (`rollInit`). Surprise (Disadvantage on Initiative for a surprised creature) is not built (DEBT W31): the DM
  gives it. The creature makes it on its turn: the engine does not keep it for that turn, and nothing yet tells the
  sender to send it again (DEBT W38). This is what a cast did before #372, and what an attack and `act` always did.
  With `autoEngage` on or off alike.
- **'casts' (new rule as #372 built it, kept byte for byte).** Only while "Start a fight when the party comes near
  enemies" (`autoEngage`) is on; with it off nothing lands first, and the DM's words for the choice say so. The DM's
  harmful cast, aimed at creatures or an area, by a creature not of the party, aimed at or catching a party member
  (`landsFirst` before #585). Every
  attack and `act`, a player's cast, the DM casting a party member's spell: as 'off'. `e23-replay.test.js` plays main's
  pre-#372 scripts under 'off' and under 'casts' and gets main's events and states; the E23 tests run under 'casts'.
- **'all' (new rule, a house rule).** The same acts, at or catching at least one creature of another side than the actor
  (`hostile`: the DM's creature at the party, a party member at a foe), by the DM or a player, land first, then the
  fight starts in the same action; `autoEngage` plays no part. One at nobody of another side (a foe at a foe) starts
  the fight and is not made.
- **The guarantees** (both landing values; resolve.js `strikeStart`, `thenFight`; casting.js `landThenFight`; attacks.js
  `takeAction` and `attack`): the cost is paid once (a slot or charge; a recharge or a use of a monster's action); the
  reactions it allows are asked by the rules outside a fight, and a player asked makes the whole act wait in `pending`
  with nothing started; whoever took a Reaction during it keeps it spent until its first turn in the fight; `checkEnd`
  after the fight starts; a refusal of the fight is caught (no fight). The actor's first turn is a whole turn (for a
  cast, `CAST_TAKES_FIRST_ACTION` stays `false`).
  - *An attack made first is a plain one.* With no fight there is no turn and no budget: one attack (the Attack
    action's first; Extra Attack's others are not made), with the Damage, Grapple or Shove option. Brutal Strike,
    Cunning Strike, Superior Hunter's Prey and Punch and Grab need a turn in a fight and are refused before anything
    changes. A Multiattack is refused outside a fight, as before ("Make one of its attacks to start one").
- **Hidden information.** The creatures the party does not know of are taken when the act begins (`strikeStart`, review
  of #594 M1), before an attack roll or a Verbal component gives a hiding creature away. Each event of the act naming a
  creature unknown then, and not yet told of in the act, or still unknown at its end, is marked `unseen` with it (and
  every such event with the actor, while it is one), before the fight starts. Told of in the act means found by a party
  creature's senses (`unhidden`, `why: 'found'`, as when the wizard's Blindsight finds a hiding mage and it takes Hellish
  Rebuke) or, for a creature other than the actor, revealed by being caught in it (`revealed`); giving itself away by its
  own attack roll or spell (`unhidden`, `why: 'attack'` or `'spell'`) is not, and nor is the actor being caught in its
  own area (a hidden mage in its own Fireball: re-review of #594, tested). So `viewEvents`, live and from the record, sends its `attack` and `cast` events to
  nobody, and its damage carries no `by`; then `revealed` and `encounterStart` (the order entry of such a creature is
  its `{ id }` alone). This is the E23 rule, which marked only what was unknown at the end, so a hiding caster's spell
  was told by name; now it is not. With 'off' nothing new is sent. Twin runs (`strike-first.test.js`): a goblin the DM hid, a goblin hiding, and the mage hiding (a cast under
  'casts' and 'all'), named differently in two worlds; every player gets the same events up to the fight's start, live
  and from the record, and none names it.
- **Where they stand** (review of #594, M2). For `act` and `attack` the actor's and the first target's places are shown
  (`showPlace`) before the act and before what is marked unseen, landing or not, so a monster in a place the party has
  not seen is in the fight it starts; the `region` events come first in the batch. A cast shows its caster's place where
  every cast does (after its cost, inside the act), as E23 had it.
- **State version 27** (migrate.js). A table saved before gets 'casts' where its `autoEngage` was on or unset (as
  settings.js shows an unset one), else 'off'. 'casts' still asks for `autoEngage` to be `true`, so a table whose
  `autoEngage` was unset lands nothing, as before. A state at 27 is left as it is.
- **DM panel.** A choice "Strike first: what lands before the fight it starts" (Off (SRD) / Spells only / Spells and
  attacks), under "Start a fight when the party comes near enemies", with the words of the chosen value under it
  (tablecontrols.js); the select is 44 px high for touch.
- **Undo.** The act and the fight are one action: one undo takes back both.
- **Tests.** `strike-first.test.js` (new); the E23 tests (e23-kit.js builds 'casts' unless told); `e23-replay.test.js`
  under 'off' and 'casts'; every version pin at 27.

### E12 amended: spell kinds by hand, and the re-review of #373 (PR for #374)

- **The field.** `kinds`, an optional spell field: one to four of `SPELL_KINDS` (`damage`, `healing`, `control`,
  `utility`), no repeats, in that order. `SPELL_KINDS` now lives in `content/schema.js` (effects.js imports it and exports
  it again, so every importer is unchanged; no new import cycle). `lintSpell` refuses an empty list, a word outside the
  list, a repeat, a list out of order, or anything that is not a list. The field is optional, so the state shape and
  saves are unchanged.
- **`spellKinds(def)`** returns the spell's own `kinds` when it has them, else the derivation, which is now exported as
  `derivedKinds(def)` and is unchanged. `sp.kinds` keeps its shape (a list in the fixed order).
- **The tagging.** Every spell whose steps derive no kind (203 of 339 when built, not 211: some were automated since
  the spec counted) was read in `reference/srd52/srd52-flow.txt` and tagged by hand, data only, no other field changed.
  Nine whose derived kinds were plainly incomplete or wrong were tagged too: Aid, Aura of Life (healing that is the
  DM's), Vampiric Touch (healing), Fire Shield, Wind Wall (damage plus protection), Befuddlement, Dissonant Whispers,
  Spirit Guardians (a hindrance the steps do not carry), and Contact Other Plane (its damage falls on the caster: it is
  utility). 212 spells carry `kinds`. How they were decided: damage for anything that deals damage or kills, a weapon
  buff that adds damage included (Magic Weapon, Shillelagh, as the derivation treats Hunter's Mark); healing for Hit
  Points, Temporary Hit Points, ending conditions or curses and bringing back the dead (as the derivation treats Lesser
  Restoration); control for what hinders, moves, binds or shuts out a creature against its will; utility for the rest,
  and for what helps a willing creature. A spell with several uses carries each (Wish: all four, because it can duplicate
  any spell). Summons (fix round 1 of #378): a creature that fights for the caster is damage (Giant Insect, Summon
  Dragon, Animate Objects, Animate Dead, Create Undead), one that is ridden is utility too (Find Steed), one that cannot
  attack or whose acts the text leaves to the DM is utility (Find Familiar, Phantom Steed, Unseen Servant, Planar Ally,
  Gate, Simulacrum). The test `spell-kinds.test.js` prints every spell's kinds, marks the hand-tagged ones with `*`, and fails if
  any SRD spell has no kind.
- **Kind not known.** No SRD spell has an empty `sp.kinds` any more. A homebrew spell with only `manual` steps and no
  `kinds` still has none (DEBT W35), so the client's "kind not known" stays. `npm run content` does not count untagged
  spells yet (its script was not in this change's files).
- **B1 (re-review of #373, L1; as changed by fix round 1 of #378).** `resolve.js`: `sensesFor(s, t, e)` is `seesFor` or a
  party reactor whose own Blindsight or Truesight sees a foe that is only hiding (not DM-hidden, not somewhere unrevealed,
  and one the party would know of once it stopped hiding, read from a copy as partyView reads it). Such a reaction may be
  offered or asked (the question has no `by`); `findFor` makes the foe stop hiding (`unhidden`, `found`, by the reactor)
  only when the reaction is taken, just before it, and marks the action's earlier events naming it `unseen`. The walk, and
  a reaction in a fight, drop those marks when the end of the action would have found the foe anyway (`unfind`, the
  `watch` rule). So `never` and a declined question send the same, and a taken one sends nothing earlier that `never`
  would not. Used for the Opportunity Attack, Counterspell and Hellish Rebuke (`reactAgainst`) and Uncanny Dodge. A
  DM-hidden foe, or one in an unrevealed place, gets no reaction whatever the senses. Foes' reactions are unchanged.
  What is left is DEBT W34 and W36. Twin runs in `reactions-senses.test.js`.
- **B2 (L2).** The hit question (Shield, Uncanny Dodge, Deflect Attacks) names the attack only when it names the attacker.
- **B3 (L3).** Retaliation is left ungated (the SRD gives it no sight clause): DEBT W33.
- **Part C.** W24 (the monster AI ends the turn of a steered mount on a turn of its own and of a creature at 0 in its own
  turn), W26 (a rider grown past its mount is set down), W27 (a rider in the way gives cover at its raised height) are
  fixed (W26 also sets a Large rider down on a nearer cell than before); W25 (Flyby) is left: seven SRD creatures have it, and it needs the walk to know a creature flies out.

### Ping (#599)

Press and hold a cell of the map for one second, and everyone at the table sees a short animated ping on that cell, in the pinger's colour with their name, for about three seconds. It is a way to say "look here" without a word.

**The gesture.** On the map (the canvas), a press of the main mouse button, one finger, or a pen starts a hold. A ring (64 px, centred on the press) fills during the second, so the person sees it coming. The hold fires when the pointer has stayed one second within 8 px of where it went down (the slop the map's own tap already allows). It is cancelled by a move past 8 px, a camera that moves under the press so that another cell is there when the second ends (the cell is read at the press and again at the end, and a ping is sent only if they are the same), a release or `pointercancel` before the second, a second finger (a pinch), the wheel, or a right or middle mouse button. Nothing else about the press changes: a press shorter than 600 ms is still the map's tap, and the camera still pans on a drag.

**No clash with a long press.** None exists on the map today. `render-three.js` (`#input`) treats a press under 600 ms that moved under 8 px as a tap; a longer press that stays still does nothing, and `contextmenu` is suppressed, so no browser menu opens on a touch hold. The only other owner of the pointer on the map is the map editor, which sets `R.onPoint` and `R.onDrag` while it is open (painting, tracing); the hold is **not started while either is set**. `scrolltip.js` has a long press, but on panel tooltips, not on the map. A hold that fires ends there; the release after it is not a tap (it lasted over 600 ms), so a ping selects and moves nothing.

**Which cell.** `ping.js` `cellAtPoint` asks the renderer's `planeHex(x, y, feet)` for each floor height of the map, highest first, and takes the first cell whose surface is at that height. So a press on an upper floor is that floor's cell, and a point on no cell of the map pings nothing (the engine would refuse it too).

**How it travels.** An engine action `ping { at: { q, r } }` (handler in `engine/dm.js`). It changes no state of its own (the passes that follow every action still run, as for `say`, and a reaction that is waiting is left as it was); it pushes one event `{ type: 'ping', from, name, at: { q, r, z } }`, where `z` is the surface found there. `view.js` sends it to everyone, DM and players alike, as exactly those four fields. Chosen over a side channel in the server because everything goes through `apply()`, the server is already the authority on who is who, and a solo table (no server) pings itself through the same code.

- *Not an undo step.* `history.js` puts `ping` among the actions that are never undone (with `claim` and `release`); its label, should one be asked for, is "A spot was pointed out". Taking back a ping would change nothing.
- *Not on the timeline.* `say` is kept on the timeline because a transcript is wanted later. A ping is not: it has no meaning once the three seconds are over, one a second would crowd out the record, and the AI DM's `recall` has no use for it. So `record()` in `engine.js` skips it, as it already skips `moved`. The client draws it on arrival and writes no log line.
- *While a reaction is awaited* a ping is allowed (`ping` is in `WHILE_WAITING`, like `say`): it cannot change how the waiting action comes out.
- *Signed by the server.* As for `say`, `tables.js` overwrites `userName` with the name the member joined by (and drops it from the DM's, who is "DM"); the engine cuts it to 40 characters.
- *Rate-limited.* `tables.js` refuses a ping from a member less than `PING_GAP_MS` (1000 ms) after their last one, "You are pinging too fast." Each member is counted apart, as for `say`. Refused pings are counted too. A ping does not touch the table's idle clock and nothing is saved for it. Solo play has one person and no limit.

**What it may point at.** A player may ping any cell of the map in play, but never a cell outside it. A ping reveals nothing hidden: it names a cell the sender chose and who sent it, not a creature, an object, or what is on the cell. A player's cell must be one the view would send them: the engine asks `tileSent` (vision.js), the very call `view.js` makes, under whatever sight rule is in force, so a region not revealed, or under the `light` rule a tile the party has not yet made out, is refused in the same words as a cell off the map ("Pick a spot on the map."), and a player cannot probe the grid to learn where the hidden map is. The event's height `z` is taken only from surfaces that pass that check, so a hidden floor above or below is never measured. The DM may ping anywhere; a DM's ping on a cell players are not sent still draws its mark for them (a mark on a cell they cannot see, with no more than the cell's place), which is the DM's choice. Bad input (no `at`, non-integer or non-number coordinates, no user) is refused and changes nothing.

**Drawing.** Not in the renderer's own overlay (`three-build.js` `buildOverlay`, which is rebuilt from the state), but as DOM marks in a layer over the canvas (`#pings`, `pointer-events: none`), placed with the renderer's `screenOf(cell)` on every frame for the three seconds, so they follow the camera. This keeps the drawing the same on every renderer and on both grids (a ping is a cell, whichever its shape) without a new renderer member, and keeps an event that is not state out of the state-driven overlay. The renderer that draws nothing (`?renderer=none`) answers `screenOf` with `null`, and then a ping is simply not drawn. The colour is the pinger's character's colour (`look.color`), gold for the DM, or a steady hue worked out from the player's id; the name is in the mark, so colour is never the only sign. A mark is taken off by a timer as well as by the frame loop, since frames do not run in a hidden tab. With reduced motion the animations are off and the mark is still; the ring is then dashed and says "Keep holding", so the hold still shows. The ring and the hold are in `hold.js` (pure; the clock and timers are passed in), the marks and the colour in `ping.js`.

**Checks.** `packages/rules/test/ping.test.js` (no change to state, timeline or undo; refused input; unrevealed region; the view), `packages/server/test/tables.test.js` (everyone is told, signed with the joined name, rate limit, nothing recorded), `packages/client/test/hold.test.js` (the timing), `packages/client/test/ping.test.js` (colour, cell, marks), and the smoke pass `ping` at 1280x800 with a mouse and at 390x844 with touch, and a phone pinging to a desktop DM.

### Aiming a wall and rolling a sphere (#795, W46)

- **A wall's direction.** A spell whose area is a placed Line (`area.placed`: Wall of Fire, Wall of Thorns, Blade Barrier) is aimed in two taps. The first puts the wall down (a mouse previews it as it hovers); the cells shown are `areaHexes(S, e, sp, aim, toward)`, the engine's own layout, with the default direction (across the line from the caster). A tap on another space names the way the wall runs: the preview turns and the `cast` carries `toward: {q, r}`; a mouse previews the direction under it before the tap. Skip: tap the wall's own spot (the direction is dropped); the same spot again, or the die, casts. Cancel in the hint bar puts it all down. Another space after a direction was named turns the wall again. The logic is the pure `packages/client/wallaim.js`, tested in `packages/client/test/wallaim.test.js`.
- **Rolling Flaming Sphere.** A creature with a lasting effect of its own whose spell has `zone.move` (the view sends the effect and its spell, not the zone's shape) gets a row in the Bonus Action screen: Roll Flaming Sphere. One tap arms it (the hint says how far), one tap on the map sends `{ type: 'moveZone', actor, to, effect }`. The engine's own words are shown if the space is too far or the Bonus Action is spent. No other player is shown where a zone is (W45 (6)).
- **Walls the caster shapes (#1107).** Wind Wall (`area.path`) is drawn by taps, each cell beside the last (a far cell is refused with a hint, the last cell again takes it off), the cast carries `path`; a spell with `area.ring` (Wall of Thorns, Wall of Fire) has a sheet choice Straight or Ring, the preview is the engine's own layout, the cast carries `ring: true`. `wallaim.js`, `wallshape.test.js`, the smoke pass `wallshape`.
- **Cubes the caster joins (#1111).** Fire Storm (`area.count`) is aimed by taps: each puts a ranged cube there (the engine says if it is out of reach), a tap on a placed cube's space takes it off, the hint counts "n of 10 cubes" and warns of one that touches no other; the cast carries `cubes` in order. `cubeaim.js`, `cubeaim.test.js`, the smoke pass `cubes`.
- **Checks.** `wallaim.test.js`; the smoke pass `walls` at 1280x800 and at 390x844 with touch.

### Aiming a spell at an object (#811, W59 (1))

- **What the player does.** A spell whose aim is `object` (Knock) is armed from the Spells tab like any other. The objects it may be aimed at are lit on the map (the shaded cells), and listed on the character sheet under "Which object does Knock work on?" (the sure way on a phone, where the sheet may cover the map). A tap on a lit object, or on a hex beside it, chooses it; another tap swaps it; a second tap on the chosen one, or the die, casts. A tap elsewhere only says it needs a lit object. The cast sent is `{ type: 'cast', actor, spell, slot, object: id }`; a refusal shows the engine's own text in the aim note, as every refusal does, and the aim stays up.
- **What is offered, and from what.** Only `S.map.objects`, the objects the table sent this player (nothing hidden is in it), whose definition has an `unlock` use, within the spell's range of the caster's nearest hex, in a clear line, and the caster not Blinded: the engine's own checks in `aimObject`, repeated only to choose what to light. The engine still refuses what it should. The logic is the pure `packages/client/objectaim.js`, tested in `packages/client/test/objectaim.test.js`. A spell row says "Nothing within 60 ft that it works on." when nothing is offered.
- **Not built.** A spell cast from an item (the Items tab's `use` already uses `object` for something else).
- **Checks.** `objectaim.test.js`; the smoke pass `objectaim` at 1280x800 (taps) and at 390x844 with touch (the sheet's list, then the die).
- **Dispel Magic at a place (#1097, DEBT T139 (5), engine #1092).** With Dispel Magic armed, a tap on a space with no creature on it names that place (`placeaim.js`; the cast sent is `{ type: 'cast', actor, spell, slot, hex }`, no target). The engine's own answer on a copy of the state (`dry`) is asked first: a refusal (out of range, a place the party has not seen, no clear line, Blinded) shows as a toast and marks nothing. A place that is accepted is marked, the area of every lasting spell in the player's own view (`S.effects`, read with `zones.js` `areaCells`, the engine's own reading) that covers it is lit, and the aim bar names them ("where Fog Cloud reaches") or says no lasting spell the player can see is on it. A second tap on the marked place, or the die, casts. A tap on a creature after a place (or the reverse) swaps the aim. A glyph is still not aimed from the client (a tap on its cell names the place). Tested in `packages/client/test/placeaim.test.js`; the smoke pass `placeaim` at 1280x800 (taps) and 390x844 with touch (tap, then the die).

### Two cast aims: a chosen space and cells left out (#934, DEBT T115 (1), T116)
- **Who comes with a teleport (Dimension Door, Teleport; #1088, DEBT T137 (1)).** When the spell's profile has `teleport.bring` (`count`, `within`), the tap on the space no longer waits for a second tap to confirm: it asks who comes. The creatures the engine would take (the DM: any on the caster's side; a player: those they control; up, able to act, within `within` feet, not too large; each asked of the engine with the cast naming it and the space, `dry`) are ringed, a tap names one (one place: another tap swaps it; more: a tap on a chosen one takes it off), and a tap on one that cannot come says why. The hint bar's button reads Bring nobody until someone is named, then Done (44 px high); the die does the same. The cast carries the names as `targets`. A tap on another space changes where the caster goes. `bringaim.js`; the smoke pass `bring` plays it at 1280x800 and at 390x844 with touch.
- **A chosen space (Telekinesis).** A spell with a `move` step `dir: "chosen"` asks for one more tap once its creature is picked, as a teleport does (#912, `destaim.js`): the spaces the engine would take, within the step's feet of the creature, are lit, a tap marks one, the die sends the cast with it as `hex`. Nothing new was needed in the client for it; the smoke pass `cast-aims` casts Telekinesis through it.
- **Cells left out (Plant Growth).** `exceptaim.js`. After the area is marked (the first tap), a tap on a cell inside it leaves that cell out of the overgrowth (it is drawn outlined, not shaded) and a second tap puts it back; a tap beyond the area moves the area and forgets the cells. The hint bar says how many are left out and has a Done button (44 px high) beside Cancel; Done, the die or Enter sends the cast with `except: [{ q, r }]`. No tap sends no `except`. The engine's own refusal (a cell outside the area) is shown as for any cast.
- **Checks.** `exceptaim.test.js`; the smoke pass `cast-aims` at 1280x800 and at 390x844 with touch: Plant Growth with three taps (two out, one put back), the tiles left without `overgrown`; Telekinesis on a rat, which stands on the space tapped.

### Wall of Stone in the client (#947, spec C2 in `rules-expansion.md`)
- **Laying it.** `wallaim.js`. The sheet's choices for a spell with a `wall` step: how it is laid (Straight: the two taps of Wall of Fire, sent as `hex` + `toward`; Chain of panels), how thick (`thick: false` is the 3-inch form, 20 ft panels) and which side a creature it cuts is moved to (`side: 'far'`). Defaults are not sent. In the chain mode a tap is an end, each next tap adds a panel from the last end toward the tapped hex, snapped to the panel's length (10 or 20 ft) so that it touches the one before, up to 10; a tap on the cell of the last end takes it off. The cast carries `panels`.
- **The preview is the engine's answer** (`stonePreview`: the cast on a copy, as `destaim.js` does): the panels it would raise are lit, the creatures it would push are marked and named in the hint, and a refusal is shown in its words (the panels are drawn red). A player's view cannot run the copy: no preview, and the engine decides on the cast. Choices are made on the sheet before the aim: with an aim laid the die casts, so the menu button is the die.
- **The DM's Properties tool** shows a panel (a map wall with `hp`) that passes through the tapped hex: Hit Points, maximum and AC; Set re-posts the same wall with the new `hp` (the engine keeps `from`), Remove sends `unwall`.
- **Checks.** `wallaim.test.js` (chain, arguments, preview through `apply`); the smoke pass `stonewall` at 1280x800 and 390x844 with touch.

### Glyph of Warding in the client (#958, spec C3 in `rules-expansion.md`)
- **Inscribing it.** `glyphaim.js`. A spell with a `glyph` step is armed like an area, though it is aimed at its caster. The first tap on the map is the cell it is inscribed on (within Touch); a tap on a cell touching the first adds it (up to seven, on squares a block of two by two) or takes it off; a tap on the first cell clears them all; a cell that does not touch the first starts again from there. A tap on a closable container (a map object whose definition has an `open` use) picks it as the place (`within`); a second tap puts it down. The cast carries `at` and `cells`, or `within`.
- **The sheet's choices.** When it goes off (steps on it, or comes near it, then how near: 5 to 30 ft; a container goes off when it is opened and asks neither), for whom (anyone, or only those not on the caster's side: `who: 'foes'`), which kinds of creature (`types`, none picked is any), the damage type (the spell's own `choice`), and for the Explosive Rune a stored spell (a known spell of level 1 to 3 that targets a creature or an area, no higher than the slot) with the slot it is cast with (`stored`, `storedSlot`). Defaults are not sent.
- **The preview is the engine's answer** (`glyphPreview`: the cast on a copy, as `stonePreview` does): the cells are lit, and a refusal (out of reach, not touching, a door, a container that stays open) is the hint in the engine's words, the cells drawn red, and the die is not offered. A player's view cannot run the copy: no preview, and the engine decides on the cast.
- **The mark.** `three-build.js` draws a glyph object the viewer is sent as a faint rune (two rings and a dot) on its cell: violet when found, grey and fainter when spent, and faintest for a hidden one, which only the DM is sent. A glyph the party has not found is not sent to players, so nothing is drawn.
- **Checks.** `glyphaim.test.js` (taps, arguments, preview through `apply`, the options); the smoke pass `glyph` at 1280x800 and 390x844 with touch: two cells inscribed, a member of the party walked onto one, the rune goes off and both cells are spent. A goblin cannot be walked onto a glyph: the engine keeps monsters off glyph cells (DEBT W75 (2)).

### Symbol in the client (#964, spec C3 in `rules-expansion.md`)
- **The panel.** Symbol is aimed as Glyph of Warding is (`glyphaim.js`: cells, when it goes off, for whom, which kinds), with the six effects as the sheet's choice (`symbolOptions`: Death, Discord, Fear, Pain, Sleep, Stunning, the engine's own `symbol` choice, each saying what a failed save does) and no Spell Glyph controls. The hint names the effect chosen; the preview is the engine's answer on a copy, as for the rune.
- **The Sphere.** When a Symbol goes off the view carries its 60-foot Sphere as an ordinary lasting area (`zone`), and the map draws it as it draws any other (`three-build.js` `buildOverlay`). Nothing was added to the view.
- **Checks.** `glyphaim.test.js` (the six choices, the cast, the engine's answer for each, the Sphere in a player's view); the smoke pass `symbol` at 1280x800 and 390x844 with touch.

### Studying a circle and the DM's sigil (#974, spec C4 in `rules-expansion.md`; DEBT W77, W82, W83)
- **Study.** `portalaim.js` `studyOffers`. Beside a `teleportation-circle` object (within 5 feet, outside a fight) the Explore tab lists "Study the circle (1 minute)", which sends `study { actor, object }` (`engine/travel.js`). It is listed only where the engine would take it: the answer to the `study` on a copy of the state (`dry`, as the companions' buttons use it), so a DM's or a solo screen offers exactly what the engine allows. A player's view holds no world, so the copy answers "This table has no world." to a study that is otherwise allowed (a fight, a creature that is down, or another player's creature are the engine's own earlier words and hide the button); then the button is offered while the atlas lists a circle of this place the creature has not learned (DEBT W83 (1)).
- **The DM's sigil.** `sigilPanel`. A DM's or solo creature sheet has a "Sigils" section: a button for each circle of the world (by place and circle name, the sigil's runes never shown), "Take" for one the creature knows (listed first) and "Give" for one it does not; a button the engine would refuse is greyed with its words. It sends `sigil { who, node, entry, take? }`.
- **The pack's warnings.** The server's `world` reply to the DM (and the solo load) carries `warnings` (the linter's, `mapWarnings`) when there are any, once, never to a player and not on a reconnect; the client shows them as a toast to the DM (`worldWarningText`).
- **Checks.** `portalaim.test.js`, `soloworld.test.js` and the server's `world.test.js`; the smoke pass `portal` (study, the DM's sheet, then the cast) at 1280x800 and 390x844 with touch.

### Attacking a wall from the screen (#981, DEBT W84 (1); the engine side is `hitWall`, `rules-expansion.md` C2 "Build notes (hitWall)")
- **The aim.** `hitwall.js`, pure. While a plain attack is armed (`mode.kind === 'attack'` with no `extra`: a Shove, a Grapple or a Strike option goes with a creature) the walls of kind `wall` on the creature's level within the attack's reach (a melee attack's reach, a ranged attack's long range) are lit as the Stone Shape aim lights its walls (`wallpick.js` `wallsWithin`, at most 12, nearest first). A tap on a space with no creature, within 5 feet of a lit wall's line, sends `hitWall { actor, at, level, attack }` with `at` the point of that wall nearest the tapped space; a tap away from every lit wall puts the aim down as before. A creature in the tapped space is attacked, as before.
- **Only where the engine would take it.** On the DM's screen and a solo one each candidate wall is run through the engine on a copy of the state (`app.js` `dry`, the same answer the companions' buttons use) and left out if it would refuse. A player's screen holds no dice and is told nothing the table has not sent it: it offers every wall in its own view within reach, and the table's refusal after Send is the answer, in its own words.
- **Its events.** An `attack` event with `target: null, wall: true` reads: "Brenna attacks the wall with Longsword: 17 vs AC 15. Hit." (a panel), or "...attacks a wall with ...: 14. The DM judges it." (a wall with no Armor Class on the map; the engine's `manual` line follows). A miss or a critical floats over the attacker, a plain hit floats nothing (the engine's `note` says what it did), the dice's second line is "22 vs AC 15 · Hit" or "12 · the DM judges it". The kind is the existing `attack`, so `LINE_KINDS` is unchanged. A panel's removal is a `mapEdit` event, which snaps the renderer, and the barriers' signature changes, so the walls are redrawn.
- **Checks.** `hitwall.test.js`; the smoke pass `stonewall` (a fight, Brann beside a panel left with 1 Hit Point, the attack armed, the wall lit, a tap, the log line, the panel gone and the walls drawn again) at 1280x800 and 390x844 with touch. What the screen cannot do yet is DEBT W85.
- **Outside a fight and a monster's action (#986, DEBT W85).** The Explore tab has an "Attack a wall" tile (`hitwall.js` `wallRows`, in `actionpanel.js` `groupRows`) for each attack record of the selected creature (at most two) with a wall in reach, outside a fight only; on the DM's and a solo screen only where the engine's dry run on a copy would take it (`ctx.canDry`), for an online player by reach alone. It arms the same aim (`mode { kind: 'attack', id }`); the engine spends nothing outside a fight. A monster's own action that is one weapon attack (`hitwall.js` `strikeOf`, read as `attacks.js` `wallStrike` reads it: first step a weapon attack roll with damage and a creature target) lights walls in the `act` aim too (`app.js` `actionAim`), and a tap beside one sends `hitWall` with `attack` set to the action's id. Checks: `hitwall.test.js`; `stonewall` goes on to a fighter outside a fight (Explore tile) and a goblin's Scimitar on the DM's screen. A monster's Explore tab has the same tile for each of its weapon actions (#990, `strikeOf`; it arms `{ kind: 'action', id }` as its Attack group does, and replaces the attack record of the same id), and `stonewall` taps one outside a fight.
- **A mouse lights the wall (#1001, DEBT W85).** While the aim is armed with walls offered, a mouse over a space lights, apart from the other offered walls, the one wall a click there would attack: the answer `wallTapped` gives a tap (`hitwall.js` `wallHovered`), kept in `mode.hoverWall` as Stone Shape's pick does and drawn in the same `hl.area`. A creature under the pointer is what a click attacks, so it lights none. The hint reads "Click to attack this wall: 10 ft north" (`hoverWords`); moving off clears it. Touch has no hover and a tap is unchanged. The smoke pass `stonewall` checks it at 1280x800 (the light, the hint, off the wall it clears, a click attacks).
- **Shove, Grapple and Strike options at a wall (#1001, DEBT W85): not offered, and right.** The SRD's Shove and Grapple (the Unarmed Strike options) target a creature, so the engine's refusal at a wall is correct by the rules, not a gap; a Cunning Strike or Brutal Strike rides on a weapon attack's hit against a creature too. `wallable` leaves them out on purpose.

### Doing a spell again (#1011, engine #1009)

Call Lightning, Sunbeam and Heat Metal give their caster a later action while the spell lasts (`again`, `rules-expansion.md`, "A spell's later action"). The client:

- **The row.** `againaim.js` (`againRows`) offers "<Spell> again" to a creature that is the `source` of an effect in `state.effects` whose spell has `again` in the content the client holds. It is in the Action screen (`time: 'action'`; first in the list, the likeliest use of the turn) or the Bonus screen (`time: 'bonus'`), and in the Cast group. It is greyed with the engine's own words (`blocked`: not your turn, the Action or Bonus Action spent) and is not offered once the effect has ended.
- **Aiming.** `aim: 'new'` at an area (Call Lightning's point, Sunbeam's line) arms the cast's own aim: the spell mode with `mode.again` set (`againMode`), so the area highlight, `toward` for a line, the range, the pinned tap and the confirm (the die, or a second tap on the point) are the cast's. `castAct` then sends `{ type: 'again', actor, effect, ...aim }` instead of `cast` (`againAct` keeps only `hex`, `toward`, `target`, `targets`; no slot, no choice). `aim: 'new'` at creatures uses the cast's target pick. `aim: 'same'` (Heat Metal) and a spell on its caster send on one tap, nothing to aim. The slot menu is not shown for a repeat (no slot is spent).
- **The words.** The `act` event with `action: 'again:<spell>'` reads "<name> uses <Spell> again." A refusal shows the engine's words in the toast, as every action does. The dice tray (`diceThrow: 'throw'`) treats `again` as a rolling action.
- **A cast that only opens the later action (`again.open`, #1019).** The engine reads no aim at such a cast, so the Cast group asks for none: the row sends `cast` at once, as a spell on its caster does, or arms only for the slot choice where there is one (`castsUnaimed`; the hint says "choose the slot, then tap the die"). It is not greyed for "nobody within range": the cast names nobody. The spell's own `target` is the later action's, so the "<Spell> again" row aims as that says (`againAim` is `'new'`: a creature in range, an area), with `mode.again` set as above.
- **A zone's move (`again.move`, Moonbeam; #1019).** The row (`aim: 'move'`, "tap where the area moves to") arms the same mode; while it is armed `zoneMove()` reads the running effect's zone from the state (`moveOf`: its point now, the feet, its area). The outline on the map (`moveEdge`) is the edge of where the point may go, `move` feet **from the area's point**, not the caster's reach; the tapped point lights the area as it would lie there (`moveHexes`, found from the height the area is at). A point the engine would refuse is drawn refused with the engine's reason in the hint and the die does not wait (`moveWhy`: there already, farther than `move` feet, no ground, and for anyone but the DM a point or any cell of the area the party has not seen, so the outline stops where the explored map does). The hint names who the area would move onto. One confirm (the die, or a second tap on the point) sends `{ type: 'again', actor, effect, hex }` (`moveAct`: the point alone). The row is not offered when the client holds no point for the zone.
- **A later action with an aim of its own (`again: { time, target, range, effects }`, engine #1022; client #1034).** The row aims by the later action's `target` and `range`, not the spell's: `againaim.js` `aimSpell(sp, true)` is the profile the engine builds for it (`laterOf`: aim, area, range, steps), and the aim code in `app.js` (`aimOf()`) reads that while `mode.again` is set. A mantle on its caster (the cast aims nothing) is thus armed for a cone, a point or a creature, as the later action says (`againAim` is `'new'`; the engine ignores `aim: 'same'` beside it). The highlight, the hint ("tap a hex to aim the 15 ft cone", "nobody within 30 ft") and the creature pick use `again.range` (`laterTargets`: the living in sight within it). For a point aim (a sphere, cylinder or a cube from a point: not a cone, a line or an Emanation) a player is offered only cells the party has explored: the reach outline drops the others and a point or area over unseen ground is refused in the hint (`laterWhy`, the engine's `pointed` rule); the DM is held to nothing. The action sent is the same `{ type: 'again', actor, effect, hex | toward | target | targets }`.
- **A second form (`again.other`, engine #1119; client #1121).** A spell whose `again` has an `other` (Dispel Evil and Good) gets two rows, "<Spell>: <words>", the words from each form's first step by kind (`formWords`: `banish` "send home", `cure` "free from enchantment"); the second arms `mode.other`, which `laterSpell`/`aimSpell`/`castsUnaimed`/`againAct` read to aim by its own target and range and to send `other: true`. Spells without `other` are unchanged.
- **Checked.** `packages/client/test/againaim.test.js` (when the row is offered, to whom, its time and aim, the action sent, the log line); the `again` smoke pass (`scripts/smoke/again.mjs`), a druid's Call Lightning then the row, a tap, a damage line, the Action spent, at 1280x800 and 390x844 with touch; since #1019 a second scenario at each size, Heat Metal's one tap in the Bonus tab and Moonbeam's move (the outline round the area, the point, the confirm, the beam at the new point and gone off on the creature it moved onto), and `packages/client/test/againaim-move.test.js` (an open cast is unaimed and its row aimed; the move's reach, refusals, outline, words and action; a player's explored-only rule against the engine's own answers). What is not done is DEBT W88.
- **A cloud's drift (#1103/#1104, DEBT T143 (7), engine #1101).** When the selected creature owns a zone whose `due` is set (Incendiary Cloud at the start of its caster's turn), the Move group's first row is "Move <spell>" (`driftaim.js`, no action spent). A tap arms it, the spaces exactly the drift's distance from the cloud and no nearer the caster are lit (`hl.range`), a tap on a lit space sends `{ type: 'moveZone', actor, effect, to, drift: true }`, a tap elsewhere keeps the aim, Esc or Cancel leaves it. The engine refuses a wrong space in its own words. The DM and solo only: `due` is withheld from a player's view. Tested in `packages/client/test/driftaim.test.js`; the smoke pass `drift` at 1280x800 and 390x844 with touch.

### The host card and the rewards form's foot (#1240; playability review PB-7 and N8 of #1225)
- **The host card.** `hostcard.js`. When a DM hosts a table (`lobby-host`), the first state of that table opens a card over the map, once: "Your table", the table code in large type with a Copy button (the clipboard, or the code selected for copying where the clipboard is refused), and "Waiting to join" with a **Let in** button for each player, which sends what the old rows sent (`T.approve(id, true)`). It follows the lobby while it is open, and says "Nobody is waiting" when it is empty. It is dismissable (the x, Close, Escape) and never opens by itself again; a reload that rejoins does not open it. The way back is where the code and the Let in rows already lived: the DM tools' table box has "Show the code and who is waiting as a card" (`#dm-host-card`). Taking players in went from 5 taps to 2 (the card opens by itself; Let in), the code from 3 to 0 (Copy is 1).
- **Place.** Same as the rest card (`quickentry.css`): fixed under the top bar, z-index 13, scrolling inside its own height; hidden while the map editor is open. A DM-only card: a player and a solo game never see it, and it holds nothing a player is not already told by the lobby messages.
- **The rewards form.** `conclusion.css`: the card was taller than its window (875 px in 542) and its buttons were at the end of the scroll. The form still scrolls inside the card, and `.cc-actions` is sticky at the card's foot, so Show to the players, No rewards and Decide later are always on screen.
- **Checks.** `hostcard.test.js`; measured at 390x844 (touch) and 1280x800 with six foes and bonus lines (buttons inside the card's window), and a hosted table with a second browser context joining and being let in from the card.

### The tap hint (#1244; follows #1224 and #1237's `tapAttack`)
- **What it says.** On a creature's own turn in a fight, with nothing armed, the hint bar (`#hint`) says which attack a tap on a foe makes: "Tap Goblin: Longsword, +7, 1d8+4". The numbers are the ones the Attacks rows show (`armed` for a weapon, so Shillelagh and Magic Weapon count; `spellStats` and `scaleSteps` for a cantrip). The attack is `tapAttack`'s own pick for that foe, so the hint and the tap cannot disagree (`tapPlan` in `flurry.js`). Nothing is shown when the action is spent or nothing reaches; the tap's toast says why, as before. A monster the DM plays has no hint (its tap picks an action).
- **Which foe.** There is no hover on a phone, so the hint never needs one: it speaks of the nearest foe the tap may attack. On a computer, a pointer over a foe makes the hint speak of that foe (`R.onHover`, only when the foe changes). The hint is a line to read, so it has no Cancel.
- **The caster's cantrip (#2202: what does the most is offered first).** When the foe is a target the engine lists for an attack cantrip the creature knows (Fire Bolt, Ray of Frost...) and its expected damage beats the weapon's, the line names the cantrip ("then the die") and the tap arms it with that foe already chosen, so one more press on the die casts it; the button beside the line names the weapon or Unarmed Strike and strikes at once. Expected damage is the dice average times the chance to hit the foe's AC when known. Within 5 ft a ranged attack, a spell's as a weapon's, is counted with Disadvantage (the chance squared); a weapon is counted for every attack the Attack action still gives (Extra Attack), with Sneak Attack's dice where it could carry them. A granted attack (Flurry of Blows) is left first. No cover is counted: the engine rolls it as it is.
- **Checks.** `flurry.test.js` (the plan for a fighter, a wizard beside a foe, with no weapon that reaches, out of range and with the action spent); measured at 390x844 (touch, the button 44 px high) and 1280x800 with a fighter and a wizard (Fire Bolt) beside a goblin; no page errors.

### The open Short Rest in the client (#1255, part 2 of #1238)

The engine's `shortRest { open: true }` keeps a rest open (`restOpen.ids`, sent to players filtered) until `closeRest`, a Long Rest, or time passing. The controls, all client:

- **DM.** The Short Rest card (`initShortRest`, `features.js`) has "Let players spend their own Hit Point Dice", ticked when a resting hero has a player and sent as `open: true`; those heroes' dice fields are off while it is ticked, the fields of heroes nobody plays stay. While a rest is open the card says who may still spend and has **Close the rest** (`closeRest`); the card redraws when a die is spent. The DM's Rest group has the same **Close the rest** row.
- **Player** (and the DM in solo, who is everyone). `hitDieRows` in `actionpanel.js` puts **Spend a Hit Die (d10 + 2)** first in the Rest group of each creature `restOpen.ids` names, with HP and dice left; one tap sends `spendHitDie`. `app.js` tells the roll in a toast; the row stays (greyed with the engine's reason at 0 dice or 0 Hit Points) and goes when the rest closes. A chip beside the token (`#rest-chip` in `#chips`, "Hit Die" on a phone) opens that creature's Rest group; it is shown only to one who controls a creature with a die to spend, not to the DM at a table, and hides under the menu, the arc and the rewards and defeat cards (CSS, `actionpanel.css`).

### The build and level-up screens for a character with several classes (#1361, DEBT C12, client)

`buildsheet.js` only; no engine change. The draft `b` keeps the first class in `class`, `level`, `subclass`, `spells` as before and the others in `also` (a list of `{ class, level, subclass?, spells }`, empty for one class). `sheet()` sends the single-class form while `also` is empty and `classes: [...]` (derive.js `classesOf`) once it has an entry, so the sheet is never flattened to its first class and no class loses its level, subclass or spells.

- **Opening** a sheet with `classes` (Edit sheet, My characters, level-up) shows a block for each class in the Who section, in the order taken: Class, Level and Subclass, the first with its old ids (`qb-class`, `qb-levelsel`, `qb-subclass`), the others ending in their number (`qb-class-2`). Saved unchanged, the sheet comes back equal. What the screen always normalises: `look` is kept as `{ color }` (the default colour where there was none), empty lists (`expertise`, `choices`, `feats`, `weapons`, a class's `spells`) are left out and `skills` is always written.
- **Add or remove a class** (Add, Edit and My characters, not a level-up): "Add a class" (`qb-add-class`) adds one at level 1; Remove (`qb-class-remove-2`) takes one out with its spells, its choices and the feats of its places. A class in Edit sheet is not changed for another (remove it and add it).
- **Level up** asks first which class takes the level (`qb-take`: a chip for each class, "Fighter 4 to 5", and "A new class" with a list of the classes the character does not have). The levels of the other classes stay; a new class starts at level 1, its choices (subclass at level 3, spells of its own list, skills a class taken later gives, feats at its class levels) come from the sections below as for a single class. A single-class hero that takes a new class turns into the `classes` form. Which class may be added is `validate`'s word (13 in the primary ability of every class); its sentence is shown under the list (`qb-take-why`) and in the problems above Save, and Save is off until it holds.
- **Spells** (#1365): every class that casts has a block of its own, one under the other (`qb-spells-<class id>`, with its counts in `qb-spell-counts-<class id>`): its own list, its own cantrip and prepared limits by its own level (as `validate` counts them). A character with one casting class has the one block, `qb-spells`, as before. The slots are the engine's: the one set `derive` works out from the combined levels, said once above the blocks (`qb-spell-slots`). A class that does not cast has no block.
- **Numbers shown are `derive`'s:** the Hit Point Dice (`4d10 + 4d6`, from the record's `hitDice`) in the live sheet and in what the level brings, Hit Points, spell slots, the multiclass armour and weapon training (read from each later class's `multiclass` entry, as `derive` reads it).
- **Phone:** the section that holds `qb-take` gets a taller body (`min(300px, 42vh)`) and the list scrolls, so the question and the engine's sentence are on the screen without opening anything.
- **Order of the classes** (#1365). A sheet with more than one class has **Move up** and **Move down** under each class's boxes (`qb-class-up-2`, `qb-class-down-1`; buttons, 44 px, no dragging: touch first) in Add, Edit and My characters. A line under the name (`qb-order-note`) says in plain words that the first class is the one the character started with, so its saving throws and its starting proficiencies are the character's, and that a class after it gives only its multiclass training; a status line (`qb-order-moved`) says what a move did. The screen swaps the entries and keeps each class's level, subclass and spells; the skills stay ticked. What the new order means is the engine's word: `validate` counts the skills again by the new first class (a Rogue first chooses 4 from its list) and its sentence shows above Save, which stays off until it holds. **At a level-up** the order is not offered and the line says the classes stay as taken, a new one at the end; the engine refuses a sheet that changes it ("Levelling up keeps X's classes in the order taken").
- **Skills from a later class** (#1365). A class taken later that gives a skill (`multiclass.skills` in the class's pack entry: Bard any skill, Ranger and Rogue one from the class's own list, as the SRD's table of what a class gives when taken later says) has its own group of chips under Skills, built from the pack's `skills.from` (nothing copied into the client): "Rogue list, taken later, 0 of 1". The first class has its group (`qb-skills-class`, ids `qb-skill-<skill>` as before), a later class `qb-skills-c<place>` (ids `qb-skill-c<place>-<skill>`), and a feature's "any skill" its own (`qb-skills-any`). Each group holds only its own number of picks; a skill on two lists stands where it was ticked and shows off in the other. A sheet that was made elsewhere has its picks placed by matching them to the groups with room; one no group has room for is listed under "Other skills on the sheet" and `validate` says what is wrong. The engine counts only the first class's list (`derive.js`, "N of its skills must come from the ... list"); the lists of later classes are the screen's, from the same data. A character with no later class that gives a skill sees the one list it always had.
- **Phone:** a section that holds a class's boxes, the spell blocks or the skill groups of a multiclass hero is given the same taller body as the level question (`min(300px, 42vh)`).
- **Left:** a sheet's class cannot be exchanged for another in Edit sheet (remove it and add it). Checked by `SMOKE_ONLY=levelup` (a two-class sheet opened and saved unchanged, a level in the second class, a second class added to a single-class hero with the Rogue's own skills offered, a class refused in the engine's words, a two-class sheet reordered and saved with the engine's words on the way, the order not offered at a level-up and refused by the engine when sent, a three-class sheet with two spell blocks), at 1280x800 and 390x844 with touch.

### The level card (#1250)
- `levelup.js` (`initLevelCard`). When a creature the viewer controls (any party creature, for the DM and solo) has the XP for its next level and is not in a fight, a small card at the top of the map stays until used or dismissed, wherever the XP came from: **Level up** in one tap (44 px), or the reason in words for a player, who sees only their own creatures. The x puts it away for that character and that level; the next level asks again. It gives way to the drawer, the menus, the rewards card, the host card and the build screen (CSS and a class check).
- Why the playtest saw a log line: in solo, **Done** on the rewards form sends `publish` and sets `doneSolo`, so the published card (which carries the level-up line) is never drawn; the character-card chip only shows for the selected hero. The `levelReady` event was left to the Log.

### #1249 build note: finding a spell
The Cast list (`spellsPane` in `actionpanel.js`: the one list behind the turn screen's Cast group and the Spells tab) has a name filter above it when the creature has more than 8 rows (`FIND_MIN`), or while text is typed in it. It matches by case-insensitive substring before Ready is cut out, so the Ready group stays first. The input is built once and never focused by the code, so a phone's keyboard stays shut until the player taps it. A caster whose `untrainedGear` bars every spell gets one line naming the gear at the top of the list, and in a fight the Cast group stays (greyed rows are otherwise left out) so the line has a place.

### Heroic Inspiration (#1309, part 1)
A party creature that has Heroic Inspiration shows a small star: a "★ Inspired" fact on its sheet, a tag on its row in Turns, and a tag on its line of the rewards card. The DM gives or takes it (`inspire`) from a star button on the Turns row (on a phone, under Edit with the other row controls), a "Give/Take Heroic Inspiration" button on the sheet, and a button on each character's line of the rewards form. Players are sent a party creature's only; a foe's is never told. Spending it (rerolling a die) is the DM's until part 2 (DEBT T170).

**Refresh from stat block (#613).** On a monster's sheet, for the DM: a "Stat block" section with a "Refresh from stat block" button, the same place and ids as a character's "Refresh from sheet" (`#sheet-refresh`, `#sheet-refresh-note`; `refresh.js`). The note is the engine's refusal on a copy (no stat block, made by a spell, in a form, a lowered score, no room), else what the button does; the toast says "<name> was made again from its stat block.". The event is the DM's alone, so players see nothing. Checked in the smoke pass `grapple` at 1280x800 and 390x844 with touch.

### Naming Earthquake's fissures (#1408, engine #1403)
`fissureaim.js`. A spell whose zone says `fissures: true` (Earthquake) is aimed as any area is: the first tap puts the circle's centre down. Then the hint bar becomes the fissure step: the circle is shaded, the cells of its edge are outlined (the rules package's own `onEdge`, on the circle as `areaHexes` lays it; to a player only ground the party has explored, as the engine asks it), and the hint says "fissure 1 of up to 6". A tap on one edge cell starts a fissure (the same cell again takes it back), a tap on another ends it, and the 10-foot band the engine would open between them (`fissureBand`) is lit. **Undo last** takes back a start waiting for its end, else the last whole fissure; **Done** (the hint bar's go button, or the centre tapped again, or the die) sends the cast with `fissures` (whole fissures only); **Skip** sends it with none; **Cancel** leaves the aim as for any other. Once a fissure is begun a tap that is no edge cell only says so and does not move the centre; before that a tap off the edge moves the centre as before. The engine's refusals (`namedFissures`) are shown in its words on the hint bar and the band is drawn red; a refused cast's message is shown as for any cast. Undo last and Skip are two buttons made by `mountFissureBar` and put in the hint bar before Done (44 px on a touch screen). A monster's or the DM's cast without the step is unchanged: the field is sent only from this screen. Tests: `packages/client/test/fissureaim.test.js`; smoke pass `fissures` (1280x800 and 390x844 with touch: two fissures named, Undo last, Done opens trenches at the turn's end; Skip opens none; Cancel).


### A hero released or claimed while a question waits (#1591, DEBT T278 (1))
A question that waits (`pending`) keeps the action and the `ctx` (role and user) of whoever sent it, and the answer runs the action again as that person. So who controls the creature must not change under it. `release` (`engine/dm.js`, `questionOn` in `reactions.js`) therefore refuses, with "Answer the waiting question first, or undo." (no creature named: who a question is about may be unknown to the player): a **player's** release of a hero the question is about, whether its action waits (its `actor`, a companion's master, a controlled mount's rider) or it is the one asked; and the **DM's** release of a hero whose action a *player* sent. The DM's release of a hero that is only asked is allowed: the question is then the DM's, as an unclaimed hero's is (#1527), the number it was asked under is kept, and the DM's answer runs the sender's action as the sender. The DM's release of a hero whose action a player sent is refused because the other way, running the player's action as the DM, takes every `ctx.role === 'dm'` branch of its handler and skips the translation of a player's ids (a player's dismount at 0 Hit Points is refused, the DM's lifts it): it could do more than the player could. The DM's `claim` that gives an owned hero to another player, or to nobody, is a release and is refused the same way. The DM answers (or undoes) and then releases. The client shows the refusal's words; nothing else changes on screen. The other way round, a hero claimed while the DM's question about it waits, needs no change: the question reaches the new player at once (`viewPrompt` reads `ownerOf` live) under its own number, and the DM may still answer. A player who leaves while their own action waits is not released at once (`leave` sends a DM release with `gone: true`): the release is refused for the hero, and `release` hands the DM a `manual` note with `partial` instead (a to-do card and a timeline entry, never sent to players), and the server releases the hero when the question is answered or undone (DEBT T329, T330).

**An undo of the answer (#1600, DEBT T330).** A release is never undone, so after the DM answers and the server releases the hero, an undo of the answer puts the question back on a hero nobody owns. Three ways were weighed. Remembering the question's sender on the hero when it is released, so that undo could give it back, needs a new field in the state and an undo of a release, which `history.js` forbids. Re-running the action as the DM was built first and refused in review: it changes outcomes, not only checks (summon placement judges the real map for the DM and what players are sent for a player, an `again` area move leaves out creatures on unsent surfaces only for a player, `rollPath` and `moveZone` the same), and it skips the translation of a player's ids. The third was taken: when the DM answers and the sender no longer controls the creature the action is for, the action runs again **as the sender** (`pending.ctx` is untouched: role, user, translation of ids, every player branch), and only the ownership check in `control` (`engine/shared.js`) is let by, for that one creature. `react` (`engine.js`) sets `ctx.standIn` = that creature's id for the one re-run, and nowhere else: `apply` drops a `standIn` that comes in from outside, and the server builds a ctx of role and user only, so no client can send it. It happens only when the DM answers, the action was a player's, and the sender neither owns the creature (`actor`, or `id` as `questionOn` reads it) nor rides the mount it steers; a player's answer is refused as before (\"isn't yours to control\"), and so is every other check `control` makes (a command lock, a banished creature). If the re-run asks again, the question is still the sender's, and the DM answers it the same way.

**The leave note and an undo (#1606, DEBT T340).** The note a seat's leave makes while its action waits (the to-do card above) comes from `release`, which is never undone, so it is in no undo step; an undo of an older step that changed the tray put `todo` back whole, as it was before that step, and the card went with it. Two ways were weighed: making the note a step of its own, which needs `release` to be undoable (it is the table server's lobby action and `LOBBY` in `history.js` keeps it out, for the reasons in T330), and putting the tray back by card, which was taken. A step's change to `todo` is one op `{ p: ['todo'], k: { from, to } }` instead of a diff of its keys: `from` is the numbers of the cards the step left, `to` the tray as it was. Undone (and redone, whose op `flip` builds the same way from what happened), the cards whose numbers are in `from` are replaced by `to`'s; a card the step does not know, made since by an action outside history, stays, after them, and the counter `n` is not set below a card that stays, so no number is used twice. Where no such card exists the result is exactly `to`, or no `todo` key where there was none, so undo, redo and a replay give the same game as before and the byte-for-byte tests hold. The op is kept in a dumped history (`isStep` accepts it only on `todo`, with whole numbers in `from`); a step dumped by an older build holds the plain diff and still undoes as it did. A rewind to a pin is covered below (#1607, DEBT T346).

**A rewind and the tray (#1607, DEBT T346).** A rewind to a pin (`rewind` in `history.js`) puts the whole state back, so the pin's tray replaced the table's and a note made since the pin by an action outside history (the leave note) went with the cards the history made. It is now carried across, as the owners are. `createHistory` keeps `tray`, the numbers of the cards as of the last time it saw the state (`record`, `undo`, `redo`, `rewind`), and `outside`, the cards it has found made since by something else: any card in the tray now whose number is not among `tray`. A rewind puts the pin's tray back and the outside cards after its cards (the same `mergeTray` an undo uses: a card whose number a pinned card has is renumbered above every number, and the counter `n` is set above all); the cards the history made since the pin go, as before. An undo or redo reads a card it puts back as outside again when its words are those of an outside card that was in the tray (whatever its number), so a rewind, its undo and its redo keep the note and a second rewind still finds it; this reading is by words only, so a history card with the same words as an outside card can be read as outside (T347). A note made before the pin is in the pin's tray already: the card the pin holds under the same number with the same words is not carried a second time (it stays outside), and only a different card on that number is renumbered. The rewind is one undoable step as before, its change to `todo` is the same `k` op, and where no outside card exists it is byte for byte what it was; an undo of the rewind keeps a card made outside after it. The reading is kept in a dump as `todo: { tray, outside }`; a dump without it (older, or damaged) reads none, and a rewind from it replaces the tray whole as it did (T347).

**Who made a card, exactly (#1668, DEBT T347).** The reading above inferred a card's maker from its number and its words, which fails where a number is given again after an undo or two cards say the same. It is now a share kept for each card: `h`, how much of the card's count the history's own steps made (a card a step made has all of it; a card made outside has none; a note made again counts on the share only when a step made it again). `createHistory` keeps the share of every card in the tray now (`reg`, by the card's number and words), writes it on the cards of the tray a step keeps (the `to` of its `k` op) and of a pin, and reads it back off them when the card goes back into the state, so it goes with the card through Done, an undo, a redo, a renumbering and a rewind. The state itself holds no mark: a game played with a history reaches the same state as a replay without one (`companions-brain-history.test.js`), the tray is still not in a player's view, and no `VERSION` is raised. A rewind carries each card's outside share: a card the pin does not hold comes back with a count of its outside share (the history's share is left behind); a card the pin holds (the same number and words) stays as pinned, and only an outside count made since the pin is added to it, so a note made before the pin and again after it is one card. A card that carries no share is read by number as before: a history dumped before this, a step it holds, and a history that never read the tray (which carries no card, T347 (3)). Open: T381 (an undo of a step that counted on an outside card loses outside counts made since), T382. Tests: `packages/rules/test/history-outside-cards.test.js`.

### Wake a friend (#1614, DEBT T354)
`shakeRows` in `actionpanel.js`: a row "Wake <name>" for each ally within the table's sight that has a live part whose ending says `shake` (`durations.js` `shakeParts`, read from the effects the client holds, so a creature a player cannot see is never offered). It sends `{ type: 'use', actor, shake: id }` (`engine/features.js` `shakeAwake`). It sits in the **Heal** group, right after Stabilize: the same errand (a friend who cannot act for themselves, brought round by someone beside them), in the group a hand opens for it; Use holds objects. In a fight it carries the Action chip and is greyed with the engine's own words when it is not the shaker's turn, the Action is spent, or the shaker is Incapacitated; at more than 5 feet or behind a wall it is greyed with that reason, in or out of a fight (outside one it costs no time). The history reads "<name> shook <name> awake" (`history.js`; players are told it only when both are creatures they know of), and the log line for the `std` event reads "<name> shakes a creature awake." (`logview.js` `stdLine`). The AI still does not shake (T354's engine half, left as T356).

### A tap that picks a creature for a feature (#1658, DEBT T352)
`foeUnderTap` (`app.js`) asks the rules package which creatures a class feature may be aimed at: `targetsFor(S, e, { feature, mode })` (`engine/world.js`), with `mode.extra.mode` for a feature that has modes, and `valid` is `ids.includes(x)` as for an attack. The list is made by the checks the `feature` action makes of its target (`aimFeature` and `poolAim`, which the handler in `engine/features.js` also calls): reach or range, a wall or total cover, an Antilife Shell for a reach of 5 feet or less, the dead and a creature merged with stone, one the actor must hold, and in a fight only a creature in it. So a foe met first along the ray that the engine would refuse is passed over for the next, and the client has no reach check of its own. A creature the party does not know of is not in the view the client holds, so it never changes which creature a tap picks.

### A tap on a friend with an attack armed asks first (#1659, DEBT T323 (2))
`friendGate` (`app.js`): a tap that would send an `attack` or an `act` at a creature that is not hostile to the attacker (`needsConfirm` in `pickui.js`, pure) does not send. The hint bar says "<name> is not your enemy. Attack them anyway?" with two buttons, "Attack <name>" (the hint bar's go button, 44 px) and Cancel; a second tap on the same creature also sends. Esc, Cancel or a tap elsewhere takes the question back (`setMode` clears it). A foe is sent at once, as before. Spells, features and areas are not gated (a spell's aim hint already says "(a friend)"). The engine does not change. Smoke: `castaims` taps a friend with an attack armed and Cancels.

**Extra Attack keeps the aim (#2161).** An update puts an armed aim down, but a weapon the player or DM armed is taken up again while the Attack action, once begun, has an attack it allows (`stillArmed` in `flurry.js`), after any question in between (Divine Smite, Shield) is answered; a new choice, another creature or another turn wins. A Grapple or Shove stays what it was; a choice made for one strike (Brutal, Cunning) is not carried over. The hint bar says "1 attack left", also before the tap line when nothing is armed. A zone that spares the caster's side (Spirit Guardians) no longer says it catches them (`unspared` in `castaims.js`).

**Aim clear of friends (#1771, #1864).** A harmful area aimed as a plain shape (a Sphere, a Cone, a Cube) that would catch a creature that is no foe of the caster says who is a friend and names a hex that would catch a foe and no friend, outlined on the map; if none is found it says "no hex in reach catches a foe and spares them" (`friendWords` in `castaims.js`). The search is for hexes near a foe: as far from each foe as the area reaches (a Sphere's radius, a Cube set at a spot by its side, plus the width of a Large foe's body; two for a Cone, Line or Cube from Self, which are aimed by direction), ring by ring so that a cut takes the farthest, and the engine's own `aimArea` is asked about at most `AIM_CAP` (240) spots for one state of the table (`clearAim`: kept for the state, the caster and the spell, so pointer moves ask nothing; an update asks again). Measured on a 61-hex-wide meadow, a made-up melee of 5 against 8: foes close together 109 spots, about 3 ms; spread out, 458 spots uncapped, about 13 to 19 ms, and 240 capped, about 6 ms (desktop; allow five times that on a phone). When the cap cut the search and nothing was found, the words are "none found among the hexes nearest the foes", not "no hex in reach". The hint bar's go button then reads "Aim clear of friends (N foes)" (44 px, before Cancel, reachable by Tab like the bar's other buttons): it moves the aim to the outlined hex and marks it, as a tap on that hex does, and never casts; the die casts. Like the walk (#1856) it keeps nothing: each update draws the bar again from the new state, and a press that finds the bar drawn for an older state, mode or creature only draws it again. Only the creatures the viewer is sent count. A spell that spares friends by itself (Careful Spell, Sculpt Spells) is not told it cannot: the words stay a suggestion. Not done: the walk that would make a clear aim possible; a Cone's search by angle (the spots beside each foe stand for the ways to it, so "no hex in reach" for a cone is a claim about those). Smoke: `castaims` (button, aim moved, nothing cast, then the cast, at desktop and phone size).

**Short words on a phone (#1879).** The bar with the button was 145 px at 390 wide (207 px in Large text) and covered the top of the map. The line no longer says what the button says: it names who is caught and who is a friend, then only where the outlined hex is ("Pip is a friend. Outlined: east, 50 ft. Tap the die to cast here"; the "Aimed: tap another hex to move it, or tap the die" before it is left out when these words carry the die). The foes the hex would catch, and where, are the button's accessible name (`aimClearFull`: "Aim clear of friends (1 foe): east, 50 ft would catch Gorm and no friend"). Where no hex is found, or the search was cut, the words are as before. Measured at 390x844 with touch: 145 px to 101 px, Large text 207 px to 151 px; desktop 84 px to 56 px. The smoke pass `castaims` fails above 105 px at the normal size.

**Walk to a clear aim (#1869, left over from #1864).** The aim clear of friends is looked for from where the caster stands. For a shape aimed from the caster (a Cone, a Line, a Cube from Self) none exists there for 65 to 86% of casters with Cone of Cold and 55 to 84% with Burning Hands (measured 16 Dec); after a walk within their speed one exists for all of them. When the shape is aimed from the caster, the aim catches a friend, no hex from here spares them, the search from here was not cut, and the caster has movement left, the line adds the shortest walk that gives one: "Pip is a friend. Walking catches Ghoul 2 and no friend. Or tap another hex" (the distance is on the button; #1879) (`chooseAimWalk`, `aimWalkWords` in `castaims.js`; the choice is `chooseWalk` of `walkup.js`, the cheapest place first, then fewest Opportunity Attacks, then by key). The hint bar's button reads "Walk 15 ft" (44 px, in the place of the aim button, which has no hex to offer): the first press lights the path and the place and says "Lit hex: it catches Ghoul 2 and no friend", with the Opportunity Attack question as any move asks it; the next press walks (`walkGo`). It is the walk offer of #1856: one walk is shown at a time (`walkShow`), a tap on the map puts it away, and one place (`rearmWalk`, by `rearmStep`) arms again after the walk's own result, not on an earlier update: the spell is aimed at the hex found and marked, as a tap on it does, and never cast; the die casts. Not offered with no movement left, for a spell aimed at a place already in reach (a Sphere nearly always has a clear hex there), for a creature the viewer does not play, or while a question waits.
The search is dear (every place the caster can walk to, times the spots from it), so it is counted in engine calls, not time, and is the same for everyone who is sent the same state: places nearest first, from each the spots beside the foes within the shape's length (at most `WALK_SPOTS`, 30), stopping at the first cost that has a place; at most `WALK_CALLS` (300) calls of `aimArea` for one refresh, kept for the state, the caster and the spell in `walkMemo` beside the walk to a foe (so pointer moves ask nothing; an update asks again). A search that ran out of calls, or cut the spots of a place, says nothing about the walk (not "none"); one that went through every place says "no hex in reach catches a foe and spares them, nor one within a walk this turn". Measured on the cliff keep (the ground floor of the 8-level map, 142 objects), 300 random casters with 3 to 6 ghouls, each with a friend in its way: 53% to 91% have no clear hex from here, and 98% to 99% of those get a walk offered (a budget of 150 would leave 14% with nothing); a refresh asks the engine 90 to 120 times at the median, 210 to 270 at the 90th percentile and 300 at the most, which is 3 to 12 ms at the median, 7 to 28 ms at the 90th percentile and 30 to 90 ms at the most on a desktop (allow five times that on a phone: up to half a second, once for a state, then nothing). Only the creatures the viewer is sent count: a hidden foe changes nothing (the unit test asks of the players' views with and without one and gets the same answer). Smoke: `castaims` (the offer, the lit path, the walk, the aim, then the cast, at desktop and phone size).
**The walk to a clear aim goes on (#1882, left over from #1869 and #1874).** Measured in Node (16 Dec) on the starter valley and the cliff keep, a caster among 3 to 7 others (friends near the foes, then friends anywhere), no clear hex from here, 500 tries each: the search of 300 engine calls gave up (`gaveUp`) in 0 to 1 of 100 with the friends scattered on the valley, 29 of 96 with Cone of Cold on the keep with friends beside the foes, 11 of 89 with Burning Hands and 11 of 45 with Lightning Bolt; a longer search (20000 calls, 200 spots a place) found a walk in 90% or more of those. Before, such a plan was kept for the whole state of the table and the hint said nothing of a walk. Now `chooseAimWalk` keeps what it settled in a memo (`newAimWalkMemo`: the places that give a clear aim and those that do not) and says `more` when the call budget stopped it; `aimWalkFor` does not keep that plan, and draws the bar again after `WALK_WAIT_MS` to take the search up, up to `WALK_TRIES` times, each step within `WALK_CALLS` and so no longer than the first (longest measured step 117 ms on the keep, as before). A place the budget cut short is asked again whole at the next step, so a best aim is never chosen from some of its spots; a cut of the spots (`WALK_SPOTS`) still says nothing and is not retried. The last step's plan is kept.

**The walk to a foe, on the DM's desk and on a slow machine (#1874, left over from #1856).** Found in the replay KT21 (16 Dec): the DM, driving a paladin a player holds, with the Greataxe armed from the Attacks list and an Ogre 20 ft off in the open, was told "Ogre 1 is 20 ft away, and it reaches 5 ft" and never offered the walk; the phone was. Two causes, one of them the seat. (1) `walkAtk` asked `tapsFoes`, the rule of #1227 that keeps a DM's bare tap from attacking for a hero another player holds; an armed attack is the DM's own aim (the lit foes, the tap on one and the lit wall already worked for the DM), so the walk now asks only that the hero is the viewer's to move (`walkOk`) and that it is its turn. (2) The search of a refresh has a budget (`walkBudget`, 120 ms) and `moveOptions` is not cut by it: cold, on this slow runner's Node, `moveOptions` of the cliff keep's paladin took 76 to 102 ms (4 to 20 warm), the engine's refusal on a copy of the 335 KB state 8 ms (a clone of 3 to 10 ms), and the first probe that succeeds (a whole attack on a copy, dice and events) about 45 ms: 130 to 190 ms before the first answer, more than the 120 ms of the budget, so the first try can run out before it asks once (a browser is slower than that Node, a laptop's faster; the browser's own parts were not timed). A try the clock cut short was retried three times at 60 ms with the same 120 ms, forgetting what it had asked. Now (`planWalk`, `walkBudgetMs`, `walkTakeUp` in `walkup.js`) the engine's answers for a state of the table are kept in `walkMemo.asked` (a try goes on where the last stopped), each try has twice the time of the one before (120, 240, 480, 800 ms at most) and up to ten are made 60 ms apart, by themselves, so the offer comes without another update. Until it does the bar says "Looking for a way to Ogre 1" (`lookingWords`), a tap on the foe says it too ("Tap again in a moment") and neither says "out of reach" or that there is no way; only a search that went through every place says "cannot be reached this turn". The words for a marked foe follow the last thing used (`byFinger`, from the last `pointerdown` or `keydown`; with none, a coarse pointer is a finger): "Tap it, or press Walk, to see the walk (15 ft). Tap again to walk" for a finger, "Enter shows the walk (15 ft), Enter again walks" for keys, and likewise "Tap it to take it", "A tap would say: ..." in `markWords` (`targetkeys.js`). Smoke: `walkup` (a hosted table: the DM's desk, slowed to a sixth of its speed, drives the hero the phone holds and is offered the walk, then shown it, nothing sent). Not done: the walk to a clear aim (#1869) has its own budget of engine calls and is not retried by this.
**A name and a bar are part of the creature for a tap (#1881).** Found by the survey of 16 Dec (KT19 finding 3, KT20 finding 4): at a low tilt a tap on a foe's name or Hit Point bar hit nothing (4 of 6 on a phone and on a desk) or the foe standing behind it (2 of 6), because the pick is a ray against a cylinder and the label floats over the ground behind the creature. The rule (pure, `tilepick.js`): a label that is drawn counts as part of its creature, at that creature's distance from the eye. `namesUnder` lists the creatures whose drawn label (the name where it kept its name, the bar, the breath bar and the marks, a finger's 4 px round each) is under the tap, nearest first; `nameOrBody` takes the nearest one where the ray met no body, and where it met another creature's body only when the tap is inside the label itself (not its margin) and that creature stands nearer the eye than the body; `takeName` makes the hit that creature's (`along` is it alone, the ground the tap fell on stays `ground`). Where a body is nearer, or a tie, nothing changes. The renderer measures the boxes after `keepNames` has judged the names (`a.boxes` in `#labels`: a name that gave way, a bar not shown, a label not drawn, a creature that is hidden from the viewer, dead, merged with stone, lifted by the ceiling or still fading in has none) and reports `named` and `far` with the tap (`#tapped`, for a lift of the finger and for the dimmed map's `tapAt`). The labels still take no pointer events: a drag or a pinch that starts on one reaches the map. The app (`namesWanted`) takes a name only where a creature is what the tap is for: an attack, an action, a spell or a feature aimed at one creature (`tapSide`, a spell whose aim is a creature and not a destination, a direction, a wall, an object, a portal or a glyph) and the choice of who to follow; in a move, with nothing armed, in every area, place or destination aim, a tap on a name is a tap on the ground it is drawn over, as it was. It runs before `foeUnderTap`, so the foe-first rules of #1387, #1823 and #1842 apply to a creature chosen by its name as to one chosen by its body. Measured on the survey's heap (six foes round a hero, pitch 0.55, 390x844 and 1280x800, taps at the middle of each name and bar, the same layout asked with and without the rule, `/tmp/tap1/measure2.mjs`): see the pull request's table. The cost: where a nearer creature's name is drawn over a farther one's body, a tap there is the nearer creature's (one or two of six head taps in a heap). Not done: a name under the finger in a plain move (a tap on a name there is still the ground; the survey asked about an armed attack and a chosen target only); hover (a mouse over a name does not light its creature). Tests: `name-tap.test.js`; smoke: `nametap` (a tap on a foe's name and bar chooses it, over another's body the nearer is chosen, a tap on the ground under a name moves, a drag that starts on a name pans, a bow attacks, at 390x844 with touch and 1280x800).

**A tap a name took is asked first where it could have been another's (#1884).** Found in the replay KT24 (17 Dec): in a crowd with Large text, one foe's name lay over another foe's body and two of five taps meant for a body went to the nearer creature whose name was drawn there; a weapon attack goes on the tap itself, so the Action was spent on the wrong foe. The rule (pure, `tilepick.js` `nameDoubt`): a tap is in doubt where `takeName` takes it for one creature and another creature the tap could be for is also one the armed action may be aimed at now (`targetsFor`: in reach, no wall between, a foe for an attack or an action): the body the ray met, when a name took the tap from it, or, where no body was met, another creature's label under the tap (the margin of one name against another's, or two names over each other; a margin counts only where margins count at all, not beside a lit wall). Where body and name agree, the body is nearer, only the margin of a name is on a body, only one of the two can be aimed at, or no other label is under a name over bare ground, nothing changes: one tap attacks. The first tap in doubt sends nothing. It asks through the question a friend's tap asks (`friendAsk`, the hint bar's two buttons, a tap elsewhere or Cancel takes it back, the same creature tapped again goes) and marks the creature it is taken for with the ring of the V key's mark (`keyMark`, so Enter takes it too). The words (`hints.js` `doubtWords`) fit two lines at 390 wide, with Large text, for two long names (a first try that said the name twice took three): "Attack Gargoyle 2, not Imp 1? Tap again." for a finger; for a mouse "Click again, or press Enter." in its place; a feature or an action says what it does ("Use Shove on Ogre, not Imp?"). The button says "Attack Gargoyle 2". It is asked for an attack, an action and a feature aimed at one creature, all of which go on the tap; a spell marks first and the die casts, and the choice of who to follow is cheap, so both keep their way. Tests: `name-doubt.test.js`; smoke: `nametap` (a tap on a name over another's body sends nothing, marks and asks; a tap on bare ground takes it back; the same tap twice attacks; a tap on a body clear of every name, and on a name with nothing under it, attack at once, at 390x844 with touch and 1280x800).

**An armed aim is put away only by Cancel, Escape and the chip's second tap (#1897).** Traced on 17 Dec on a phone (390x844, touch, Normal text) at the saved table of the Warden's fight (KT25), Zaarth with Dagger (thrown) armed, seven foes close together, most of them flying: a tap that ended up only selecting a foe put the armed attack away without a word (the selection moved to the foe, whose turn line has no weapons; the hint bar went; the toast said only "Selected Animated Flying Sword 1."), and the cause was the "up 5 ft" tag of a flying foe, a button drawn over its name and its bar that took their taps and selected the creature (`render-three.js`: the tag is the one part of a label with pointer events). Six foes, one touch each, the same layout, before: body 4 meant, 2 only selected; name 0 meant, 1 other foe, 5 only selected; bar 0 meant, 1 other, 5 only selected; tag 0 attacked, all 4 drawn only selected (two foes' tags were not drawn). After, the same table: body 4 meant, 2 other (the tag of another foe lay over the point), 0 only selected; name 4 meant, 2 other (one under another foe's tag, one the raw pick of a crowd as before), 0 only selected; bar the same; tag 4 meant, 0 other, 0 only selected. (`/tmp/playtest/t1897`, the trace scripts of the KT25 follow-up with a tag column.) The rule (pure, `armedtap.js` `armedTap`): while an aim is armed (an attack, an action, a spell, a feature, a follow, an area, a destination), a tap on any part of a creature, body, name, bar, mark or tag, is a tap on that creature, as its body is: aimed at it where the armed action may be (#1881's rule for which creatures, #1884's question where it is in doubt between two), and where it may not, the engine's reason said (out of reach, a wall between, a friend asks first) with the aim still armed. A tap on no creature (the ground, a spell or a feature aimed at one creature, a follow) says what to tap and leaves the aim armed too: "No creature there. Tap one for Bless, or Cancel." (it put the spell or feature away before). The tag has to be routed: it takes the touch before the map does, so the renderer says which tag and with which pointer (`hextable-height-tag`) and the app (`tagTap`, `tagHit`) takes it for a tap on the creature with the creature's own hit. **The tag is asked first where it is in doubt:** the tag lies over a name, a bar and often another foe's body, and a weapon goes on the tap, so a first version sent the attack at once to the foe whose tag it was, where the point was also on another (2 of the 6 taps on a body, a name or a bar of the replay's table went to another foe without a word). Now the app asks the renderer what lies at the tag's point without the tag (`hitAt`, the hit a tap there would report) and `tilepick.js` `tagDoubt` says, as `nameDoubt` does, whether the point is also on a body or a label of another creature the armed action may be aimed at now; if it is, #1884's question is asked in the same words and with the same second tap ("Attack X, not Y? Tap again.", a mouse "Click again, or press Enter.", the creature marked, a tap elsewhere or Cancel takes it back); no doubt, no question. A spell marks first and is not asked. The table of the replay's six foes after that (one touch each, 24 touches, two tags not drawn): attacked as meant at once, asked first, another foe without asking, only selected: body 4 / 2 / 0 / 0; name 3 / 2 / 1 / 0; bar 1 / 4 / 1 / 0; tag 2 / 2 / 0 / 0 (two not drawn). The two taps that still go to another foe without a question are the Archmage's name and bar: a nearer foe's body is under them, and `takeName`'s own rule (#1881, #1884: where a body is nearer, nothing changes) takes it; they went to that foe before this change too, and are left as they are here (docs/DEBT.md is outside this issue's files; the lead may list them). **Which taps still select:** with nothing armed, a body selects as it did; the hero's own tag is the way to the column of heights, armed or not (it puts the aim away: a deliberate choice of another control); the tag of another creature with nothing armed, in the column's own mode or in a DM's placing mode (spawn, place, encounter, party) is what it was (selects, and opens the column of a creature the viewer moves); the DM's Creature list, a symbol on the arc, the Turns list and a turn change select as before (they are not taps on the map; the way back below brings the aim back). Not changed: a leap and a roll put themselves away on any tap on a space, as they did. **The way back:** if the selection does leave the hero whose turn it is on a phone (`select` keeps the aim it takes away, `lostAim`, for that turn only), the turn line's one control, `#turn-go`, which was the DM's "Go to active" (#1802), reads "Back to Zaarth" for a player whose hero is up and not selected, with the lost aim's name on a second line ("Dagger (thrown)"), and one tap selects the hero, looks at it and arms the same attack, spell or feature again with nothing chosen (`goToActive`). It is a thumb high (44 px) and takes no room when the hero is selected. Tests: `armedtap.test.js` (armed x part touched x may be aimed at or not, the tag's hit, `tagDoubt`, the app's source for the rest); smoke: `nametap` (foes 5 ft up, the bow armed, a tap on a flier's tag attacks it and Ria stays selected; a tag over another foe asks first and the same tap again attacks; Magic Missile armed, the tag chooses it and a tap on bare ground leaves the spell armed; a selection that leaves Ria is one tap from "Back to Ria, Magic Missile", at 390x844 with touch, with Large text and at 1280x800). Not done: a leap's and a roll's aims, the DM's placing modes, the phone's other ways to select a creature while armed (the arc and the Turns list put the aim away as they did; the way back brings it).

**Three small things from the replay KT25 (#1900).** (1) The card the "End form" chip opens (Wild Shape, #1878) has "Leave the form" as its main (gold) button and "Change form" as the plain one beside it, because the chip is the player's wish to leave; reached any other way (the Features row, the sheet's Use) the card is as it was, "Change form" main (`formbuttons.js`, the chip's `leave` flag passed through `openFeature`). Out of a form there is one button. (2) A tide's toast ("The water rises 5 ft.", #1887) stays 4.5 s, as the game's refusals do, no longer 3.2 s; the player's log already took the same line (`describe` makes it for a player as for the DM: `{ type: 'water', by }` is all a player is sent, and the words are nothing beyond it: no tide, level or place), and `replay1900.test.js` pins it. (3) The engine's refusal "Sanator can't see Ventus: Healing Word needs a creature the caster can see." stays the engine's words, in the aim's toast and in a refused cast, and `sightwords.js` adds what would do from the player's own sheet and view only: "Cure Wounds works by touch." for a healing spell of hers whose range is touch and that does not need sight (her `spells`, never one she does not have), else "Bring a light." where the table's sight rule is light and she is not Blinded; nothing where neither holds. Not done: an item that heals by touch (the sheet's items are not read), and a target list that offers a creature the engine refuses for sight: `targetsFor` already leaves such a creature out for a spell that needs sight, so the aim's list never offers one, and the refusal is reached by a tap on the creature. Tests: `replay1900.test.js`; smoke: `classfeatures` (the End form card's buttons, on a phone).

### The DM's Reaction question for an unclaimed hero (#1663, DEBT T367 (3))
Checked in a browser, hosted (the DM alone) and solo, at 1280x800 and at 390x844 with touch: a Shield question for a wizard nobody has claimed and a Divine Smite question for such a paladin both reach the DM's screen as the same card a player gets (`reactionprompt.js`: "<name> can use a reaction" or "<name> may smite", what set it off, "You are asked for <name>, whom no player controls."), every button is at least 44 px tall and inside the screen, answering runs the reaction, and the table does not wait afterwards. Nothing needed fixing. `scripts/smoke/dmscreens.mjs` pins the Shield case, and that no player is shown the DM's question.

### The creature a question is about stands clear of the card on a desk too (#1868)
The playtest of 16 Dec (KT20, finding 3) showed the Divine Smite and Shield cards over or beside the foe just struck at 1280x800. The card is 460 px wide in the middle of the foot of the screen, so on a desk it covers the middle of the map, where a view centres its target. The phone's way (#1824) is now every screen's: `reactionprompt.js` calls `bring(id, card height + 16)` whatever the screen size, and `app.js` sets `rpInset` and focuses the creature (`sizeDock`), so it stands in the part above the card; the view goes back when the card is answered. No new kind of card. Smoke: `hitcard.mjs`, a step at both sizes (the foe's place on the screen is outside the card and on the screen).

### Waiting to be let in, and a request the server withdrew (#1889; playtest of 14 Dec, finding 19)
The server withdraws a pending request when the socket that made it closes (`disconnect` in `tables.js`), so a phone that slept or a connection that dropped came back to "That table is no longer available. Host or join again." and an empty code field. No server change was made (what the server keeps for a pending member is a design question). The client now:
- keeps what was asked (`asked`: the code and the name) from the Join tap until the player is in, backs out, or is refused;
- on the server's "no longer available" answer to a resume while that request was waiting (`seatGone`), shows a card in the lobby: "Your request was withdrawn when the connection dropped.", "Table ABC123 as Name", and one **Ask again** button (48 px high, the accent colour, focused). The code and the name are filled in below it, in the open Play panel, and kept in the draft. One tap sends the same join. A wrong code ("No table has that code") and a declined request ("The DM declined your request to join.", also `expired`) do not match and are told as before;
- after 30 s of waiting (`STILL_MS`) the card "Waiting for the DM" adds "Still waiting. Ask your DM to look for your name under Let in." The clock starts at the first answer for that table and a reconnect that is still waiting does not restart it. `?stillms=<ms>` (100 to 30000) shortens it for the smoke pass, as `?link=fast` does for the link dot.
The words and the checks are pure in `startflow.js` (`stillLine`, `stillAfter`, `withdrawnWords`, `askAgain`, `seatGone`; test `lobby-wait.test.js`). Smoke pass `lobbywait` (bin g21): a phone at 390x844 with touch drops its socket and asks again in one tap and is let in; a desk at 1280x800 is cut off from the network until the DM's list has lost the request, wakes, and asks again; a wrong code and a decline are checked.
Not done: a request the server withdrew because the DM's table was deleted or restarted says the same words (asking again then gets the server's own "No table has that code").

### Reactions out of a fight (#1893)
Standing instructions (Shield: Always, Ask, Never; Opportunity Attack; hit choices such as Divine Smite) are set up by a player before a fight, but the Reactions bar of the Character screen was drawn only in one. Now, out of a fight, the bar is there whenever the hero has anything to set (`toInstruct` in `actionpanel.js`: a row from `reactionRows` or `hitRows`), under the words "Standing instructions". It is the last bar before the sheet, so no other bar moves down. The panel is the same one a fight shows, without the "why not" line, which is about a turn. A hero with nothing to set has no bar, as before. What is chosen is kept when a fight starts.
Files: `packages/client/actionpanel.js` (`GROUP_ORDER.free`, `groupsFor`, `reactionsPane`), test `packages/client/test/actionpanel.test.js`. Smoke: `actionpanel.mjs`, a step on a phone: a wizard with Shield, tap the menu, tap the Reactions bar, set Shield to Always; the bar is last, the choice is on the screen with no scroll of the sheet, and the setting is still Always when a fight starts.

## DM cards (#1721)

The cards of the DM's to-do tray (`dm-todo.md`) are a cheat-sheet: one glance says what happened, what to ask the player and what to tap. Nothing about them reaches a player: the tray is still the DM's alone (`state.todo` is not in any view), and the facts below are read when a card is drawn and kept nowhere, so no saved state, action or event changed.

- **What happened.** The first sentence of the engine's words (up to 160 characters, cut at a word); the rest is under "The rest of it". Cards stack newest first.
- **What to ask.** `cardFacts(card, state, { dcOf })` in `rules/src/todo.js` reads the card's own words and nothing else: a save (`Dexterity saving throw`, `WIS save`) or a check (`Intelligence (Investigation) check`) with the nearest `DC n` in the words, damage as dice or a plain amount with its type (`3d6 fire damage`, `7 damage`), healing (`regains 2d4+2 Hit Points`), and the conditions the words name. It never rolls and never makes a number up: a save with no DC says "the card gives no DC", dice stay dice. Two sources beyond the words, both the engine's own: for a spell's note (the card's words are the spell's `text`, or one of its `manual` steps) a save named without a DC gets the caster's own spell save DC from `spellStats`, passed in by the client as `dcOf` and used only for a spell the caster knows; and for the standing note of a `manual` spell the spell's data fills a save, damage dice and the conditions it puts on. The standing note of an `assist` spell shows words only: the engine already rolled its save and damage and put its conditions on, and a card that asked again would have the DM do it twice. Of any other note, a named condition already on every creature the note names is left out for the same reason.
- **Buttons.** Apply HP (a card with damage or healing) opens one creature at a time (a chip for each creature the words name, the actor last): Damage or Heal, the amount (filled in only when the card carries a plain number, else empty with the dice as its placeholder: the DM rolls), a damage type, and Apply, which sends the DM's existing `harm` or `mend`. Condition (a card with a named condition, a save or a check) offers the named conditions first, then all, and sends the existing `condition` with `on: true`. Dismiss sends `todoDone`, one tap, an ordinary undoable action, so the table's Undo brings the card back; so does Undo for an applied amount or condition, one step each. A card with none of these shows its words and Dismiss alone. The older per-creature tools (Place, Damage, Heal, Condition, AC) stay, folded under "Tools" on the card. What is typed in a card's form and which folds are open survive a redraw.
- **Sizes.** Every button is 44 px or more high; the form wraps at 390 px wide. Checked at 1280x800 and 390x844 with touch by `SMOKE_ONLY=todocards`.
- **Not done.** Nobody is applied to a whole list at once (one Undo step per creature), the damage dice are not rolled for the DM, and a spell's damage that grows with a slot is shown as its lowest slot's only where the card is read from the spell's data.

### The DM is told of what players are not (#2048)

Two things the dress rehearsal KT50 played through with the DM told nothing. Both are the DM's alone: they read the DM's whole state, which a player is never sent, and send nothing (no action, no event, no state field, so no `twin()` scenario and no state version).

- **An open way with a hero beside it.** `roomsNearParty` (`objectstate.js`, #2035) offered a room not shown that lay on open floor within three hexes of a hero, by a line no wall or shut door crosses. A hero beside an open door stands where every line to most of the room behind it meets the wall the door is in (the Great hall doors: Ka'Grul opened them from the side), so the room was offered nowhere but ten screens down DM tools. It is now also offered when a living party creature on the level is within one hex of an open way's hexes (`NEAR_WAY`; a door, gate or portcullis whose state blocks nothing, broken ones too) and `roomsBehind` (the rooms the way's own row offers under it, #2009) names the room. Same line on the die's waiting list ("<room> is close and not shown", Reveal), the same `revealRegion`. A shut way is still the way's own row's. Test `packages/client/test/doorreveal.test.js`, on the stock keep's Stable doors.
- **An area that reached creatures the party does not know of.** A Fireball's saves and damage fall on every creature in its sphere, a room the party has not been shown or not, and players are told of none (right). The DM's card for the spell is the engine's standing note ("Nothing to do: the game rolled the saves and the damage."), so four skeletons died in a barracks nobody had seen and the DM learned of it from the log. `reachedUnseen(state, events)` (`todo.js`) reads each update's events (`TD.events`, which the page already feeds): for a `cast` or `act` event that names `hexes`, the creatures its `save`, `damage`, `died` and `cond` events name that are not the party's and that the party has no knowledge of (hidden by the DM, or standing where `unseenCreature` says, or brought into view by a `revealed` event of the same update). One card for each such area, first in the tray: "Fireball also reached 4 creatures in 2. Barracks that the party has not seen: 4 died." (rooms named only if not shown; "died", "hurt", "unhurt"), the names and what became of each under it, **Undo Fireball** and Dismiss. Undo is the table's own (the page's `undo` if given, else the Undo of DM tools): sent only while that button's last step names the spell, and not while `busy()` (the beats play: `skipping()`), else the DM is told why and the card stays. The card is kept in memory (a reload forgets it, as it does a level-up request) and drops by itself when any creature it names no longer has the Hit Points it left it (an Undo, the DM's own change) or when none of them is unknown any more (their room was shown). The badge and the die's words count it. What a window stops of such a blast is a ruling for later and not part of this. Test `packages/client/test/todo-unseen-area.test.js`.

## One Skip through a question (#1886)

The "…" Skip (#1860, #1870, #1873: `pace.js`) hurries a run of foes' turns to the next hero. A question to a person on the way (Counterspell, Shield, an Opportunity Attack) used to end the hurry for good: after the answer the rest of the run was played at the normal pace, with its dice, and "…" was offered again with nobody knowing to press it (the replay KT24: six foes took 37.5 s on the DM's screen, 8.6 s of it the question).

- **Three states, not two.** A press leaves `true` (hurrying), and a question turns it to `'held'` (`hurryHolds`): nothing is hurried while the question waits (the update that brings it, the dice that lead to it and the card are shown as ever), and when the last question is answered it is `true` again, with no second press. The update that answers is hurried: its dice are not thrown (its rolls are in the log), its beats are shown at once.
- **Where it ends** (to `false`, and the run goes on at the pace the viewer chose): at a party creature's turn (a question that comes to a hero's turn carries nothing over), at the end of the fight or any state that is no run of foe turns (`runTurn`), at an undo, a redo or a table sent anew (a reconnect: app.js passes `broken`), and when the DM takes the monsters by hand (`hurryAtRest`: the switch "Run monsters automatically" off, or a creature this screen does not play), held or not.
- **Whose screen.** The hurry belongs to the screen that pressed. A phone that answers a Shield question pressed nothing: its own picture of the answer plays at its own pace, the toast and the log line as ever. A player who pressed Skip on their own screen is hurried there as the DM is.
- **"…"** is not offered while held (a press would do nothing: the question is the table's wait, not the beats'), nor once the hurry is on. A press that does arrive while a question waits (Escape, a tap on the dice) leaves it held, and a press when the answer is already in hurries.
- **Tests.** `packages/client/test/pace.test.js` ("a question in the middle of a hurried run" and the tests after it: the run with one question, a second question, and each way it ends). The `timeline` smoke pass, "a question answered on the phone in the middle of a hurried run": the DM presses once, the phone answers the Shield card, no dice and no beats on the DM's screen after the answer, "…" never offered, and the hero's turn comes (printed: the seconds from the press to the hero).

### The last update of the run (#1905)

From the replay KT26 (WAIT1): with a Skip pressed, the update that ends the last foe's turn and hands the table to a hero was judged by the state after it, so it counted as the hero's turn and every die in it was thrown: a foe's end-of-turn save in Moonbeam and its damage took 4.1 to 4.3 s.

- **The rule** (`pace.js` `diceFrom`, called in `received` when the dice are about to be thrown, with the hurry as it is then: a Skip pressed while earlier dice flew counts). Under a hurry, in an update that ends the run (a hero's turn begins, or the fight is over), the dice thrown are the last unbroken stretch of rolls that belong to a creature that is no foe: a dying hero's Death Saving Throw and the start-of-turn rolls of the hero after it (#1892). What the foe rolled before them (its save at the end of its turn, its damage) is not thrown; its lines are in the log and the numbers float as ever. When the fight ends, or a hero comes next with nothing to roll, no die is thrown. A roll is its `id`'s (a save, death save or check), its `actor`'s (an attack) or what it happens to (damage, healing: `target`).
- **Unchanged.** No hurry: every die is thrown. An update that brings a question, an undo, a redo or a table sent anew (#1886, #1870): every die. An update after which a foe's turn (or one this viewer is told nothing of, `someone`) is up: none, as before (#1867). Only what this viewer is sent is read: a hidden creature's events are not in the list, so its turn moves nothing.
- **What it does not do.** The whole update is still shown after its hero dice have landed (the log, the hit points and the numbers must not give a roll away early), so the foe's end-of-turn lines appear then, a throw later than the foe's turn ended. `window.hextable.thrown` (for tests) still lists every group the update's events make, as before, thrown or not.
- **Tests.** `packages/client/test/pace-last-dice.test.js` (the engine's own events: a foe in Moonbeam ends its turn and a dying hero is next; no hurry, a question, an undo; the run goes on; the fight ends; a hidden creature). The `timeline` smoke pass ("a skip during a foe's dice") also asserts that the dying hero's Death Saving Throw is thrown.

## The first session's rough edges (#1902)

From the replay of the first session's start (KT26, a DM on a desk and a player on a phone). Four small things, each a client change with no rule behind it.

- **A reaction card offers a slot row only where a higher slot gives something.** Shield's card had eight "Level N" buttons for a spell whose level changes nothing, 445 px tall over half the map. `gainsFromSlot(sp, e, levels)` (`upcast.js`) asks the spell's own data, the test the cast menu already makes (`addsText`: `higher.slot`), never a spell by name. Where no offered level adds anything the option is one button on the lowest slot (`Use Shield (level 1)`) with a small "Another slot" that opens the row for a player who wants to spare the low ones. A spell with `higher.slot` (Divine Smite, Hellish Rebuke) keeps its row; a spell the data does not know keeps it too (never hidden on a guess). Tests: `packages/client/test/reactionslots.test.js`; smoke `shieldcard` (in `reactions`).
- **The DM's placing tap is one tap.** While the last turn's beats still play, a tap to spawn or place used to say "Playing the last turn. Tap again to skip." and make nothing (2 of 17 taps in the replay). Out of a fight (`!S.encounter`) the tap in `spawn` or `place` mode finishes the beats the way an action does (`timeline.js` `settle`) and is then done: `placingSkips(S, dm, kind)`, used at the top of `R.onTap`. In a fight's turn the two taps stayed until #1915, which made it one tap there too (below). A question that waits is told as before. Tests: `packages/client/test/placingtap.test.js`; smoke `spawnfind`.
- **A toast stands clear of "Pick who you play".** A toast (a leftover "The fight is over", a refusal, "Tap again to play as ...") used to lie over the list's title and the first "Play as" button. While the drawer is open on the pick list, `toastClear` (`app.js`) puts the toast's foot 8 px above the box, or, where there is no room above (Large text), under it (`#toast.clear-pick`, `.clear-pick-below` in `style.css`; `--pick-gap` is measured in page pixels and given in the toast's own, `inRoot`). A toast that does not reach the box horizontally (a menu in a column) stays where it is. Smoke: `seating` ("the toast stands over" check after the first tap).

## A tap on what is not drawn, and four words (#1908)

From the replay KT28 (17 Dec). Client only.

- **A tap means what is drawn under the finger.** A player is never sent the tiles of a place the party has not seen, so such a place is black, and the pick's ray over it used to go on, sinking, into the side of the first revealed floor beyond (the lowest floor of a column was taken at any depth below its top), so a tap on the black of a passage walked the leader and his followers ten hexes to the yard behind it. Now a floor is taken only where the ray is inside what is drawn of it (`tilepick.js` `floorHit`: the skirt the drawing gives a lowest floor, 1.5 units, or a slab for one above another). A ray that comes into nothing drawn meets nothing, and the app says `TAP_WORDS.void`, the same words as at the edge of the map: nothing tells an unseen place from no place. A lower floor or a far ledge seen past an edge, a tap on the drawn side of a tile, water, the DM's screen and a creature's body or name over the dark are as before (`dark-tap.test.js`). The map editor's tile pick (`tileHex`) is another path and is untouched. Second round (CI three-parity: the skirt is not all that is drawn, a room's drop face goes down to the lower floor, walls stand over floors): where the bounded rule meets no floor, the pick asks the drawing itself whether anything is drawn along the ray (`tilepick.js` `rayMeets` over the triangles of the terrain, walls and doors, back faces culled as drawn); where something is, the pick is what it was (the floor the ray comes down on), where nothing is it meets nothing.
- **A fall is said** ("Zaarth is falling."; with the feet where the question carries them (#1910): the engine puts `feet` in the fall question only where the asked is the faller or sees it fall (`by`), and the floor it comes down on is one players are sent (`sentTile`; a fall into a room not yet revealed is asked without it, so the depth of a floor not made out is not told before the choice; the `fell` event tells the feet of every fall a moment later whatever is answered). `by` is read from where the creature began to fall, as Feather Fall's range is, not from the floor below it. `view-events.js` lets `feet` through only for `trigger: 'fall'`, and not where the faller named is one the viewer is not sent. A waiting question without `feet` (a saved game) reads as before). Every trigger the engine asks about has its words in `triggerText` or a card of its own (`reaction-words-1908.test.js` lists them); the plain line is the last resort.
- **A miss that a reaction turned says so** (#1910: "Miss: Shield turned it."). The attack event carries `ward` (the reaction's name) when a reaction taken on the hit raised the Armor Class above the roll (`resolve.js` `reactToHit`: Shield, Parry), and the hit became a miss. It is not set for a hit the reaction did not stop, nor for a Mirror Image duplicate (that is `turned`). `view-events.js` sends it with the attack, which is itself sent only where both creatures are not hidden, and so only where the viewer is also sent the `reaction` event that names the same reaction: it tells nothing the table was not told, and no number (the roll of a monster stays behind the DM's screen). An event from before it has no `ward`: the line is "Miss." as it was.
- **A card that cannot turn the hit leads with "Do not react".** Where the hit is a critical hit and every option only adds to Armor Class (Shield), the reason stands above the buttons in ordinary text, "Do not react" is the main button and the option is the plain "Use Shield anyway".
- **Followers left behind** (`follow` events with `why: 'too far to keep up'`): one toast to the player who leads, "Your party has stopped following: you are too far away.", once for all of them (`groupmove.js` `stoppedWords`).

## The tap on the hex in front of the selected hero (#1913)

**Out of a fight only, since #2418** (V170, a DM on a phone): in a fight a tap on the helmet or torso of the hero whose turn it was walked her a square back, twice in a row, and a wrong step there costs movement and may provoke. So in a fight the selected creature's figure as drawn is always the creature: a tap on it selects (and a second opens its sheet), never moves; where ground in front of it hides it (a pit's rim, a step) the renderer names it too (`self`). A tap beside the figure still walks, as does a finger in the margin a phone gives the figure (#2090). Out of a fight the rule below stands.

From the replays KT28 and KT30 (17 Dec). Client only: `tilepick.js` `headOverFloor`, wired in `app.js` beside #1741 and #1820.

- **The problem.** A selected hero's body is drawn over the hex behind him on the screen (his head and shoulders), and the pick met the body first: a tap on the hex "in front" of him, at the gate, selected the hero who was selected already, so nothing seemed to happen; the second tap opened his sheet.
- **Measured** on the flat valley, one selected hero on plain grass with every hex round him free, with the renderer's own pick at every third pixel (390x844 with touch and 1280x800; the camera 22 and 14 away; tilt 0.95 and 0.6; yaw 0.5 and 1.02). Of the floor of the hex that is worst covered, **75 to 84%** answered with the hex at the usual tilt (0.95) and **64 to 72%** at a low one (0.6); the rest answered with the hero. All of it was the upper part of his body: the lower half, from his foot to his waist, is over his own hex's floor at every tilt measured. The two zooms and the two screens differ by a few points (the camera 14 away covers 2.5 times the pixels, the share is the same). Not measured: the gate itself (the keep map is private and was not at hand).
- **The rule.** In the move mode, for a selected hero his player may move, the part of his body above the waist (more than half way from foot to head along the segment the renderer draws, a finger wide: `SELF_CORE`) that is over **another** hex's floor goes to that hex, where `floorOfFriend` says it is empty and in reach (#1820). His feet and trunk, the floor of his own hex, his drawn name (the label itself, not its margin) and the head over a hex that is full, out of reach or not his turn stay his: a tap there selects, and a second opens his sheet, as before (#1741, #1820). Creatures that are not selected, foes, an armed aim, the map editor and the DM's placing keep the pick they had.
- **After.** The worst hex answers with the hex for **96 to 100%** of its floor at the usual tilt and **85 to 88%** at the low one (the rest is his name, and at the low tilt his waist, which is over the hex behind him). His body answers with him over **75 to 83%** of its pixels at the usual tilt and **62 to 66%** at the low one; the part given up is his head.
- **Why the waist.** A rule that gave up every pixel over another hex's floor (no protected trunk) lifted the hex to 100% but took 45 to 48% of his body at the low tilt, the middle of the figure a finger aims at to open his sheet; at the usual tilt the waist line costs nothing (the trunk is over his own hex).

## The monster in hand, and a Level up that does nothing (#1911)

From the replay KT30 (17 Dec). Client only.

- **The DM's placing modes stay on over a turn change.** `spawn` (a monster to add) and `place` (a creature to put down) used to go back to `move` when a turn changed: `onUpdate`'s "selected creature not up" reset, and the turn event's `select()` of a hero whose turn it is (a select puts the mode down). `placingStays(mode, S, selId)` (`timeline.js`) exempts both: `spawn` always, `place` while the creature to place is there. They end by Cancel, Escape, the button's second tap, or a tap that places (`place`). The hint bar names what is in hand ("Tap hexes to add Goblin Warrior. Cancel when done"). In a fight the tap places at once while beats play (#1915; it was a tap that skips and a next one that places); no tap becomes a move because a mode ended by itself between two taps. Test: `placingmode.test.js`; `SMOKE_ONLY=spawnfind` arms a monster in a fight, ends turns and adds one.
- **A player has the words and no button for a level up only the DM can give.** "Ready to level up ... Only the DM levels a character up at this table. Ask your DM." stays, on the rewards card, the character card, the sheet and the level card; the faded **Level up** button that did nothing and said nothing is not drawn for them (`levelup.js` `goBtn`). The DM keeps the button, off with its reason, where the reason is one they can mend (a fight, a hand-typed character, level 20).

## A monster in hand places at once, in a fight too (#1915)

From the replay KT31 (18 Dec, main e60dae39). Client only.

- **An armed placing mode places on the first tap while beats play.** With `spawn` (a monster to add) or `place` (a creature to put down) in hand, the DM's tap on a free hex while a turn's beats play (a foe's, or a hero's own) no longer says "Playing X's turn. Tap again to skip." and places nothing (4 of 10 taps in the replay, the mode staying since #1911). `placingSkips(S, dm, kind)` (`timeline.js`) is now true for the DM in those two modes in a fight as well as out of one: `R.onTap` skips the beats as a Skip does (`skipping()`: the foes' turns that follow are hurried, #1860) and goes on to place, so the monster appears after them, in the order the engine applies it, and the tap is never lost (#1902). A question that waits is told as before. Every other tap keeps #1820's rule (the first says what plays, the next skips). Tests: `placingtap.test.js`; smoke `spawnfind` (ten taps with a monster in hand while a run of foes' turns plays at pace `wait`, at 1280x800 and 390x844 touch: ten made, none told to tap again). Counted by hand on a phone-sized and a desk page before and after, with genuine touches and clicks at ten free hexes while a foe's run plays: before, each tap that met the beats said "Tap again to skip" and made nothing; after, none does, and the monsters made are those the engine accepts (a hex a walking foe took meanwhile is refused as occupied, in words).
- **The tip about the skip button names the button by its dots, and shows once.** "Tap the three dots (…) beside the die to skip them" (`pace.js` `RUN_TIP`; the button's face is "…", a lone glyph in a sentence read as an omission). The "twice, 0.6 s apart" of the replay was one toast: `toastClear`, which `toast()` runs 400 ms later, rewrote the toast's class attribute with nothing to take off, and an observer of the element counted a second showing. It writes only when a class is there to remove (`runtip.test.js` pins both).

## Using a map object from where the hero stands (#1918; replays KT31 and KT32)

Client only: the engine's `use` and its reach (`nearObject`) are as they were, and nothing new is sent to players (only objects the view already sends are read).

- **A tap on an object the selected hero could use shows a card at the object** (`objectcard.js`; the choices are `objectuse.js`, pure, tested in `test/objectuse.test.js`): its name and state and a button for each use ("Pull", "Open"), each saying what it takes to get there ("walk 15 ft first"), and "Walk there first" when out of reach. A use the engine would refuse whoever walked (not the hero's turn, no key) is greyed with its reason. One tap on a use: in reach, the `use` is sent; out of reach, the hero walks to the cheapest cell `moveOptions` reaches from which `nearObject` holds (`chooseWalk` of walkup.js, as the walk to a foe finds its hex), and the `use` is sent when the walk's own update comes (`afterWalk`: it waits for the echo, goes on arrival or on stopping where the use is in reach, and drops on a new turn, a question that did not clear, 30 s or a stop short, saying so). No way there says why ("too far to reach this turn" in a fight, "no way to the lever" outside one) and sends nothing. A lever three hexes away is two taps (before: a tap walked the hero onto its cell; the pull took Menu, Sheet, Use and the row).
- **What a tap means.** A thing (a lever, a chest) is meant by a tap on its own cell; a door by a finger within `DOOR_PX` of where it is drawn, the tap's hex being one of its two sides (the flanking hexes stay floor to walk to). A pile on the ground is meant by a tap on its own cell too (#2410, below); ladders and ways down (a tap on one is a step onto it) are not offered. The card closes on any other tap, Escape, or its close button, and follows the object as the camera moves.
- **A pile on the ground (#2410)** has the same card, headed by its name: a line for each thing with "Pick up", and "Take all" outside a fight. In reach the rows, reasons and cost in a fight are the sheet's "On the ground here" (one list, `groundRows`); out of reach the same rows say the walk, and a press walks there and then sends the `pickUp`. The card also has "Move onto it" (a pile bars no step, and the card took the tap that made it) and, for the DM, "Make a package of this". A pick up in reach leaves the card open while things remain. No card, and the tap as before, for a pile the viewer was sent nothing of: dropped unseen, or remembered out of view (sent without its things). A creature on the pile is meant first, as with other objects. The Use list does not hold piles out of reach.
- **The Use list** on the sheet also holds the objects in sight (a clear line, within 60 ft) and out of reach, greyed (`.ap-row.far`, still tappable), "Lever 2, 15 ft: walk and pull"; a tap does what the card's button does.
- **A hero over an object.** A tap on the selected hero's own body where an object he could use stands on his hex, or a door is drawn under the finger, asks "Which did you mean?": the hero (the tap goes on as it always did: select, then the sheet) or the object (its card).
- Not done: the Opportunity Attack question of a move (`oaAsk`) and the drop question of `tapAsk` are not asked before the walk; the card names who may strike as the hero goes instead.

## What the phones are told of (#2041; dress rehearsal KT49, minor 4)

Client only, from events a viewer is already sent (`region`, `skipped` and `fell` are sent as they are; `view-events.js`): no new view field, no engine change. The choices are pure in `logview.js` (`noticeToast`, `lastLineOwns`, `askTheDm`), played by `beat()` and `pastWords()` in `app.js`, tested in `test/revealtoast.test.js`.

- **A room the DM shows is toasted** to every player, "The party sees 2. Gatehouse yard.", the words of the log line, for 4.5 s. Only where the viewer's own map has the region revealed (a roof layer has no line; a region the viewer is not told of is not in its map), and not in an update that also moves someone: walking into a room shows it too, and the walker sees that. The DM at a table, who did it, is not toasted; a solo table is.
- **A skipped turn is toasted** to every seat that was sent the event, "The DM skipped Zaarth's turn." (the skip is public at the table; `skipped` is not sent for a creature the viewer is not told of).
- **A fall is the last line of every phone** (`lastLineOwns`: for a `fell` event the last-thing line counts every creature as the viewer's), as it already was for the faller's; any other event still names only the viewer's own creatures.
- **A tap past the edge of the shown map says who to ask:** "Not seen yet. Try a step closer, or ask the DM." (`tilepick.js`'s `PAST_EDGE_WORDS` with `askTheDm`'s second sentence; #2402 put the step closer first). One sentence whatever lies there.
- Not done: the DM's desk has no last-line box (player-screen.md, Decision 5), so a fall is not kept there; `lastline.js` does not list `skipped` in its `TYPES`, so a skipped turn still does not become its controller's last line (both outside this issue's files).

## A tap on a body (#2387; play test of 31 Dec, finding 1)

Revivify, Raise Dead, Resurrection and True Resurrection are aimed at the dead (`target.creature.dead`), and no tap could pick a body.

- While such a cast is aimed (`castaims.js` `aimsAtBody`) the app gives the renderer one switch, `hl.bodies`. A tap on a body as it is drawn lying, or on the floor hex it lies on, picks it (`tilepick.js` `bodyPick`), at least 44 px wide on a phone. No living creature, nor its name, takes that tap. A body not drawn (lifted by the ceiling, in a closed building, in the stone, vanished) is never picked. With any other aim, or none, the dead stay unpickable.
- A model falls by its own animation, so its ends are read from its bones; a pawn or a shape from the matrix it is drawn with.
- A dead hero's row under Party picks them and folds the menu; for any other aim the row selects the character as before.
- The bar says "tap a body", a tap on none says "No body there", and the bodies in reach are ringed as other targets are.
- Gentle Repose and Speak with Dead are cast on the caster and Reincarnate is the DM's on a living target, so none of them aims at a body.
- Not done: a body's name label is not a tap target, and a body lying under another body on the same hex is chosen by its Party row or by the part of it that shows.

## Shops are a row of DM tools (#2402; play test of 31 Dec)

- DM tools has a row "Shops and loot" under "Atlas and travel". It opens the "Scenes and handouts" screen with its Shops part at the top. The screen, its name and its sections are as they were.
- **A tap on a closed door beside the hero offers it (#2402, 4).** A player can be sent a door before the floor on the side it is written on. `objectuse.js` `standOf` then takes the other cell the door flanks, so the card and the far rows offer what the sheet does; before, the tap did nothing or said the door was worked from elsewhere.

## Build notes: two heroes of one name (#2409)

- The DM's review of an arriving character whose name a hero here has offers another, filled in ("Brenna 2"). The DM may change it, or clear it to keep the same. Once the hero is in, the DM's page sends `setSheet` with the new name: a hero's name is on its sheet.
- It is a second step: one Undo takes back the name, a second the arrival. The player's outcome card still says the name in the file. Not kept if the DM's page is loaded again between Accept and the hero's arrival.

## Build notes: starting a fight from DM tools (#2419)

- "Call for initiative…" and "End the fight" head DM tools, with "Run monsters automatically"; "Undo and the pace" holds the rest of
  what was "Undo and the fight" (`menu.md`, "Build notes: the phone's drawers").
- "What can be done" on the rewards card is drawn as the other rows that open: a box with a chevron.

## The DM away, and a foe run by hand (#2418, play test V170)

A DM whose only screen is a phone. Client and table server; nothing of the rules.

- **The DM away.** When the table's DM has had no connection for 5 s the server says so to the players in the `link` channel (`packages/server/README.md`, Connection quality). The foot of a player's menu reads "The DM is away", and where the turn waits for the DM (a turn the DM's screen runs, the pause between turns, a question that is a DM creature's to answer) the note over the die reads "The DM is away. The fight goes on when they are back." (`waiting.js` `dmAwayWords`). Both go back by themselves. The DM is told nothing new about players.
- **A DM who says nothing** (#2422). A locked phone often closes nothing, so a DM connection from which nothing has arrived for 30 s counts as gone too, and the players read the same words at once. At 20 s the server sends it a ping frame, which a hidden or idle page's browser answers by itself, so a DM who looks something up in another tab is not told away. The DM's page is unchanged.
- **A foe run by hand.** The button of #2249 ("Attack it with Scimitar (Goblin Warrior 5's turn)") is offered on every turn the DM runs, not only a hero's nobody plays: the DM's selection does not move to a foe when its turn begins, so a tap on a hero only selected the hero and spoke of moving it. The button stands wherever a creature of the other side is selected, which may be from the start of the turn. While a turn the DM runs is on, selecting a creature other than the one up no longer says "Tap a hex to move".

## Four things a phone table stopped on (#2430)

- **A dice question folds.** The typed-dice card has "Look": the card becomes one line ("Your dice are still wanted") so the sheet, log and menu can be opened; "Back to the roll" brings the same question, with the faces already entered. Folding sends nothing and the server's clock runs on.
- **A companion's mark** is square-cornered and carries its own initial, not its master's.
- **"Companion of..."** stands with the selected creature in the DM's tools too; it sends the same `bond`.
- **No "Mount..." row** where nothing of the creature's side is a size larger.

## Build notes: five things from a second play test (#2453)

Client only.

- **The last-thing line ends with the fight.** At `encounterEnd` the line goes at once; it no longer stays its minute. What happens after the fight is told as before.
- **The skip tip yields.** "Monsters' turns taking long?" is not said while a card waits for an answer (a question, the legendary window, typed dice, rewards, defeat), and one already up goes when such a card comes.
- **A long fire note is one line.** Where the engine's note of objects with no burning state names more than three, the to-do card says what the DM decides, the count and the first three; the engine's words are under More. The log line is the engine's, unchanged.
- **A crate is not a lever.** With no model, a standing barrel or crate is a squat wooden box with dark edges; the gold ring and post stay with levers and the other things.
- **A figure does not hide a lever.** A tap on a figure (not on a foe's) that stands over a thing to use asks "Which did you mean?": the creature, or the thing. It needs a selected hero who can use it; a tap on the name is the creature's.

## Build notes: a walk that says which way it goes (#2455)

Outside a fight, a tap that would walk a creature of the party more than one space draws the way first (the path line and its end) and says its length; the same hex tapped again walks it. One space is one tap, and the arrow keys are as before. There is no clock on the second tap: it stands while the way drawn is still the way the move would take, and another tap, Escape, another hero or a fight puts it away. The Party button's walk and the walk to use a map object draw their way the same. In a fight nothing changed. The way is the engine's `moveOptions` on what the screen was sent, read as `move` reads it (a hidden foe is not there, for the DM either). Setup, Display and controls, "Show the way before a long walk" turns it off on that device (on by default, `hextable.walkFirst`). Followers' own ways are not drawn (`walkfirst.js`).

## The tide form starts from the water that is there (#2461)

**What the form starts with** (#2461; play test: the form opened reading "+5 ft to 5 ft" over a sea far below). "Surface height" and "to height" are filled from the water: the water on the chosen cells, else the one height beside them, else the one height on the map; "to" is 5 ft past it in the direction of the tide. A field the DM has typed in is not filled over. The first time the section comes on screen on a map whose water is all one body (one level, one height), with nothing chosen, that water is chosen ("Clear" lets it go; "Pick on the map" starts afresh). With nothing chosen and no water, or water at several heights or levels, the count line says how to pick. An applied tide is as it was.
