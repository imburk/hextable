# Spec: hands (drawing and stowing weapons in a fight)

Status: Draft (written by an agent for #1982; not reviewed by the design owner). Docs only: nothing here is built. The rest of R10 of
[`rules-expansion.md`](rules-expansion.md) (its build table: "Equipment states, hands, charges; attacks derived from what is held"), whose
Decision 6 says "Hands are tracked". Checked against main on 20 December 2026 (state version 35): the code claims below are as of then.
Every rule is from `reference/srd52/srd52-flow.txt`; the numbers in brackets are its lines.

## In plain words

- Today a character can attack with every weapon on its sheet, whatever it is holding, and cannot change what it holds once a fight
  starts. A fighter shoots a longbow, swings a greatsword and throws a javelin in one turn at no cost.
- With this built, the engine knows what is in each hand. A weapon must be in hand to attack with it. Drawing or stowing one costs what
  the SRD says: one for free with each attack of the Attack action, one more as the turn's free object interaction, any more by the
  Utilize action. A thrown weapon is drawn as part of its throw. Outside a fight it all costs nothing.
- The player sees a Hands row (what is held, with Draw and Stow and what each would cost), and a weapon not in hand is still listed among
  the attacks: a tap on it draws and attacks in one go when the rules allow that.
- A creature that falls Unconscious drops its weapons, and picks them up again as it would draw them.
- Monsters played from a stat block are not touched: their attacks are their own (Decision 9).

## What the SRD says

- **Attack action** (32702-32711): "You can either equip or unequip one weapon when you make an attack as part of this action. You do so
  either before or after the attack. If you equip a weapon before an attack, you don't need to use it for that attack. Equipping a weapon
  includes drawing it from a sheath or picking it up. Unequipping a weapon includes sheathing, stowing, or dropping it."
- **One free interaction** (1587-1592): "When time is short, such as in combat, interactions with objects are limited: one free
  interaction per turn. That interaction must occur during a creature's movement or action. Any additional interactions require the
  Utilize action". Again at 1796-1804. An object is "a discrete, inanimate item like a window, door, sword" (1582-1583).
- **Utilize** (34542-34547): "You normally interact with an object while doing something else, such as when you draw a sword as part of
  the Attack action. When an object requires an action for its use, you take the Utilize action."
- **Shield** (21164): "Utilize Action to Don or Doff". "wield only one Shield at a time" (20993-20994).
- **Two-Handed** (20392-20395): "requires two hands when you attack with it". **Versatile** (20397-20402): "can be used with one or two
  hands"; the bracketed damage "when used with two hands to make a melee attack".
- **Thrown** (20383-20390): "you can draw that weapon as part of the attack". A Melee weapon without Thrown that is thrown is an
  improvised weapon (33633-33637).
- **Ammunition** (20310-20321): "Drawing the ammunition is part of the attack (you need a free hand to load a one-handed weapon)."
- **Light** (20337-20347): after an attack with a Light weapon in the Attack action, "one extra attack as a Bonus Action later on the
  same turn. That extra attack must be made with a different Light weapon, and you don't add your ability modifier to the extra attack's
  damage unless that modifier is negative." Two-Weapon Fighting (20131-20138) adds the modifier back. Nick (20430-20433) is a mastery.
- **Loading** (20349, 20353-20356): one piece of ammunition per action, Bonus Action or Reaction. Built (#435, #436); not changed here.
- **Unconscious** (34522-34525): "you drop whatever you're holding". Fear (26746-26748) makes a creature "drop whatever it is holding".
- **A free hand** is also asked for by a grapple (33494, 34513) and by spell components (23717-23722, 23724-23731, 23737-23741).

## Where we are (the code as read)

- `derive.js`, `weaponAttacks` (inside `derive`): one attack record for each id in `sheet.weapons` and for each magic weapon item with
  `equipped: true` (`item-<id>`), plus `<key>-two-handed` for a Versatile weapon while no Shield is held and `<key>-thrown` for a Thrown
  one. A weapon id listed twice makes two records with one id. The record's `shield` comes from `sheet.shield` without `shieldStowed`, or a
  worn magic Shield item. Nothing says which weapon is in a hand.
- `weapons.js`: `handsFull(s, e, atk, grapple)` knows a Shield (`e.shield`) and creatures held by a hand (`handHolds`). It refuses a
  Two-Handed weapon with a Shield, and a Two-Handed or `-two-handed` attack while a hand holds a creature. `attackRefusal` is `handsFull`
  and Loading. Its header says a monster's stat-block attack "is held to none". DEBT T60 (4) and (8): two weapons in two hands, or a
  Two-Handed weapon beside another weapon, are not checked; T60 (2): the Light extra attack is not offered.
- `imbue.js`: `armed(s, e, atk)` reads a record through the lasting `imbue` parts, by `weaponKey(atk)` (the record's id without
  `-two-handed` or `-thrown`). It asks nothing about hands.
- `engine/characters.js`: `equip` (magic items and plain suits) is refused in a fight ("can't change what they wear in the middle of a
  fight"; its comment: "drawing a weapon in a fight is not built"). `shield` puts a Shield away or takes it up: the Utilize action in a
  fight, free outside one (#449). `interactionOf`, `interaction` and `pay` keep the turn's free object interaction in
  `s.encounter.flags.interact`, then charge Utilize; `pass`, `drop`, `pickUp` and `use` share it. `freeHandForShield` counts only holds.
- `engine/attacks.js`, `attack`: `attackRefusal` twice (before a fight is started, and with `pooled`), then `need`, `payAction`, the pool
  of Extra Attack in `budget.attacks`, `budget.loaded`. A thrown weapon stays where it was: it can be thrown again for ever.
- `reactions.js` (the Opportunity Attack, the Unarmed grapple) and `engine/resolve.js` (Retaliation) pick with `steadiest` among attacks
  `handsFull` allows. `ai.js` filters every weapon pick through `attackRefusal` (`confusedStep`, `weaponScore`, the attack steps) and
  never sends `shield` (T60 (8)): an AI character plays with what the engine allows and takes Dodge when nothing is allowed.
- `engine/sheets.js`: `makeEntity` makes a creature from a record; `carryPlay` keeps play state across a remake (its list: `cond`,
  `light`, `riding`, `coins`...). `engine/resolve.js` sets Unconscious at 0 Hit Points; `engine/rolls.js` `condition` sets it otherwise.

## The decisions

### Decision 1: hands are play state on the creature, not a sheet field

A creature made from a sheet has `e.hands`: a list of at most two **weapon keys** (`weaponKey` of one of its attack records: a weapon id
of the sheet, or `item-<id>`), the weapons in its hands. The same key twice is two copies, allowed only if the sheet lists the weapon
twice. A Shield is not in the list: it stays where it is (`e.shield`, from `shieldStowed` or the item's `equipped`), because Armor Class
is derived from it. Hands in use are `e.hands.length`, plus one for a Shield, plus one for each creature held by a hand; two at most.

- Why not the sheet: what is held changes many times a turn, and a sheet change remakes the creature (`resheet`). The sheet builder, the
  Fantasy Grounds import and a portable character file need not know of it. It is kept as `light` and `riding` are, in `carryPlay`,
  which drops a key whose record is gone (a weapon taken off the sheet).
- A new creature, and every saved one, gets `defaultHands(e)`: the first weapon of the record (a held magic weapon before the sheet's
  plain ones); with no Shield, if that weapon is Light and another Light Melee weapon is carried, that one too; with no weapon, nothing.
- All attack records stay, as `derive` makes them today: "attacks derived from what is held" is done by refusing, in one place, so
  reaction instructions, hit choices, `imbue` parts and the screens keep the ids they have. A creature with no sheet (a monster, a
  hand-typed creature) has no `hands` and is held to nothing new.

### Decision 2: what an attack needs of the hands

`handsFull` (the one place, as #435 made it) refuses, for a record that names a weapon, on a creature with `hands`:

1. **Not in hand.** The weapon's key is not in `e.hands`: "Longbow is not in hand. Draw it first." Not a thrown record (3).
2. **Two hands.** A Two-Handed weapon (not a Lance while riding, `twoHandedUnlessMounted`, as today) and a `-two-handed` record need
  the weapon to be the only thing in use: no Shield, no other weapon, no held creature (20394-20395, 20399-20402). Holding one costs
  one hand; only the attack needs two.
3. **Thrown.** A `-thrown` record is allowed with the weapon in hand, or with a hand free to draw it "as part of the attack"
  (20386-20387). Either way the weapon is in no hand after the throw, hit or miss.
4. **Ammunition in one hand.** A weapon with Ammunition and without Two-Handed (Sling, Blowgun, Hand Crossbow, Pistol) needs the other
  hand free of weapon, Shield and held creature (20317-20318). Today a Sling beside a Shield is allowed: this is a change (question 2).
5. **Grapple and Shield.** A new grapple with a hand (33494, 34513) and taking up a Shield (`freeHandForShield`) count weapons in hand.
  This amends `grapple-shove.md`, Decision 4 ("a sword in hand does not refuse a grapple"): the sword is stowed first (Decision 4).

An Unarmed Strike and a spell's own blade (the `arm` step) name no weapon and are held to none of this. A property a magic item adds
is still not read (T60). Great Weapon Fighting (20125-20129) may read rule 2 when it is built.

### Decision 3: `wield`, and what it costs

`{ type: 'wield', actor, draw: key }` or `{ ..., stow: key }`, by the creature's controller or the DM, for a creature with `hands`.
`draw` needs the weapon on the creature and a hand not in use; `stow` needs it in hand. One weapon each action.

| When | Cost | SRD |
|---|---|---|
| Outside a fight, or a creature not in it | none | time is not short (1589) |
| In a fight, on its turn, an Attack-action attack's change unused (Decision 4) | none: it is that attack's | 32706-32709 |
| ... else the turn's free interaction unused (`flags.interact`) | the free interaction | 1589-1591 |
| ... else | the Utilize action (`need`, `payAction` as `pass` does) | 1591, 1801-1802 |
| In a fight, not its turn; down or Incapacitated | refused | 1591 |

The engine takes the first that applies, as `pass` and `pickUp` do; `wieldCost(s, e)` (beside `interactionOf`, exported through
`engine.js`) answers `{ why, time: null | 'attack' | 'free' | 'action' }` so a screen can say the cost before the tap. Dropping by
choice costs what stowing costs (32711), so there is no player's `drop`. A Shield stays the `shield` action (21164). `equip` stays
outside a fight; its refusal for a weapon item in a fight points to `wield`. The DM may add `free: true` (no cost, any turn) and may
send `{ drop: key }`: a DM tool to apply what the engine does not (Fear, Command, Heat Metal), never the creature acting.

### Decision 4: the Attack action's equip or unequip

Each attack made **as part of the Attack action** (the action itself, Extra Attack's pool, Haste's Attack action; not a Bonus Action
attack, Flurry of Blows, a Reaction or an attack a spell makes) carries one change, "before or after the attack" (32706-32709):

- **Before**: `attack` takes `first: { draw: key }` or `first: { stow: key }`. The change and the attack are one action: everything is
  checked with the hands as they would be, and a refusal changes nothing. The weapon drawn need not be the one used (32709-32710).
- **After**: an attack made without `first` leaves `budget.swap: true`; the next `wield` uses it. It lasts until the creature's next
  attack (which has its own) or the end of its turn: the SRD says "after", not "immediately" (question 1). Moving does not end it.

So a fighter with Extra Attack holding a longsword and a Shield may stow the sword after the first attack and draw a javelin before
the second; the longbow still waits for the Shield to come off (Utilize, already built).

### Decision 5: a creature that drops what it holds

When a creature with `hands` gains Unconscious (both places that set it), its weapons leave its hands (34524-34525) and go to `e.loose`:
`[{ key, at }]`, `at` being where it was. The donned Shield stays (it is doffed as armour is, 21164; question 3). A loose weapon is
drawn as any other ("picking it up", 32710) by its owner, within the reach `pickUp` uses; from further: "Longsword lies where Brenna
fell." Copies are counted here: a key can be drawn from the person only while the sheet lists more copies than are loose. The DM's
`drop` puts a weapon there too. A creature that leaves the map with loose weapons: a `manual` event tells the DM they were left.
Another creature cannot pick one up (not built; a DEBT line): the DM uses `give`.

### Decision 6: thrown weapons, counted (last, and only if the owner agrees: question 4)

Until this stage a thrown weapon only leaves the hand, and another is drawn with the next throw, uncounted as ammunition is (T60 (3)).
With it, the thrown weapon goes to `loose` at the target's space, the copies rule of Decision 5 holds, the sheet builder gets a count
for a weapon (`sheet.weapons` lists an id once per copy; `derive` makes one record per id), and the DM has `wield { gather: true }` to
put every loose weapon back on its owner outside a fight: the SRD gives no rule for recovering thrown weapons, so it is the DM's call.

### Decision 7: the Light property's extra attack

`attack` takes `extra: true`: the Bonus Action, on a turn whose Attack action has made an attack with a Light weapon
(`budget.light`: the keys used), with a Light weapon in hand that is **another** weapon (another key, or the second copy of the same
key in hand), melee or thrown (20339-20343). Its damage leaves out the ability modifier `armed` gave the record unless that is negative
(20343); the feat `two-weapon-fighting` keeps it (20135-20138; the feat's tier is then raised in `feats.js`). No change of weapon comes
with it (it is not part of the Attack action). A Hand Crossbow is Light but needs the free hand of Decision 2, rule 4. Nick waits for
Weapon Mastery (T60 (1)). This strikes T60 (2).

### Decision 8: built characters the monster brain plays

`ai.js` keeps filtering through `attackRefusal`, so it never sends a refused attack. It gains one step: `readyBy(s, e, atk)`
(`weapons.js`, pure) answers the one change that would make a refused attack allowed (`{ draw }` or `{ stow }`), or null; when the
brain's best attack is refused only for its hands and `readyBy` has an answer, it sends the attack with `first`. When only a Shield
is in the way and nothing else is allowed, it sends `shield` (T60 (8)). It does nothing cleverer: no stowing ahead of a turn.

### Decision 9: monsters stay as today

A stat-block action names no weapon (`atk.weapon` unset; a monster has `e.actions` or flat attacks) and has no `hands`. The SRD's own
stat blocks swap weapons at no cost: "three attacks, using Shortsword or Light Crossbow in any combination" (Assassin, 43990-43991),
"two attacks, using Scimitar and Pistol in any combination" (44296). Reading hands into them would break their Multiattack, as T60
says of Loading and Heavy. A monster that falls Unconscious drops nothing the engine knows of; that is the DM's, as today.

### Decision 10: what players are sent

`hands` and `loose` are `sent` in `view-fields.js` for a party creature (what a companion holds is seen). The event
`{ type: 'hands', id, hands, drew?, stowed?, dropped?, by: 'attack' | 'free' | 'utilize' | 'thrown' | 'fell' | 'dm' }` goes to players
as the `shield` event does (`view-events.js`): for a creature they see, never for one the party does not know of. A refusal names only
the actor's own weapons. The twin: a built creature the party does not know of draws, stows, throws and falls Unconscious in one world
and stands still in the other; every player is sent the same bytes.

### Decision 11: the client

- **Hands row** on the Attacks tab (above the attacks, one line on a phone): a chip for each hand ("Longsword", "Shield", "empty", a
  held creature's name). A tap on a weapon chip offers Stow; a tap on an empty one lists the weapons carried, each with its cost from
  `wieldCost` ("free with your attack", "free: your one interaction", "Utilize action"). The Shield chip opens the row built in #453.
- **Attacks not in hand** are listed dimmed with "sheathed" (or "lies 15 ft away"). When `readyBy` answers, the tap sends the attack
  with `first` and the button says "Draw and attack"; when it does not, the tap opens the Hands row with the engine's sentence.
- A log line and an undo label for `wield` and the `hands` event ("Brenna draws her Longbow"). A new control checks `skipping()` first
  and keeps its state, as the brief asks. Checked at 1280x800 and 390x844 with touch; a smoke pass `hands`.

### Decision 12: a lit light takes a hand (default; the lead's ruling, #2015)

Only where the table rule `weaponsInHand` is on; with it off nothing changes. Reversible: it is one set (`HELD_LIGHTS` in `weapons.js`) and one count (`othersOf`).

- A creature that keeps hands and carries a lit light whose `item` is a held one (`torch`, `lamp`, `hooded-lantern`, `hooded-lantern-lowered`; `content/lights.js`) holds one more thing. It counts in `handsUsed`, in rule 4's "other hand in use", in rule 3's "a hand free to throw", in rule 2's "another hand in use" for a Two-Handed attack, and in a new grapple's count (Decision 2, rule 5). With a weapon and a Shield the hands are full, so a second weapon cannot be drawn (`wield` is refused "has no hand free"). Decision 2 stands: a two-hander still holds one hand.
- A light the DM gave as radii (no `item`), and a Candle, take no hand. Putting the light out (`setLight` with `item: null`) frees the hand.
- The Hands row shows it as a chip, "Torch (lit)" (the light's name, a Lantern's hood left off), after the Shield; its summary line on the sheet names it too.
- It refuses no attack by itself: a weapon already in hand beside a Shield and a lit Torch still strikes (nothing refuses a full hand for being over full; lighting a torch is not held to the hands).

Also (#2015, KT47 finding 7): with `loadBesideShield` off, a one-handed Ammunition weapon not in hand on a creature that carries a Shield is refused for the Shield, not for "not in hand", since drawing it would not help: "A Sling needs a hand free of your Shield to load (table rule)." The dim attack row says "Shield in the way (table rule)", and the Hands row's Draw offer for it carries the same words. With the house rule on, or with the weapon already in hand (the words of rule 4 as before), nothing changes.

## What is handed to the DM

A `manual` event (a to-do card) for: a creature leaving the map with loose weapons (Decision 5). No card for the rest; these stay the
DM's with the tools named: a spell or effect that makes a creature drop a weapon (the DM's `wield { drop }`); another creature taking a
loose weapon (`give`); whether an Unconscious creature keeps its Shield (`shield`); a hand-typed creature's hands; where a thrown
weapon really lands on a miss (Decision 6 puts it in the target's space). Each is a DEBT line when its stage lands.

## Saved games

The state version stays 35. The step in `migrate.js` is idempotent: it runs on every load and leaves a whole list alone, so a saved game gets its hands without a bump (a bump would change the 21 test files that pin 35). Every party character (`kind: 'pc'`) with a `sheet`, no whole list and a weapon to hold gets `hands: defaultHands(e)` (one whose record names no weapon is left as it is, as `makeEntity` leaves it, so a save and a load give the same creature); nothing else changes, so a saved
fight goes on with the first weapon in hand. `loose` and `budget.swap` and `budget.light` are optional and need no migration. No
sheet field is added, so characters in files and offers are untouched.

## Build stages

Each is one engine-M pull request unless it says client; in this order, because a weapon must be drawable before it can be refused.

| Stage | What | Files (besides its test) | Tests |
|---|---|---|---|
| **R10a** | `e.hands`, `defaultHands`, `handsUsed`, `readyBy` (pure, unused yet); `makeEntity` and `carryPlay`; the migration step (version stays 35); `wield` with the free interaction and Utilize, and the DM's `free`; `wieldCost`; the `hands` event and views; undo label. Nothing is refused yet | `weapons.js`, `engine/sheets.js`, `engine/characters.js`, `engine.js` (exports), `migrate.js`, `view-fields.js`, `view-events.js`, `history.js` | default hands for each pregen; draw and stow cost nothing outside a fight, the interaction then Utilize in one; refusals change nothing; migration golden; the twin |
| **R10b** | `attack.first` and `budget.swap` (Decision 4); a thrown weapon leaves the hand | `engine/attacks.js`, `weapons.js`, `engine/characters.js` | each order of two attacks and two changes; not with a Bonus Action attack or a Reaction; a refused attack leaves the hands as they were |
| **R10c** (client) | The Hands row, costs, the log line (Decision 11, without the dimmed attacks' refusal) | `packages/client` | smoke `hands`, both sizes. Built (#1998) |
| **R10d** | `handsFull` reads `hands` (Decision 2); `equip`'s message; "Draw and attack" (a small client part). Strikes T60 (4) and (8); a build note in `grapple-shove.md` | `weapons.js`, `engine/characters.js`, `packages/client/actionpanel.js`, `docs` | each rule of Decision 2; the Opportunity Attack takes what is in hand, else the Unarmed Strike; every existing test changed is named in the pull request with why |
| **R10e** | Unconscious drops weapons; `loose`, copies, picking up; the DM's `drop` (Decision 5). Built (#2006) | `engine/resolve.js`, `engine/rolls.js`, `engine/characters.js`, `weapons.js`, `view-fields.js` | 0 Hit Points and Sleep; pick up with an attack's change; too far; the twin gains the fall |
| **R10f** | The brain: `first` and `shield` (Decision 8) | `ai.js` | an AI archer with a sword draws it when a foe closes; a Shield and a Greatsword; replays pinned to main still pass |
| **R10g** | The Light extra attack (Decision 7), with its button | `engine/attacks.js`, `engine/resolve.js`, `weapons.js`, `content/srd52/feats.js`, `packages/client/actionpanel.js` | damage without and with a negative modifier; Two-Weapon Fighting; same weapon refused; no Bonus Action left |
| **R10h** | Thrown weapons counted (Decision 6), if agreed | `engine/attacks.js`, `derive.js`, `engine/characters.js`, `packages/client/buildsheet.js` | two daggers, three throws; the DM's gather |

Between R10a and R10d the engine keeps hands and does not yet hold attacks to them: R10a's DEBT line says so, and R10d strikes it.

## Build notes

**R10a (#1987).** Built: `e.hands` (`makeEntity`: a party character whose record names a weapon, and no field when it names none; `carryPlay` and `setSheet`: a built character, the empty list when it holds nothing; the migration: a party character with a sheet and a weapon to hold, no more; `editCharacter` remakes as a refresh does, so it keeps what was held), `defaultHands`, `handsUsed`, `heldRefusal` (Decision 2, rules 1 to 4, asked of a list of hands) and `readyBy` in `weapons.js`; `wield { draw | stow, free? }` and `wieldCost` in `engine/characters.js` (`wieldCost` is `interactionOf` until R10b adds `time: 'attack'`); the `hands` event, told to the party in full and to anyone who sees the creature as "it drew" or "it stowed"; the undo label. Settled on the way:
- `hands` is `sent` (Decision 10), so every view hash changes: `starters-built-golden.test.js` reads it back as it was (its `old()` replacer drops the key, with a comment; the golden is not re-recorded).
- The state version stays 35 (the lead's decision, V126): the migration step is idempotent (it runs on every load and leaves a whole list alone), so a saved game gets its hands without a bump, and the 21 test files that pin 35 and the version read-back in `e23-replay.test.js` are untouched.
- The DM's `{ drop: key }` and `loose` are R10e. A creature that is down is refused `wield` unless the DM sends `free: true`.
- A hand-typed record that names weapons given to `addCharacter` is given `hands` as a built one is (the engine cannot tell it from a sheet's record until the sheet is set); `editCharacter` keeps what was held (refresh.test.js holds it to the same fields as a refresh). DEBT T413.

**R10b and the engine part of R10d (#1993).** Built: `attack.first` (`{ draw: key }` or `{ stow: key }`, checked as `wield` checks it; every check of the attack is asked of the hands as they would be, through a `hands` argument of `handsFull` and `attackRefusal`, and the change is made only when the attack is); `budget.swap`, which `wield` takes first (`wieldCost` answers `time: 'attack'`, the event says `by: 'attack'`); a thrown weapon in hand leaves it as the throw is made (`{ type: 'hands', hands, by: 'thrown' }`, before the attack event; one drawn as part of its throw changes nothing and no event is sent); `handsFull` reads the hands (rules 1 to 5; `freeHandForShield` too) at a table whose rule `weaponsInHand` is on (the first note below); `equip`'s refusal in a fight points to `wield` for a magic weapon item that has an attack record, and is word for word what it was for anything else. The Opportunity Attack, Retaliation and the reaction of addition I needed no change: they pick among what `handsFull` allows, so with the rule on they take a melee weapon in hand, else the Unarmed Strike (which names no weapon). The client's "Draw and attack" and the Hands row are not in this stage. Settled on the way:
- **Enforcement is a table rule, off by default (the lead's decision, V126).** `weaponsInHand: ['off', 'on']` in `SETTINGS` (`engine/dm.js`, set by the DM's `setting` action, words in `SETTING_TEXT`, `sent` in `view-fields.js`; absent means off, so no migration). `handsHeld(s)` in `weapons.js` reads it, in two places only: `handsFull` (rules 1 to 4 through `heldRefusal`, and the weapons counted by a new grapple) and `freeHandForShield`. Off, `handsFull` answers exactly what it did before hands were kept, so the starters and every test play as before (Brenna's Javelin beside sword and Shield, Pip's Shortbow), and the Opportunity Attack is the first allowed melee weapon, in hand or not. The reason: until the client can draw (R10c) and the brain does (R10f), a table with the rule on has weapons nobody can reach. Everything else here is on at every table and refuses no attack that went before: `attack.first`, `budget.swap`, a thrown weapon leaving the hand (off, the next throw or blow with a weapon it carries goes all the same: hands are bookkeeping), `inHand`, the refusal of `wield` in a form, `equip`'s words. `heldRefusal` and `readyBy` answer whatever the rule is, for a screen that wants to show what the rule would say. The client has no control for the rule yet (R10c): until then only the `setting` action turns it on.
- **Order of refusals.** The refusals `handsFull` already made (a held creature, a Shield with a Two-Handed weapon) come first and keep their words; the hands are asked after them. So a Longbow with a Shield on still says to put the Shield away, not "not in hand".
- **Question 2 is one line**: `LOADS_BESIDE_SHIELD` in `weapons.js`, false (the SRD's words: a Sling or Hand Crossbow beside a Shield is refused). Set to true, a Shield is no longer in the way of loading; a second weapon or a held creature still is.
- **A Dart** (a Ranged weapon with Thrown: its one record is the throw) is held to rule 3 and leaves the hand, as a `-thrown` record does (`isThrow`). R10a's `heldRefusal` read only `-thrown`.
- **A Bonus Action attack** carries no change (`first` is refused with it) and leaves none; it also does not end a change the Attack action left for after ("until the creature's next attack (which has its own)": it has none of its own). An attack at a wall (`hitWall`) leaves a change for after and takes no `first`. Question 1 is still open; this is its default.
- **Outside a fight** an attack's `first` is made at no cost and the fight then starts (the attack itself is made on the creature's turn, as before); with `strikeFirst` the attack is made with it. The event says `by: 'free'`, as `wield` says outside a fight: there `'free'` means only that it cost nothing (R10a's review, note 3; the spec's list has no word for "no cost at all", and the client's log line need not tell them apart).
- **`budget.swap` and what is sent.** The turn's budget is sent whole to the players whose turn it is (`view.js`), so `swap: true` after an attack changes that view. It is written only where it can mean something: for a creature that keeps hands and carries a weapon. `starters-built-golden.test.js` reads it back as it was (its `old()` replacer drops `swap: true`, with a comment; the golden is not re-recorded). A marker written only when the change is used was looked at and not built: it needs to know that an attack of the Attack action was made this turn, and nothing the engine keeps today says that apart from a Bonus Action attack, a spell's attack or a grapple.
- **After review.** `first` with a Bonus Action attack is refused before the attack could start a fight (it was checked only once the fight's budget was known; Flurry of Blows still is). A thrown weapon leaves the hand before the reaction of addition I (`reactToAttacker`), in `attack` and `hitWall`: the throw is begun and paid for, so the weapon has left even if the thrower is dropped before the roll.
- **R10a's review, note 1** (the migration's check of a whole list does not ask that a key names a carried weapon): it bears on enforcement, since such a key would fill a hand that nothing could empty. `inHand(e)` in `weapons.js` is what every check and `wield` now read: `e.hands` less a key that names no carried weapon, a copy too many, and anything past two. Such a key holds nothing and is gone at the creature's next change. `migrate.js` is not changed.
- **R10a's review, note 2** (a creature in a form reads the attacks it keeps): kept, on purpose. In a form (Wild Shape, Polymorph) a creature has no weapon record to attack with, so nothing is refused it for its hands; its weapons are part of the form, so `wield` and `attack.first` are refused ("is in another form"; the DM's `free` still may), and its hands are as they were when it turns back.
- **Not built here** (DEBT T413): a spell that attacks with a weapon (True Strike; `engine/casting.js`) is held to the hands by `attackRefusal`, but a weapon it throws stays in hand; the monster brain plays a built character with what is in hand and takes Dodge or the Unarmed Strike otherwise (R10f); the twin of R10a was not given an attack's change or a throw (`twin-worlds.test.js` is outside this stage's files; the `hands` event of both goes through the same line of `view-events.js`, and an attack shows where its maker stands as before).
- **Existing tests.** With the rule on, 55 of the 283 test files that name a weapon, a grapple or a sheet's weapons fail (run one at a time; the other 631 were not run with it on), each because a step attacks with a weapon not in hand (most often the starter fighter's Javelin beside sword and Shield, `has no hand free to throw`, and the starter rogue's Shortbow, `is not in hand`) or grapples with full hands: `client/actionpanel`, `client/flurry`, `rules/ai-heavy`, `rules/class-review`, `rules/classes-barbarian`, `rules/classes-rogue`, `rules/close-hidden`, `rules/companions-c7-followups`, `rules/cover-hidden`, `rules/grapple`, `rules/height`, `rules/hidden-notes`, `rules/hit-features`, `rules/hit-smite`, `rules/hit-wall`, `rules/hitwall-unseen`, `rules/homebrew-subclass-triggers`, `rules/imbue`, `rules/imbue-extra`, `rules/items`, `rules/multiattack`, `rules/one-note`, `rules/pack-hidden`, `rules/party-gaps`, `rules/reactions-prompts`, `rules/reader-when`, `rules/refresh`, `rules/riding-c6b`, `rules/roll-loose`, `rules/seen-at-checks`, `rules/sight`, `rules/sight-views`, `rules/smite-unclaimed`, `rules/sneak-owed`, `rules/square-sight`, `rules/strike-first`, `rules/swim-e2`, `rules/t128-wall-imbue`, `rules/true-strike`, `rules/unknown-rolls`, `rules/untrained-gear`, `rules/wall-unseen`, `rules/weapon-properties`, `rules/wind-wall-barrier`, `server/tables`, `server/twin-close-hidden`, `server/twin-cover-hidden`, `server/twin-hidden-loose-ends`, `server/twin-one-note`, `server/twin-pack-hidden`, `server/twin-roll-loose`, `server/twin-sneak-owed`, `server/twin-unknown-rolls`, `server/twin-wall-strike`, `server/twin-worlds`. That is why the rule is off by default; with it off all 55 pass unchanged, and no existing test outside this stage's files was changed. `hands.test.js`: R10a's "nothing is refused for hands yet" is kept as the default's half of a test whose second half turns the rule on. When the rule becomes the default (after R10c and R10f), each of those files needs a draw, a stow or a `first` before the step, or the rule set off at its top.

**R10c and the client part of R10d (#1998).** Built, in `packages/client`: `handsrow.js` (pure: `handsRow`, `handsHtml`, `drawFirst`, `costWords`, `handsSummary`), drawn by `actionpanel.js` at the top of the Attack group and of the Inventory group (so a character can change what it holds out of a fight too), and a line "In hand: ..." on the sheet. A chip for each hand (a weapon, the Shield, a creature held, empty), one line on a phone, 48 px high. A tap on a weapon chip offers Stow, on the empty one lists the weapons carried each with its cost, on the Shield one offers the #453 row; the offer is sent by a second tap (a stow is not undone by tapping away). The words of a cost are `costWords` over `wieldCost`'s answer: "free" (no fight), "free with your attack" (`time: 'attack'`), "free: your one interaction", "Utilize action"; a refusal is the engine's sentence (`wieldCost`'s `why`, or "has no hand free"; with `dry` when the page can ask). The `hands` event has a log line (`handsLine` in `logview.js`, drawn from `describe` and not `words`, as the countered spell is, so the feedback table of line kinds does not change): "Brenna draws their Longsword", with "(Utilize action)" when that was paid; a throw says nothing (the attack's line does). The DM's control for `weaponsInHand` is a select under Strike first with one line for each value (`HANDS_LINE`, shorter than `SETTING_TEXT`).
- **Draw and attack** (the client part of R10d): at a table whose rule is on, an attack row whose weapon `heldRefusal` refuses for the hands, and for which `readyBy` answers one change, says "Draw and attack" (or "Stow X and attack") and arms the attack with `extra: { first }`; a tap on the foe sends both. Not for a Bonus Action attack or a Flurry (`first` is refused with them). A row that no one change makes ready (a Longbow beside a sword needs a stow and a draw; a Greatsword beside a Shield) is kept, dimmed, with "Sheathed" or "Hands full", and a tap on it opens the Hands row with the engine's sentence. Rule off: no row changes, and the Hands row still shows and still draws and stows (nothing is refused for it).
- **Not built here**: "lies 15 ft away" (needs `loose`, R10e); the tap on a foe with nothing armed (`flurry.js` `tapAttack`) is not changed: it already skips an attack `attackRefusal` refuses, so with the rule on it picks a weapon in hand, and the Hands row or "Draw and attack" is how a sheathed one is chosen.

**Follow-ups (#2002).** Decision 2 stands: holding a Two-Handed weapon costs one hand and only the attack needs two, so another weapon may be drawn beside it (an earlier draft of this follow-up made a two-hander fill both hands; it was dropped as against the SRD, 20392-20395). Built:
- **The Hands row.** A two-hander's chip says "Stow · both hands to attack" (`needsBothHands` in `weapons.js`, class `both`), and the second hand's chip stays. The row no longer cuts a third held thing off (it was cut to two chips, so a weapon and a Shield hid a grapple): weapons, Shield and held creatures are all drawn, so a grapple always shows, and the row has two chips at least.
- **House rule, question 2 answered (Isaac, 20 Dec).** `LOADS_BESIDE_SHIELD` is gone. The table setting `loadBesideShield` (`off` | `on`, `SETTINGS` in `engine/dm.js`, words in `SETTING_TEXT`, `sent` in `view-fields.js`, a select under the hands rule in `tablecontrols.js` with one line for each value) decides whether a one-handed Ammunition weapon (Sling, Blowgun, Hand Crossbow, Pistol) may be loaded with a Shield on the other arm. Off (the default, and when absent: no migration) is the SRD's refusal, word for word as before; on, a Shield is not in the way of loading, while a second weapon or a held creature still is. `loadsBesideShield(s)` in `weapons.js` reads it, in `heldRefusal` rule 4 only, so it matters only where `weaponsInHand` is on. A house rule: its words say it is not in the SRD. What `on` does is changed by #2089, below.
- **Existing tests changed**: `hands-attack.test.js` "rule 4" asserted the constant `LOADS_BESIDE_SHIELD === false`; it asserts the setting's default instead (the refusals it pins are unchanged). No other existing test changed.

**R10e (#2006).** Built: a creature with `hands` that gains Unconscious drops the weapons it holds (`dropHeld` in `engine/rolls.js`, called from `condition` for any way of becoming Unconscious (Sleep, a spell, the DM's `condition`) and from `damage` in `engine/resolve.js` at 0 Hit Points). They go to `e.loose`, `[{ key, at }]` with `at` = `{ q, r, z, level }` where it stood; its hands are empty; the Shield stays donned (question 3, as the default). The event is `{ type: 'hands', id, hands, dropped: [keys], cause: 'fell' }`. Settled on the way:
- **`cause`, not `by`.** The event of a fall or of the DM's drop says why in `cause` ('fell', 'dm'): a player event may carry no `by` (dice.test.js, "who rolled is not sent"), so Decision 10's `by: 'fell'` and `by: 'dm'` for a drop are `cause` here; the draw, stow and throw events keep `by`.
- **At every table.** The drop does not depend on `weaponsInHand`: it is bookkeeping that refuses no attack (an Unconscious creature attacks with nothing). A creature that holds nothing, a monster and a hand-typed creature (no `hands`) drop nothing and say nothing (Decision 9). A creature that dies outright from massive damage is not Unconscious and drops nothing.
- **Copies.** `weapons.js` `carried` leaves out one copy of a key for each entry of `e.loose`, so `copiesOf`, `inHand`, `weaponName` and `readyBy` all see only what is on the person: a key can be drawn from the person only while the sheet lists more copies than are loose (the person's copy is drawn before one on the ground), and a weapon held cannot also lie on the floor. `looseOf` and `looseName` read the list. `carriesWeapon` counts loose ones (a creature with only loose weapons still has a change to spend).
- **Picking up is `wield { draw }`.** When no copy is on the person and one lies loose, the draw picks it up: it costs what any draw costs (the Attack action's change left by an attack, `budget.swap`, else the turn's free interaction, else Utilize; outside a fight nothing), needs a hand free, and needs the weapon within 5 ft not through a wall (`looseReach` in `engine/characters.js`, which asks `nearObject` of the place as of a thing on the map, so it reads walls and levels as `pickUp` does). From further it is refused: "Longsword lies where it was dropped, 15 ft from Brenna." The DM's `free: true` takes it from wherever it lies. The `hands` event adds `picked: true`; players who only see the creature are told it drew, as before.
- **The DM's drop** is `wield { actor, drop: key }`, the DM's alone, for a weapon the creature holds; no cost, any turn, the creature is not acting; `cause: 'dm'`, `dropped: [key]`. It sends nothing of the turn's budget or interaction.
- **What is sent.** `loose` is `sent` for a party creature (`view-fields.js`; a foe goes through `seenRecord` and is sent none, and a map object's own `loose` field is another thing). A creature the party sees fall is told `{ type: 'hands', id, dropped: true }` (that it dropped something, not what or where); one it does not know of: nothing (the event names its creature, so the generic rule drops it). The undo label says "dropped a weapon" and "picked up a weapon".
- **Leaving the map.** `remove` (`engine/dm.js`) with weapons lying loose pushes a `manual` card for the DM alone (`partial`): they go with its record. Other ways a creature leaves the map (a familiar dismissed, a banishment) are not asked.
- **State shape.** The state version stays 35: `loose` is an optional field of a creature, written only when something is dropped, and a game without it is whole. No migration step.
- **Twin.** `server/test/twin-worlds.test.js`, "hands: a creature the party does not know of that falls Unconscious ...": the hidden character falls (0 Hit Points), a player names it in a `wield` and a `drop` (refused as a creature that is not there), the DM wakes it, picks the weapon up from where it lies and drops it again; each state (alive, dead, gone with a weapon lying); the party's own fighter falls in both worlds. Tried without its guard: the `hands` event given no `id` (so the generic drop of an event about a creature they do not know of does not apply) fails all three. The card of `remove` is covered twice (its `partial` and its actor), so removing `partial` alone changes no byte.
- **Also built (the lead widened the files).** `carryPlay` (`engine/sheets.js`) keeps `loose` across a remake, less an entry whose weapon the new record no longer lists (a copy each); it is set before the hands are trimmed, which then see only what is on the person. `attack.first` (`firstChange`, `engine/attacks.js`) picks up a loose weapon in reach as part of the attack (`by: 'attack'`, `picked: true`; no interaction and no change left for after, as Decision 4 prices a change), and is refused when too far ("Longsword lies where it was dropped, 10 ft from Brenna.") with nothing changed. It uses `looseReach` and `looseFar` of `engine/characters.js`.
- **Not built here.** Another creature picking up a loose weapon, and a creature leaving the map by other doors than `remove`, as the spec already says.
- **Existing tests.** `hands.test.js` and `hands-attack.test.js` pass unchanged (`wield`'s refusal for a missing or doubled name keeps its words when no `drop` is named). `starters-built-golden.test.js` reads back as it was: its `old()` also drops `loose` and the `hands` events of a fall (a hero falls at step 33 of its fight); with a comment, the golden is not re-recorded.

**A lit light and the Shield's words (#2015).** Built as Decision 12 says, in `weapons.js` (`HELD_LIGHTS`, `heldLight`, `lightName`, `shieldLoadsRefusal`; `handsUsed`, `heldRefusal`, `readyBy` and the grapple count read the light) and `packages/client` (`handsrow.js`: the light chip, `SHIELD_NOTE`, the Draw offer's note; `actionpanel.js`: the dim row's words). Not built: `attack.first`'s own count of a free hand (`engine/attacks.js`) does not read the light, so an attack that draws a weapon beside a Shield and a lit Torch is not refused for the hand (left: that file is outside #2015; a follow-up). Existing tests: none changed.

**On a 3D figure (#2128).** Which side a held thing is drawn on is the renderer's own rule (`packages/client/handslots.js`; [model-packs.md](model-packs.md), Decision 6); `e.hands` stays a list. A player's screen
draws only the party's: Decision 10 holds for the pictures, the `models` sheet and the files (`twin-modelpack.test.js`).

## Not in this spec

Spell components and hands (Somatic, Material, a held focus: 23717-23741; DEBT C4): the engine knows no focus, so it goes on not
checking. Ammunition counts (T60 (3)). Weapon Mastery and Nick (T60 (1)). Passing a sheet weapon to another creature. Charges and the
`active` state (`rules-expansion.md`, Decision 6): built with `use` (#276).

## Questions for the owner

1. **"After the attack"**: how long does an unused change last? Default: until the creature's next attack or the end of its turn.
2. **A Sling, Hand Crossbow, Blowgun or Pistol beside a Shield or a second weapon** is refused by the SRD's words (20317-20318). It
   changes characters who play that way today. Default: refuse, with the sentence saying why.
3. **A Shield on a creature that falls Unconscious**: dropped, or still donned? Default: still donned; the DM may take it off.
4. **Counting thrown weapons** (Decision 6): build it? Default: yes, last, with the DM's Gather; until then throws are uncounted.
5. **Default hands** for saved and new characters: the first weapon of the sheet (two Light weapons if no Shield). Default: yes.
6. **A weapon dropped by choice**: no player's `drop`, since the SRD prices it as stowing. Default: none.

**The house rule costs a turn to reload (#2089; Isaac, 23 Dec: "a single shot, then with a shield it's a turn to reload").** With `loadBesideShield` on, `weaponsInHand` on and a Shield held, a one-handed Ammunition weapon gives one shot from a load. `off`, the default, is the SRD's refusal as before. Built:
- **State.** `e.unloaded`: the keys of the weapons shot and not loaded since (`sent` in `view-fields.js`). Absent means loaded, so no migration. It is written only in a fight, when the shot is paid for (`spendLoad` in `weapons.js`: `attack`, `hitWall` and True Strike's `weaponAttack`), kept when the character is made again (`carryPlay`: `drop`, `pass`, `pickUp`, `give`, the `shield` action, a DM's edit), and dropped when the fight ends (`endEncounter`), so a fight starts loaded and outside one a weapon reloads freely. A shot with no Shield in hand clears it: the creature loads as it shoots.
- **Reload** is `{ type: 'act', actor, action: 'reload', weapon? }` (`engine/attacks.js`; no new action type): the creature's Action on its turn, never Haste's extra one, refused unless the weapon is in hand, unloaded and held to the rule. It marks the turn (`flags['reloaded:<creature>:<key>']`), and the weapon does not shoot until the creature's next turn, even with a second action.
- **Refusals** come from `reloadRefusal` in `weapons.js`, through `attackRefusal` (after the hands), so the attack, the monster brain, the panel and True Strike's choice of weapon agree. The attack row is greyed with the engine's words, and a Reload row stands under it.
- **Not covered.** The monster brain does not choose Reload for a stand-in.
