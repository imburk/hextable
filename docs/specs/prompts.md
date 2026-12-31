# Spec: prompts: the DM's call for a roll, and the choices after a roll

Status: draft. **Call for a roll is built**: the engine's `save` action and the DM's `adv` option (#676), and the DM's "Ask for a roll" dialog in the client (`packages/client/askroll.js`, #1226). **Choices after a roll is designed here (#2257)**; of it the set-aside rule (Q6, #2266), stage P1, the one question at a roll (#2314), stage P2, its card and sheet rows (#2324), stage P3, the server's clock (#2326), stage P4 but for Empowered Spell (#2327), and of stage P5 Cutting Words at an attack roll (#2347), a check and a damage roll, and Boon of Fate (#2363), are built (build notes below): stage P5 is complete but for the cases listed in DEBT T537. Stages P1 to P5 are at the end; the owner's decisions are just below, each with the default the stages build unless he says otherwise.

## Decisions for the owner (choices after a roll)

| | Question | Default |
|---|---|---|
| Q1 | Is a player asked, or does a standing instruction decide? | Both, as for reactions. Each choice has an instruction (`never`, `always`, `ask`). A creature a player runs starts at `ask`; the DM's creatures keep today's defaults (`never`), so a monster's turn never stops. |
| Q2 | Indomitable and a Bardic Inspiration die are used without asking today. Change that for players? | Yes: `ask` becomes the player's default for them too. `always` keeps today's behaviour (taken only where it could turn the failure). |
| Q3 | One card for a roll, or one card for each feature? | One card: the roll, and every choice that creature has for it, with "Let it stand". It comes back only if the roll still fails and something is left. |
| Q4 | A roll whose DC or result the player is not told (a secret save, a secret check)? | The card is shown on every such roll, pass or fail, so it tells nothing (as Heroic Inspiration does since #1315). A "when you fail" feature taken on a roll that had passed is not spent; the sheet then shows the use still there, which the spec for secret saves already accepts. |
| Q5 | How long does the table wait for a player? | 60 seconds (`askWait`: 60, 30, 120, or 0 for no limit), then the roll stands and nothing is spent. One clock for every question put to a player, reactions included. Solo play has no clock. |
| Q6 | A player who stepped away ("need a break", or set aside by the DM)? | Not asked at all: `ask` reads as `never` and the DM gets a note. This also changes today's reactions, which still ask a set-aside creature's player. |
| Q7 | Cutting Words can answer every damage roll in 60 feet. How often may it stop the table? | Asked for a foe's attack that hits and a foe's check that succeeds; damage rolls only if the bard's player sets `askDamage`. Used on an ally's roll, it is the DM's by hand. |
| Q8 | Empowered Spell lets the sorcerer pick which damage dice to reroll. | The card offers "reroll the lowest 1, 2, ... dice" up to the Charisma modifier. Any other pick is the DM's, and the option stays `assist`. |

## Call for a roll

The DM asks for a roll the way a table does: "everyone, a Dexterity save, DC 15". Today the engine has the pieces (`check`, the saves inside spells and actions) but no way for the DM to say it. This section is what the DM sends and what each player sees. The client sends the actions and draws the events; nothing here changes a rule.

### What the DM sends

A saving throw, DM only, through `apply()` like everything else:

```
{ type: 'save', who: id | [id, ...], ability, dc, secret?: bool, adv?: 'advantage' | 'disadvantage',
  damage?: { dice, type, half?: bool }, condition?: id }
```

- `who`: one creature or up to 40 different ones, of any side, hidden or not. A dead creature, or any id that is nothing, refuses the whole call before anyone rolls.
- Each creature rolls its own save with everything that bears on it: its ability modifier, Proficiency, Aura of Protection, conditions, magic items, Bless and Bane, the rules' automatic failures (Paralyzed, Stunned and Unconscious on Strength and Dexterity saves). A single-use modifier is spent. Dice come from the game's seed, so a replay gives the same rolls.
- `adv` is one more source of Advantage or Disadvantage, for every creature called. It combines with the others by the SRD's rule: any Advantage and any Disadvantage cancel to a plain roll, however many of each.
- `damage` is rolled once for everyone (as one area spell's damage is). A creature that fails takes all of it; one that succeeds takes half, rounded down, only if `half`. It goes through the engine's usual damage path, so Resistance, Immunity, Vulnerability, Temporary Hit Points, a Concentration check and death saves all follow as for any damage.
- `condition` goes on a creature that fails, unless it is immune (the DM is told with a `note`) or has it already. It lasts until the DM takes it off (`condition` with `on: false`); the engine says so with a `manual` event.
- Evasion applies as it does to a spell's save: on a Dexterity save with `half`, a creature with Evasion takes no damage on a success and half on a failure, and a `note` says so.
- A creature with Legendary Resistance that fails is put to the DM alone as a `manual` event (never sent to players). Spending a use is the DM's call; the engine applies the failure and does not decide.
- `secret` keeps the DC and the outcome from the players (below).

`adv` is also accepted, from the DM only, on `check`, `attack` and `act`: one source of Advantage or Disadvantage on the attack rolls that creature makes in that action, or on the check. A player who sends it is refused and nothing changes. A familiar's attack refuses it. If the action makes no attack roll to use it (the attack only starts a fight, or is a Shove or a Grapple), the engine says so to the DM with a `manual` event, and does not drop it quietly.

Refusals, all before anything changes: not the DM; an ability that is not one of the six; a DC that is not a whole number from 1 to 40; dice that are not like `2d6` or `8d6+4`; a damage type or condition not in the game; `adv` that is not `'advantage'` or `'disadvantage'`.

### What comes back

One `save` event per creature, in the order named, then the `damage`, `cond`, `note` and `concentration` events it caused. A called save's `save` event is the engine's usual one (`id`, `abil`, `dc`, `roll`, `total`, `success`, `dice`, `bonus`, `mode` and `why` with Advantage or Disadvantage) with `called: true`, and `secret: true` if asked.

### What each player sees

| | The creature is theirs | Any other creature they can see |
|---|---|---|
| not secret | the whole event: the roll, the bonus, why it had Advantage, the DC, the outcome | `id`, `abil`, `dc`, `success`, `called`; never the roll, the bonus or what modified it |
| secret | the roll and its dice and bonus; no `dc`, no `success` | nothing |
| a creature they cannot see | nothing | nothing |

A creature of theirs that rolls a secret save is not told the outcome by anything else either: its `reroll` and `rescued` parts are left off, and the events that say what was spent to turn it (a Bardic Inspiration die ending) are marked `hush` and not sent to players. What a creature spends is still on its own sheet, which a player can read (a use of Indomitable, a die in their pool), so an attentive player can infer it from the sheet; the call does not hide the sheet.

The attack events of an attack the DM granted Advantage or Disadvantage show `DM grants Advantage` or `DM grants Disadvantage` in `why`, to players as to the DM. A called Dexterity save has no point of origin, so cover never applies to it.

The damage, the conditions and the notes that follow are told as they always are: what a player could see happen. `secret` hides the DC and the dice, not what visibly happens to a creature in view. The DM sees everything. Because the called save is an ordinary `save` event, it is also what the timeline and a player's view are built from; no new event type is told to anyone.

### For the client job

- A "Call for a roll" dialog for the DM: pick creatures (tap tokens, or "all party"), the ability, the DC, a Secret toggle, Advantage or Disadvantage, and optionally damage (dice, type, half on a success) and a condition. It sends one `save`.
- A roll shown to the player as the engine's usual save line, with "DC hidden" for a secret one. A player's `check` for a skill the DM asked for (`askCheck`, scenes.js) is a separate, older action.
- The `adv` toggle on the DM's check and attack controls, which are the DM's own: it never shows on a player's screen.
- Phone-sized screens and touch are part of that job.

### Not covered

A player-initiated request for a save, a roll the player throws themselves (`diceThrow: 'throw'`, docs/specs/dice.md), a duration on a called condition, repeated saves to end it, and an area picked from the map (a spell does that). The DM names the creatures.

## Choices after a roll

A choice after a roll is one the SRD lets a creature make once the dice are seen: spend something to roll again, to add a die, or to take a die off someone else's roll. The engine already stops an action to ask a question and runs it again with the answer. This part says which choices there are, how each becomes a question, who is sent what, and what happens when nobody answers.

### What SRD 5.2.1 gives, and where each stands today

| Choice | The rule (SRD 5.2.1) | Today |
|---|---|---|
| Heroic Inspiration | Reroll any die immediately after rolling it; the new roll stands. With Advantage or Disadvantage only one of the two d20s is rerolled or replaced, and the roller chooses which. | Built for the d20 of a D20 Test (#1312): asked on any attack roll, a failed save, check or Death Saving Throw, and Initiative (`inspireReroll`, question `trigger: 'reroll'`). |
| Bardic Inspiration die | Once within the hour, when its holder fails a D20 Test, roll the die and add it. Spent when rolled. | `assist`: rolled unasked on the first failed attack roll or save it could turn (`rescue`). Checks are the DM's. |
| Peerless Skill (Bard 14) | On a failed check or attack roll, a use of Bardic Inspiration: add the die. Not spent if it still fails. | `assist`: the same `rescue`, attack rolls only. |
| Indomitable (Fighter 9), Disciplined Survivor (Monk 14) | On a failed save, reroll it (Indomitable adds the Fighter level; the Monk pays 1 Focus Point). The new roll stands. | By instruction, `never` or `always` (`reroll`), where the new roll could succeed. Never asked. |
| Tactical Mind (Fighter 2) | On a failed check, a use of Second Wind: add 1d10. Not spent if it still fails. | `manual`. |
| Stroke of Luck (Rogue 20) | On a failed D20 Test, turn the roll into a 20. Once per Short or Long Rest. | `manual`. |
| Dark One's Own Luck (Fiend 6) | On a check or save, add 1d10 after seeing the roll and before its effects. Once per roll; Charisma modifier uses per Long Rest. | `manual`. |
| Seeking Spell (Metamagic) | A spell's attack roll misses: 1 Sorcery Point, reroll the d20; the new roll stands. | `manual`. |
| Empowered Spell (Metamagic) | A spell's damage roll: 1 Sorcery Point, reroll up to Charisma modifier dice (at least one); the new rolls stand. | `manual`. |
| Cutting Words (Lore 3) | A Reaction when a creature the bard can see within 60 feet makes a damage roll or succeeds on a check or attack roll: a use of Bardic Inspiration, the die is subtracted. | `manual`. |
| Boon of Fate | When its holder or another creature within 60 feet succeeds on or fails a D20 Test: 2d4 as a bonus or a penalty. Once until Initiative or a Short or Long Rest. No Reaction. | `assist`: the DM applies it. |
| Legendary Resistance | (docs/specs/legendary.md) | Built: by instruction, or asked of the DM, after every reroll and added die (`resistFailure`). Unchanged. |

Not in this spec: Savage Attacker (the engine keeps the higher roll on the first weapon hit of a turn; choosing the hit is a hit choice, docs/specs/on-hit.md), the Halfling's Luck and Great Weapon Fighting (no choice), and the Luck Blade (not in the pack).

### What it rides on

Everything here is built and stays as it is:

- **`ask` (engine/shared.js)** stops an action by throwing `Pause`. `apply()` puts the game back as it was, keeps the action, the answers so far and the question in `state.pending`, and numbers it. The answer is the `react` action (`{ prompt, take }`, `take: null` to decline), from the asked creature's controller or the DM. The action runs again from the start on the same seed and reads the answers in order. One question waits at a time; while it waits only `WHILE_WAITING` actions are taken (reactions.js).
- **Standing instructions** (`e.reactions`, the `reactions` action, `reactionsOf`): `reroll` features and Heroic Inspiration are already listed there as `kind: 'free'`, `on: 'reroll'`.
- **`askDM`** puts a question to the DM for a creature of the DM's (Legendary Resistance; a hero nobody claimed). Any other creature of the DM's set to `ask` gets a `manual` note and nothing waits.
- **Hit choices** (`hitchoices.js`, Divine Smite) are the same question at a hit (`trigger: 'ownHit'`). They are not changed; a hit choice is asked after the attack roll's own choices are settled.
- **Outside dice** (docs/specs/outside-dice.md): a question for dice is a second kind of `pending` (`ask.kind: 'dice'`, answered by `roll`). Dice and choices take turns in the same `pending.answers`: the dice are asked for first, then the choice. The die a choice then throws (the new d20, the Bardic die, the 1d10) is that spec's stage O1b ("rerolls by instruction, rescue dice"); until it is built the game throws it.
- **`apply()` copies the game only when something could ask** (`mayAsk`). Every new choice with an instruction of `ask` must be counted there.

### The question at a roll

One helper in `engine/rolls.js`, called where `inspireReroll` is called today (the attack roll in `resolve.js` and `hitspells.js`, `savingThrow`, `abilityCheck`, `deathSave`), gathers what the roller may do about this roll and asks once (Q3):

```
ask: { reactor, trigger: 'reroll', roll: 'attack' | 'save' | 'check' | 'initiative' | 'damage', rolled, total,
       failed?: true, dc?, options: [{ reaction, name }] }
answer: { type: 'react', prompt: n, take: <an option's reaction> | null }
```

- It is today's Heroic Inspiration question with more options, so `validPending`, `react`, the view and the client's card keep working. An option's `name` says in plain words what it does and what it costs ("Reroll with Indomitable (+9), 1 use left"); it is all the client needs to draw it.
- **Order, by the SRD's timing.** Heroic Inspiration is "immediately after rolling", so it is on the first card only. A reroll or a replaced die (Indomitable, Disciplined Survivor, Seeking Spell, Stroke of Luck) makes a new roll; if that still fails and choices are left, the card comes again without the one taken. An added die (the Bardic die, Peerless Skill, Tactical Mind, Dark One's Own Luck) is used once on a roll. With Advantage or Disadvantage a reroll or replacement is of one d20 (two options, as Heroic Inspiration's `:0` and `:1`); Indomitable rerolls the save as it does today.
- **After the roller**, each other creature with a choice about this roll is asked, one at a time, in turn order starting after the roller (outside a fight, by id). Legendary Resistance stays last. Reactions to the outcome (Shield at a hit) and hit choices follow as today.
- **When `ask` asks.** At every failure its player is told of, without weighing whether the choice could turn it: the weighing would use numbers the player is not sent (a foe's Armor Class). `always` weighs, as today. Dark One's Own Luck is not tied to failing, but is asked on a failure only (and on every roll under Q4); to add it to a roll that passed is the DM's.
- **Instructions.** `ask` joins the options of every `reroll` feature. The Bardic die its holder carries gets an instruction of its own (id `bardic-die`: `never`, `always`, `ask`), listed while the creature holds one. Defaults by Q1 and Q2, through `dfltPlayer`.
- **Paying.** Uses, points and the die are taken when the choice is taken, in the run that reads the answer; a declined or lapsed question spends nothing. The "kept if it still fails" features give the use back in the same run.
- **A check the engine has no DC for** cannot be told to have failed: under `ask` the card is shown on every such check, the die is added and the use spent, and a `manual` note tells the DM that the use comes back if the check fails.
- **Where the action cannot stop** (no copy was taken) the roll stands and the DM gets the `manual` note Heroic Inspiration writes today.

### Another creature's roll (Cutting Words, Boon of Fate)

A new reaction trigger, `rolled`, in `REACTION_TRIGGERS`: a creature in range makes a roll of the kinds the feature names. The question is a reaction's (`trigger: 'rolled'`, `by`, `roll`, `total`, and `ac` or `dc` where the asked player is sent it), with one option; Cutting Words spends the Reaction and a use, Boon of Fate neither. For Boon of Fate the option has two `modes`, bonus and penalty (`react` already carries `mode`).

- Cutting Words is offered only against a creature the bard sees (the engine's sight) and its party knows of, for a foe's roll (Q7). Its instruction: `never`, `ask`, `askDamage`.
- Boon of Fate has no sight rule, so a creature the party does not know of could set it off. It never does: nothing is asked, and the DM alone is told with a `manual` event.
- The die is rolled after the choice, and the outcome is worked out again from the new total: a hit may become a miss before any damage, a damage roll is cut before Resistance.

### What each viewer is sent

1. **The asked player** gets the question through `viewPrompt` as today. A question holds nothing the roll's own event would not tell that player: their own creature's dice and total; for another creature's attack on one of theirs, `total` and their own `ac` (as Shield's question does); a DC only where the `save` event would send it; for its own attack roll `target` and `hit` (whether the roll hits as it stands, which the `attack` event would tell), where the party knows of the target (#2338); never a foe's Armor Class, bonus or hidden modifier.
2. **Every other player** gets `{ waiting: true }`, and only where the party perceives what set the question off; a question marked `hush` tells them nothing (both as today). `who`, the creature choosing, is added where it is a player's creature of the party, which they are sent, and the roll is not a check or a secret save (#2338); never what is chosen.
3. **Whether a question is asked must not hang on anything hidden.** A roll by a creature the party does not know of, or against a wall or creature players are not sent, asks a party creature only about its own roll. It never asks about the hidden creature's roll, and the count of questions and messages is the same in both worlds. This is the `twin()` of P1 and P5.
4. **A secret roll** (Q4): the card on every roll, no `failed`, no `dc`; the events that say what was spent are `hush`, as a called secret save's are now.
5. **The DM's own choices** (a monster's instruction, Legendary Resistance) are never sent to a player. A question put to the DM is numbered from `askedDM` and has no clock.
6. **The answer.** `reactionAnswered` and the events of what was spent are told as a reaction's are today; nothing new is added to them.

### A player who is away

- **Set aside** (`e.away`, not only asked for): never asked (Q6). Built (#2266): `ask` returns null for it (`notAsked`, engine/shared.js), so an instruction of `ask` reads as `never` and the DM gets a `manual` note naming what could have been used: a reaction, a choice at a hit (once a fight for each), Heroic Inspiration (the DM is not asked either) and the light of Conjure Celestial (which then falls by side). `always` and the rest are taken as before. A player who only asked for a break is still asked. A question the DM puts to itself for Legendary Resistance is unchanged. The note about a reaction for a hero, or a hero's companion, says who is set aside and what to do by hand; after a hit it also says what the reaction would have done, and one that adds to Armor Class and would not have turned the hit is not noted (#2271). A DM's creature on `ask` keeps its own note. A companion run by the same player as a master who is set aside is not asked either (#2269).
  - A question already waiting: nobody can be set aside under it (`stepAway` is refused while the table waits). The DM answers it, with `take: null` to let it stand, and then sets the creature aside. A game saved from before the rule with such a creature's question waiting is answered as it was asked: an answer recorded for it is still read, so no answer is lost or passes to a later question.
  - Which answer is a question's (#2269, DEBT T493; engine/shared.js `recorded`): on a run again the creature is judged first, then the answer is read, so a creature that is never asked takes none. Each recorded answer is marked with its question's trigger, because `claim` and `release` may change who can be asked while the table waits. An unmarked answer comes from a game saved before this, which is finished in the order it was recorded in.
- **Slow or disconnected.** The rules have no clock; the server has one for dice (`packages/server/src/diceclock.js`, stage O2 of outside dice), and it times dice questions only (DEBT T8). P3 makes it time any question put to a player: `askWait` seconds (Q5), then the server sends `{ type: 'react', prompt: n, lapse: true }` as the host, which the engine takes as "Let it stand" and records as answered by the clock. The time left goes to the DM and the asked player only, as `diceClock` does. An absent player's clock still runs, so a table never stalls on an empty seat.
- **The DM** may answer any player's question at once, as today. A question put to the DM waits for the DM.

### The vocabulary (an engine change, made in P4 and P5)

The pack's `reroll` and `onFail` keys say most of it. Three additions, each with its linter and reader lines:

- `reroll.on` (`'save'` when absent; `'spellAttack'` for Seeking Spell, `'d20'` for any D20 Test) and `reroll.set` (Stroke of Luck: the die becomes 20, no new roll). `reroll.dice: 'damage'` with `most: 'cha'` is Empowered Spell (Q8). A Metamagic option may carry `reroll`.
- An `onFail` modifier on `check` (Peerless Skill's shape, paid from `cost` only if it succeeds) is Tactical Mind; `after: true` in place of `onFail` is Dark One's Own Luck (added once the roll is seen).
- `reaction: { on: 'rolled', of: [...], when: 'success' | 'either', within, sees?, dice }` for Cutting Words and Boon of Fate.

### Build stages

Each is one pull request with its tests. "Model" is the size of model the job needs.

| Stage | What | Files | Model |
|---|---|---|---|
| P1 | The one question at a roll, from what the pack already says: Heroic Inspiration, `reroll` features and the Bardic die on one card; `ask` for them and the `bardic-die` instruction; the set-aside rule (Q6, built ahead in #2266). A `twin()` for point 3. No state version change. | `packages/rules/src/engine/rolls.js`, `engine/shared.js`, `reactions.js`, `view-events.js`; `packages/rules/test/`, `packages/server/test/twin-worlds.test.js`; `docs/DEBT.md` | large |
| P2 | **Built (#2324).** The card and the sheet: the roll, its options by name, "Let it stand", the waiting notice, the DM's card; instruction rows on the sheet's Reactions section. Phone and desktop. | `packages/client/reactionprompt.js`, `reactionprompt.css`, `reactionsheet.js`, `packages/client/test/`, `scripts/smoke/prompt.mjs` | medium |
| P3 | **Built (#2326); see its build notes for what is not wired.** The clock for every question put to a player: the `askWait` setting, `react` with `lapse` from the host, the time left on the card. | `packages/server/src/diceclock.js`, `packages/server/src/tables.js`, `packages/server/README.md`, `packages/server/test/`; `packages/rules/src/engine.js`, `engine/dm.js`, `view-fields.js`; `packages/client/reactionprompt.js` | large |
| P4 | The roller's choices that are `manual` today: Stroke of Luck, Tactical Mind, Peerless Skill on checks, Dark One's Own Luck, Seeking Spell, Empowered Spell, and the Bardic die on a check. | `packages/rules/src/content/schema.js`, `content/reader.js`, `content/srd52/classes/{rogue,fighter,bard,warlock,sorcerer}.js`, `engine/rolls.js`, `engine/resolve.js`, `engine/casting.js`, `modifiers.js`; tests | large |
| P5 | **Built (#2347, #2363); see the build notes, and DEBT T537 for the cases left to the DM.** Another creature's roll: the `rolled` trigger, Cutting Words, Boon of Fate, with a `twin()` for a roller the party does not know of. | `packages/rules/src/content/schema.js`, `content/srd52/classes/bard.js`, `content/srd52/feats.js`, `reactions.js`, `engine/rolls.js`, `engine/resolve.js`, `view-events.js`; `packages/server/test/twin-worlds.test.js` | large |

### Build notes: P1 (#2314)

What was settled while building the one question at a roll. Gaps are DEBT T531.

- **Where it lives.** `inspireReroll` and `rescue` (engine/rolls.js) keep their signatures, because the attack roll calls them from `resolve.js` and `hitspells.js`; `savingThrow` runs the card itself. The first card of an attack roll (Heroic Inspiration with the die) tells `rescue` what was settled, for the same creature with no die drawn since.
- **Instructions.** A `reroll` feature: `never`, `always`, `ask`; `never` for the DM's creatures, `ask` for a player's (`dfltPlayer`). `bardic-die`: `never`, `always`, `ask`; `always` for the DM's creatures (what the engine did), `ask` for a player's. It is listed while the creature holds a die: `reactionsOf(e, s)` reads the game's effects, and inside an action the game it runs on (`RUN.s`).
- **The card.** `{ trigger: 'reroll', roll, rolled, total, failed: true, options }`. No `dc` is sent in P1. The attack roll's own code hands `rescue` the d20 and the total (and `hush` at a strike players are told nothing of), so the die's card at a missed attack carries them too. An option's `name` says what it does and costs ("Reroll with Indomitable (+9): spends 1 of 1"). Heroic Inspiration is on the first card; after a reroll that still fails the card comes again without the one taken; the die is added once and closes the card; "let it stand" closes it and nothing set to `ask` is used. What is set to `always` then acts as before.
- **`ask` does not weigh.** The die is rolled if taken, even where it cannot reach the number. `always` weighs, as before.
- **Who is asked.** A creature a player runs, and a party character nobody has claimed (the DM answers). Any other creature of the DM's set to `ask`, a creature set aside, and a roll that cannot stop: a `manual` note for the DM alone, and the roll stands.
- **A secret save (Q4).** The DM's `save` with `secret`: the first card is shown on every roll, with no `failed`. On a roll that had passed, Heroic Inspiration rerolls its d20; anything else taken is not spent. After a `reroll` feature is taken the card comes again without it whether the save had passed, failed, or fails still, so the cards are the same for every outcome; the die closes the card.
- **Existing test changed.** `called-save.test.js`, "a real rescue under a secret save is hushed": Pat's fighter sets `bardic-die` to `always`, since a player's die is now asked for.

P1 comes first; P2 and P3 need only P1; P4 and P5 need P1 and show on P2's card with no client change, because an option is drawn from its `name`.

### Build notes: P2 (#2324)

- **The card** (`reactionprompt.js`): the roll in words, one button for each option (the option's `name`, split at its cost, `optionWords`), and "Let it stand". "Fails" is said only where `failed` was sent. The DM's card names the creature and says who is asked; a player who is answering gives the DM the one-line bar first, as for reactions. Others get the waiting notice.
- **The sheet** (`reactionsheet.js`): a row for each `reroll` feature and, while the creature holds one, for the Bardic die, with never / always / ask. The Reactions tab counts the die.

### Build notes: P3 (#2326)

- **The setting** `askWait` (60 when absent, 30, 120, 0). No state version change: nothing new is kept but the setting, and a server that does not know it runs the table without a clock.
- **Two waits.** A question for dice keeps its own `outsideWait` and lapse (docs/specs/outside-dice.md); `askWait` times every other question put to a player. One clock runs them (`diceclock.js`).
- **The lapse** is `{ type: 'react', prompt, lapse: true }` with `ctx.host`. It is refused from anyone else, and for a question with the DM's number (`n < 0`) or about a creature no player has any more (released while the table waited). It is an undo step; `reactionAnswered` says `by: 'clock'`; the journal's file is ended, as for dice (DEBT T476).
- **The time left** is the `diceClock` frame, to the DM and the asked player only. `reactionprompt.js` draws it from `clock(frame)`.
- **In the page:** `app.js` hands the frame to the card; the DM chooses `askWait` beside the dice's wait (not offered solo), and players read it in the table's rules.

### Build notes: P4 (#2327)

Built: the Bardic die on a check, Tactical Mind, Peerless Skill on checks, Dark One's Own Luck, Stroke of Luck (saves, checks, attack rolls, Death Saving Throws) and Seeking Spell. Still `manual` (DEBT T533): Empowered Spell.

- **Vocabulary.** `reroll.on` (`d20`, `spellAttack`) and `reroll.set`; `dice` and `most` wait for Empowered Spell. `onFail` may be on `check`; `after: true` (with `cost`) is an added die not tied to failing, on `check` or `save`.
- **Instructions.** A feature whose modifier adds a die for a use has a row under the feature's id: `never`, `always`, `ask`; a player's creature `ask`; the DM's `never`, but `always` for Peerless Skill, which the engine already took on an attack roll.
- **A check.** With a DC the player is told of, the card is shown where it failed, as at a save. With no DC, or a secret one, it is shown on every check, under `always` too. On a secret check that had passed, what is taken is rolled and added but not spent, so the total tells nothing.

### Build notes: the words around a choice (#2338)

- **The others' line** is one: the waiting bar, "Jed is choosing…" where `who` was sent, "Waiting for a choice…" where not. The turn chip and the note over the die no longer repeat it. A wait for dice is as it was.
- **An attack's card** carries `target` and `hit` (the roll against that creature's Armor Class and cover as they stand, before anything answers a hit), sent only where the party knows of the target: the roll's own `attack` event tells its roller both. "Let it stand" has the weight of the reroll, and the focus.
- **A time that ran out** is one log line, to the DM and the player asked: the lapse's `reactionAnswered` carries `trigger`, is sent to that player, and is kept when the action stops at another question.

### Build notes: P5 (#2347)

Built: the `rolled` trigger and its vocabulary, Cutting Words at a foe's attack roll that hits (`reactToRolled`, engine/resolve.js), the card's words for it, and the `twin()`. Left (DEBT T537): Cutting Words at a check and at a damage roll, and Boon of Fate, which stays `assist`.

- **Vocabulary, beyond what the section above states.** `dice` is dice, or `{ die: <feature id> }`: the die that feature's action hands out, read from the creature when the question is asked, because Bardic Inspiration's die grows with the class and `derive.js` puts no column into a reaction. `cost` names the feature a use is spent of (Cutting Words: `bardic-inspiration`). `free: true` is a reaction that spends no Reaction (for Boon of Fate). A spell may not state `rolled`.
- **Instructions.** `never`, `ask`; `askDamage` is listed only for an entry whose `of` has `damage`, which Cutting Words' does not until damage rolls are built. `never` for the DM's creatures, `ask` for a player's.
- **The question.** `{ trigger: 'rolled', by, roll: 'attack', target, attack }`, with `total` and `ac` only where the attack is at a creature of the asked player's. One option, whose `name` says the die and what is spent. It is asked after the roller's own choices and before the target's reaction to the hit. Nobody is asked about a Critical Hit, which hits whatever is taken off.
- **Who is asked.** In turn order after the roller. A bard a player runs; the DM's bard set to `ask` gets a `manual` note. Only about a foe (Q7) the bard sees and its party knows of (`seesFor`); a reaction with no sight rule tells the DM alone of a roller the party does not know of.
- **The twin** (`packages/server/test/twin-rolled.test.js`): in the dark, a goblin the party does not know of hits another within 60 feet of the bard in one world and misses in the other. It fails with the sight rule taken out.
- **Open: Boon of Fate.** "Once until Initiative or a rest" has no place to be kept: a feat has no `uses`, and no recharge is tied to Initiative.

### Build notes: P5, checks (#2363)

- **Built:** Cutting Words at a foe's ability check that succeeds (`abilityCheck`, engine/rolls.js). `reactToRolled`, `seesFor` and `knownTo` moved down to `engine/rolls.js`; `encounter.js` and `world.js` lend the last two on. The question is `{ trigger: 'rolled', by, roll: 'check' }`: no total and no DC, as a check is at no creature. It is asked after the roller's own choices, and the die comes off the check's `total` before the action judges it.
- **Only where the players are told the DC.** A check with no DC, or a secret one (the DM's `check`, Search, Study), is the DM's by hand: asking only on a success would tell the bard's player that it passed.
- **The twin** has a check: a goblin the party does not know of gets out of a grapple in one world and fails in the other. It fails with the sight rule taken out.
- **The card** names what was rolled (`triggerText`, `client/reactionprompt.js`): an ability check, a saving throw, damage (with its target where the question names one), or the attack. Where the option has `modes` an attack may have missed, so it says "attacks", not "hits".
- **Damage rolls** (Q7, `askDamage` only): a weapon hit's damage (`strikeDamage`, engine/resolve.js; the question names its target) and a damage step's (`effects.js`, through the kit's `rolled`; it names no target, as whether a roll is shared hangs on how many were caught), before Resistance, off the first part and then the next. A roll shared by an area is asked about once, at the first creature the party knows of that takes it, and comes off it for every creature from there on; one the party does not know of that was damaged before that keeps the whole roll (the DM's). A damage roll at a creature the party does not know of asks nobody. Nobody is asked at a wall or an object, nor by the preview of a hit.

### Build notes: P5, Boon of Fate (#2363)

- **The vocabulary** gains `once: true` on a `rolled` reaction: `derive.js` gives the feature one use (`uses: { max: 1, recharge: 'short', initiative: true }`) and names it as the reaction's `cost`. A rest gives it back as any use; rolling Initiative does (engine/features.js). No new field of a creature; a saved character that has the feat and a sheet gets the reaction as it loads (no state version of its own: the shape is the same).
- **Asked** at any creature's attack roll, check or saving throw within 60 feet, its holder's own too, passed or not, until the use is spent. The option has the two `modes`, one button each. Nobody is asked about a Critical Hit or a natural 1 on an attack, or about an attack at or by an object.
- **Only about a roll the asked player is sent.** Another creature's secret roll (the DM's secret save, a party member's too; the DM's `check` of one with a DC; Search and Study; a check at an object, whose DC players are not told) and any check of a creature that is not the party's but an escape from a grapple ask nobody: the DM alone is told. This holds for Cutting Words too, so a foe's Hide or other check is the DM's by hand. A creature's own secret roll still asks it.
- **Hidden.** A roller or target the party does not know of asks nobody about it; the DM alone is told. The twin has a check.
- **Open:** a Death Saving Throw and Initiative are D20 Tests the game does not ask at; the DM applies the dice. A check or save with no event of its own is not asked about either. The log's line for the dice does not say whether they were added or taken off.

### Build notes: the roll card names the roller (#2343)

- **The card** is one line in every case: "Jed Skydancer, Fire Bolt: 5 on the die, 16 to hit Animated Armor 1. It misses." The weapon or spell is the question's `attack`, put there by `aimed` (engine/resolve.js) and sent only with `target`. A save, check or Initiative names none; so does a strike at a wall or an object.
- **"A new roll must be used"** is said only where an option is a reroll; with a die to add beside it, "If you reroll, the new roll must be used."
- **The log** shows a time that ran out on a roll's card at once and moves it under that creature's next roll (`logview.js`; the record keeps the engine's order). Where one action makes several rolls, the line goes under the first of them.
- **The name over the creature** a question is about is kept as an armed action's target's is (`labels.js`, `asked`), for the player asked and the DM.


### Left out of choices after a roll

- An answer that names a creature or a place: Chromatic Orb's leap (DEBT T429), Sanctuary's new target (W47), the movement owed after an Opportunity Attack (T93). Each is its own job on the same `ask`.
- A player throwing the dice of a roll inside someone else's action (DEBT T6, T10): outside dice, stage O1b.
- Heroic Inspiration on a die that is not a d20, Savage Attacker's choice of hit, and a rider asked at the hit (T122): the DM's, or docs/specs/on-hit.md.
- The monster AI weighing a choice: a DM's creature goes by its instruction.
