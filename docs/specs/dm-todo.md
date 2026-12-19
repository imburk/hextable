# Spec: the DM's to-do tray

Status: built (#675). Playability review of 21 November 2026, PB-1 and PB-9.

## The problem

What the engine cannot apply it hands to the DM in a `manual` event. Until now that was one line in the Log tab, closed during play: no badge, no tool, and the caster thought the spell worked.

## What is built

- **State.** `state.todo = { n, cards }` (`rules/src/todo.js`). `record()` in `engine.js` adds a card for every `manual` event it writes. A card is `{ n, t, kind: 'manual', actor, name, text, ids, count?, partial? }`: who, what it is called, the engine's words, the creatures the words name. The same note made again while its card is open adds to `count`. At most 150 cards are kept. It is one top-level key that `playerView` does not list, so **no player is sent it**; it lives in the saved game, so a reload and a second tab find the cards as they were.
- **Which notes make a card.** Every `manual` event. A spell's own description (casting.js, `standing`, said on every cast of an assist or manual spell) makes a card too: of a manual spell it is the only word and its caster waits; of an assist spell it is what the engine did not do (Haste's lethargy, Hold Person's Humanoid check, Mind Blank, Geas), the engine did its part, so the caster does not wait. Only `NO_DM_WORK` in `todo.js` (Mage Armor and Light, which the engine applies whole to a built character; a test holds them to it) makes none, and a creature the engine cannot work Mage Armor out for gets its own note. A card repeated while open counts and comes up as new (`up`, a new clock), keeping its `n`, which Done names. Text is cut to 700 characters with "…". The card lists the creatures its words name first and the actor last, so the AC tool sits under the target. `tidy` (end of `record`) takes a dead or removed creature's "You run" card with it.
- **Done.** `{ type: 'todoDone', n }` or `{ type: 'todoDone', all: true }`, DM only, an ordinary undoable action with no event: Undo brings the card back. A card already done is refused.
- **Set AC.** `{ type: 'setAc', actor, ac }`, DM only, 0 to 40: the creature's base Armor Class (lasting effects still add). The engine had no action for it. A built character's `acBase` moves by the same amount, so Mage Armor still gives its better base. In a form (Wild Shape) it is the form's number that is set; the character's own comes back when the form ends. A character made again from its sheet (refresh, level up) has the sheet's number back. A foe's change is told to no player (no event); a party member's is a note.
- **"You run" cards (PB-9).** When a monster whose block has a trait named Spellcasting (also Innate or Psionic) or Legendary Actions or Legendary Resistance, with text and nothing the engine reads (no modifiers, effects or reaction), is added (`spawn`) or begins its turn (`beginTurn`), `{ kind: 'run', actor, name, runs: [{ name, text }], why }` is made. A creature has one open card. It is said when the creature is added and once more at its first turn (`state.todo.ran`), never every round. When DEBT M5 and M6 give those traits fields the cards stop by themselves. Stage H10 of `dm-helper.md` takes this card in.
- **Guide cards (guided-scenario.md G7, 19 December 2026).** In a game started in the guided version, a guide's cue to the DM for an encounter's creatures in a scripted round ("The Sayback repeats the same words") becomes `{ kind: 'guide', actor, name: 'Guide, round N', text, ids, cue }` when the first of those creatures begins its turn that round, once per cue (`state.guide.shown`). `noteGuide` in `todo.js`, called from `beginTurn`. `state.guide` is DM-only like `state.todo`.
- **Client.** `client/todo.js` draws the cards into `#todo-mount`, the first section of the DM tab. Each names its creatures (up to four) with HP, AC and conditions and five tools: Place (selects the creature and asks for a tap on the map), Damage (with a type), Heal, Condition (add or remove), AC (set, -1, +1). Buttons are 44 px or more. The badge of the menu button counts open cards (`#dm-badge`, summed by the drawer as before). A new card, after the first look at the table, says so once in a toast.
- **The caster.** `view.js` `viewWaiting` gives a player `waiting: [{ id, name }]`: for each open card marked `waits` (the engine applied none of the spell: a whole-effect note, a manual spell's standing note, Mage Armor on a creature the engine cannot work out) whose actor is a creature of theirs and whose name is a spell, feature or attack that creature has. Never the DM's words, no card number (the count of cards is the DM's), and nothing for a note about something else (a trap, a failed refresh). `client/todo.js` shows "Ria's Mage Armor: waiting for the DM" above the dock. `packages/server/src/tables.js` sends and diffs it with the other per-player fields.

## One line first, the rest under More (#1819, playtest 14 Dec, item 17)

Every card starts with one line that says what is left for the DM, and the rest is folded under "More" (`leftLine`, `client/todo.js`). The line of a spell's standing note comes from the spell's own data: of an `assist`
spell, "Nothing to do: the game rolled the saves and the damage." (what its steps hold: saves, damage, healing, conditions, bonuses), or, where the spell has a later action that moves its area (`again.move`),
"Move the column up to 60 feet if the caster asks. The game rolled the saves and the damage."; of a `manual` spell, "The game applied none of <spell>: you do it." Moonbeam's card was ten lines of rules; it is now
the one line, and the whole description under More. Any other card shows its first sentence, and the rest under More (a one-sentence note has no More); what to ask (a save, a check, the damage) stays on the card
under the line, as do Apply HP, Condition and Dismiss. A "You run" card says nothing is rolled for you, and its abilities are under More.

## Moving into the one-token menu

`one-token-menu.md` M6 says the badge shows only when something waits and that opening the menu lists what waits. The tray is that list: `initTodo` takes its mount point, so M6 moves `#todo-mount` under the token's "Waiting for you" and adds the tray's count to the token's badge sum. No other code changes. The "waiting for the DM" line moves to the token's status line.

**The badge says what it counts (#844).** `waitingWords` (`todo.js`) turns the three sources (players to let in, rewards to settle, open cards) into one sentence, "2 waiting: Ana asks to join; rewards to settle", used as the `title` and `aria-label` of `#menu-badge` and `#dm-badge`, and a long press on a badge shows it in the toast. The DM tools list has a first row, "Waiting for you (n)", with the same words; the drawer may open one place from another, so tapping it opens the d20 menu's first level, where "Waiting for you" and the cards are (the cards are not drawn a second time).

## Not built

- Cards do not yet pick the target of a note when the engine's words name no creature but the actor (Mage Armor names its caster only): the DM taps the creature in the party bar and uses its tools there.
- Old saved games have no cards for notes made before this.
