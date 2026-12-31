# Spec: characters that travel between games

Status: draft by an agent, to be reviewed by the design owner. Issue #237, part A
(the owner's request of 13 November), amended by #278 to agree with the owner's
decisions for online play recorded in #244 (the official server, monikers,
reputation, the lobby, admission, forks and the hash). Built: a first slice of P6 (#308), P4 in
part (#757), P1 and P2 as pure modules (#2165) and P3, the server's key and sealing (#2234); see the build notes at the end. Decision 8 is the online layer; it is not
scheduled and the first seven decisions are built without it. **Amended 15 November
2026** (#347) to the owner's answers to questions 2, 3, 6, 10, 12, 13 and 14 (bring-your-own
characters on from the start, a required level range, an operator trust list, reputation
information in the public summary) and to those that came with the shops questions: **customs**,
a highlight in the DM's review for large amounts of coins and for magical gear, and
**coins that leave with a character** (see "Questions for the owner", 15 and 16, and
`shops.md`, where coins come from). **Amended 20 November 2026** (#592) to the owner's answer on #349, proposal 1:
a file may carry a character's **own** homebrew (its spells, items and equipment, feats, subclass, species and a
companion), checked and allowed piece by piece by the DM, with a size guard that only protects the server (file up to
192 KB, bundle up to 96 KB and 48 entries); anything table-wide stays in a table pack (`homebrew.md`, Decision 4).

The owner asked for four things:

1. On the start screen, an option to create a character that can be moved
   between games.
2. **Integrity through history.** The character carries a record of how it came
   to be: created at level 12 shows as such, grown from level 1 shows as such,
   with a level meter that shows where the character is and where it started.
3. When players join, the DM chooses: allow people's own characters, or require
   new ones.
4. If own characters are allowed, an analysis of incompatibility with the
   table's rule set, shown to the DM and the player before the character is let
   in.

This spec says where such a character lives, what its history can and cannot
prove, what the history records, what leaves a table with the character, how
the compatibility report works, how privacy is kept, what the level meter shows
and how it all fits the build screen, the importer and `setSheet`. Decision 8
adds what the official server changes. It ends with the jobs in build order, the
review points for security and hidden information, and the questions for the
owner.

It is written in the style of `table-ui.md`: each decision gives the question,
the options, the choice, the reason and the cost.

## Rules that bind this design

Stated once; every decision below obeys them (`CLAUDE.md`, `AGENTS.md`).

- **Everything goes through `apply()`.** Admitting a character, levelling it and
  handing out loot are actions. What this spec adds outside the engine is
  *bookkeeping about* what `apply()` did (a record, a signature), never a state
  change that skips `apply()`.
- **The server is authoritative and a client can forge anything it holds.** A
  file on a player's device is held by the player. Whatever is in it, the player
  can change. This spec never treats a file as proof; it treats a signature
  made by a server, checked against a key someone chose to trust, as evidence of
  exactly one thing (Decision 2).
- **The rules package is pure.** No clock, no network, no `Math.random`. The
  record's bookkeeping uses the Web Crypto API (`globalThis.crypto.subtle`),
  which exists in the browser and in Node 22 and does no I/O; signing keys and
  the date come from the server that calls it, never from the package.
- **A rejected action changes nothing.** A character file that fails any check
  is refused whole; nothing of it enters the table.
- **The engine never pretends.** What the table cannot play from a character
  (an item it lacks, a feature it cannot run) is told to the DM and the player
  plainly, and the character is never quietly changed.
- **Players are sent only what their characters can see.** The history is
  private to its owner and the DM (Decision 6, and the hidden-information
  review below).
- **Content is data; only SRD 5.2.1 content is in the repo.** A character file
  names content by id. It never carries rules text copied from a book.
- **No personal data beyond a name the player chose.** The repo and the public
  server are public (Decision 7). The only names that travel are the
  character's name and a **moniker**, a handle the person chose, never a real
  name (Decision 8).
- **Plain JavaScript, no dependencies, no bundler.** Ed25519 and SHA-256 come
  from Web Crypto, not from a library.
- **Phones are first-class.** Every screen below works at 390 x 844 with touch.

## Where we are

What exists today, with the file and function so a builder can check. "No"
means a search of `packages/` found nothing.

| Feature | Exists today | Does not exist |
|---|---|---|
| **A character** | A sheet (`derive.js`, `SHEET_FIELDS`: name, class or `classes`, level, abilities, skills, choices, armour, weapons, spells, tools, gear, look, feats, items, attuning) of choices only. `validate(sheet)` returns plain-words problems and refuses a sheet over 20,000 characters; `derive(sheet)` makes the record the engine plays; `lintRecord` checks that record. The creature keeps its sheet as `e.sheet` and its Experience Points as `e.xp` (`makeEntity` in `engine/sheets.js`). | A sheet has no field for history, an owner, notes or a creation date, and `validate` rejects any field it does not list. |
| **Making and changing one** | `setSheet`, `levelUp`, `addCharacter`, `editCharacter`, `give` and `refresh` (`engine/characters.js`) are all **DM only**. `refresh { actor? }` makes one character, or every party character that has a sheet, again from the sheet it already holds (so one saved before a content change gets the new features); a hand-typed character, one in a form and one whose sheet no longer validates are refused (refresh-all skips them with a DM-only note). `levelUp` takes a whole new sheet and checks it is one level more (one class level, or level 1 in a new class at the end). `remake` (`engine/sheets.js`) makes the creature again from a new sheet, keeping damage, conditions, spent slots and uses, by one list of play state (`carryPlay`) that `editCharacter` uses too. | A way for a player to make or change a character at a table. |
| **XP and loot** | `xp` on a party `pc`; `levelForXp` and `xpFor` from `content/srd52/advancement.js`; at the end of a fight `concludeFight` and `publish` (`rewards.js`) add shares and loot, and send events `xp`, `levelReady`, `gear`. `levelReady` only says a threshold was crossed; the DM still sends `levelUp`. | Anything that remembers where XP or an item came from after the event scrolled by. The timeline is capped (`capTimeline`, 5,000 entries other than chronicle entries). |
| **Who plays what** | `claim` (`engine/dm.js`): a player may take one unowned `pc`, and only one. `release` gives it back. Members are `{ id, token, name, role, approved }` (`tables.js`); there are no accounts, a player is a name and a session token. | A durable identity for a player or a character across tables. |
| **Joining** | `join` makes a pending member; the DM sees `pending` in the `lobby` message and answers `approve`; a pending member is sent nothing of the game (`sendFull` runs only when approved). Frames are at most `MAX_ACTION_BYTES + 4096` (about 8 KB) until the connection is the DM's (`FRAME_MAX`, `index.js`). | Any way to bring a character into the join. |
| **Importing** | `importFgxml(text)` returns `{ character, report }`: a sheet and a report with `adjustments` (`{ what, from, to, why }`), lists of what was not mapped, and stand-ins (a non-SRD subclass becomes the SRD one, "its features are NOT this character's"). It keeps no description text. The client (`importfg.js`) shows the report, then sends `setSheet`; the report goes into the DM's chronicle. | The importer's output is not marked as imported anywhere on the character. |
| **Building** | `buildsheet.js` (`initBuild`) collects a sheet from class and level and sends `setSheet` or `levelUp` through `act`. Solo play runs the engine in the tab (`localTransport` in `transport.js`) with the player as DM, saving the game in `localStorage` under `hextable.solo`. | A build screen that is not attached to a game. |
| **Rules a table sets** | `state.settings`, changed by the DM's `setting` action and validated against `SETTINGS` (`engine/dm.js`): `sight`, `autoEngage`, `passiveFind`, `vertical`, `climbing`, `cover`, `creatureCover`, `engageRange`, `unseenTurns`, `diceThrow`, `pace`, `conclusion`, `xpShare`. A player is sent all of them. | Any setting about characters. |
| **Content versions** | `pack` in `content/srd52/pack.js` has `id`, `name`, `version` (1), `license`, `attribution`. `PACKS` in `content/index.js` is one pack. | Nothing records which pack versions a sheet was made under. |
| **What a player is sent** | `playerView` (`view.js`) sends each party-side creature whole, `sheet` and `xp` included, to every player; the events `xp`, `levelReady`, `std` (the level reached) go to players as they are (`AS_IS`); `gear` goes for creatures that are theirs; `chronicle` only when `public`. | Any private per-character data. A new field on a creature would reach every player. |
| **Undo** | `history.js` (`createHistory`, `mark`, pins): the DM's last 30 steps, rewind to the start of a fight or rest. It restores state and dice exactly. | A way to tell a record kept outside the state that its entries were undone. |
| **Server storage** | One JSON file per table in `DATA_DIR` (`index.js`, `file(code)`), plus `<CODE>.undo.json`. Dice come from a key the server makes (`rekey` in `tables.js`). | A server identity. The server has no key it could sign with, and nothing in the table's file says which server wrote it. |

## What the owner has settled, and what remains open

Settled by the issue: the start screen offers a portable character; the record
shows how the character came to be; the DM chooses own or new characters; there
is a compatibility analysis shown to both sides before admission.

Settled by the owner's decisions of 13 and 14 November (#244, #237, #278), which
win over anything older in this file:

- **One official server**, the project's own, built into the game. It alone
  makes things **official** (reputation, validation of characters and
  histories). It is not required to play, host or hold characters. No other
  service can grant the designation; other servers may sign histories, and those
  count as unofficial (Decisions 2, 4 and 8).
- **Monikers**: everyone who uses the official server registers a unique moniker.
  A history names the DM of each table by moniker, always (Decisions 3 and 8).
- **The official server stores a hash, not the character.** Players keep their
  files on their own device; server-side backups may later be a paid upgrade
  (Decisions 1, 4 and 8).
- **A character's level meter and history grade are visible to everyone,
  including in the lobby before joining** (Decision 6).
- **Admission is a step of setting up the adventure**; the DM sets the
  adventure's level; a higher-level character is forked (Decisions 5 and 8).
- **Every character has a unique id and every fork is a unique character**
  (Decision 8).
- **Reputation belongs to the moniker and grows only from play recorded on the
  official server**; anonymous play statistics are a separate switch with no
  penalty for opting out (Decision 8).
- **Dates**: a character's history shows the date only (Decision 3).
- **Customs and coins** (15 November): the DM's review highlights large amounts of
  coins and magical gear, and a character's coins leave with it as items do
  (Decision 5; questions 15 and 16).

Open and decided here: where the character lives, what "history" can mean,
what is recorded, what leaves, how differences are handled, how the meter reads.
Questions that only the owner can answer are at the end, each with a default.

## The eight decisions

### Decision 1: a portable character is a file, kept on the player's device

**Question.** Where does a character that moves between games live: on the
player's device, in a file, or on the server?

**Options.**

- A. **On the server.** The server keeps the character per player. Needs
  accounts, which do not exist (a player is a name and a session token that is
  forgotten when they leave), and a server that holds personal data about
  people. A character would also be tied to one server, which defeats moving
  between games on different servers.
- B. **On the device only** (browser storage). Easy, private, and lost when the
  browser clears its storage or the player changes phone. Cannot be given to a
  friend or opened on a second device.
- C. **A file the player holds, with a copy kept on the device.** The file is
  the character. The device keeps a convenient list ("My characters") in
  browser storage, with Export and Import buttons. A table gets a copy only
  while the character sits there.

**Choice: C.** The unit that travels is a **character file**: JSON, a name
ending `.hextable-character.json`, at most 192 KB (the sheet, history and everything but the bundle stay within 96 KB; a `homebrew.bundle` may add up to 96 KB more, amended 20 November), with this shape:

```js
{
  format: 'hextable-character', v: 1,
  cid: 'w3Kq...',                 // 16 random bytes, base64url, made when the character is first created; names the character, not a person
  sheet: { ... },                 // exactly what setSheet takes; validate() must pass
  born: { level: 12, how: 'built' | 'imported-fgxml' | 'typed' | 'pregen' | 'table', by: 'self' | 'table' },
  blocks: [ ... ],                // signed records from servers (Decision 3); empty for a character that has never sat at a table
  edits: [ { at: 'YYYY-MM-DD', fields: ['abilities', 'spells'] } ],   // changes made outside play, by the player: self-reported (Decision 3)
  keys: { '<keyId>': '<public key, base64>' },   // the public keys of the servers that signed blocks
  needs: { packs: [{ id: 'srd52', version: 1 }], homebrew: [{ id, pack, hash }] },   // what the sheet names beyond the SRD, for the report (Decision 5)
  parked: [ { kind: 'spell', id, name } ],       // things a table could not take and left aside (Decision 5); a kind 'coins' holds an amount, never text
  coins: { gp: 120, sp: 4 }                      // optional: what the character carries, only kinds it has, each a whole number up to 10,000,000 (`shops.md` Decision 5; the player's claim, never proof)
}
```

Nothing in the file is a secret, and nothing in it names a person beyond
monikers (Decisions 7 and 8). **Homebrew in the file** (amended 15 November and 20 November 2026; the owner reopened the
14 November rule and then lifted the 12-entry limit): the file lists homebrew ids and hashes in `needs.homebrew` so a
table can say what it lacks, and it **may carry a `homebrew.bundle`**: the character's own pieces, in lists keyed by
kind (`spells`, `items`, `weapons`, `armour`, `feats`, `subclasses`, `species` once those kinds exist, and
`companions`). Only pieces the character's own sheet names (or a piece that passed names) may be in it; a monster that
is not the character's companion, an object, a rule or a whole pack is a table pack's business and is refused. The
size guard is 96 KB and 48 entries for the bundle inside the 192 KB file, and exists only to protect the server
(`homebrew.md`, Decision 4). A bundle is gated on the server, read back to the DM in plain words piece by piece,
**denied by default**, and enters a table only if the DM allows that piece. A piece the DM declines is removed from the
character's playing copy at that table; the player's file keeps its bundle. The bundle is not covered
by the signed history. A character's own `cid` is its unique id (Decision 8).
The sheet stays exactly the shape `validate` knows: the history travels beside
the sheet, not inside it, so `SHEET_FIELDS` and `validate` do not change.

**Where each part is made.** The player's device makes `cid`, `sheet`, `born`
(with `by: 'self'`) and `edits`. A server makes `blocks` and `keys`. The device
never makes a block, because it holds no key a table would trust. The official
server keeps, for each `cid`, only the hash of the latest officially recorded
head and a small public summary (Decision 8); the file stays with the player.

**Reasons.** No account system is needed; the character is not tied to a
server; the player can back it up, move it between devices and hand it to a
friend. It is the same idea as the table export the DM already has
(`export` in `tables.js`).

**Cost.** Lost files are lost characters; the device copy is the only backup
until the player exports. The hash on the official server cannot restore a lost
file; server-side backups are a possible paid upgrade, not part of this spec. A copy can be made, so a character can be in two
places at once (Decision 2 says what that does to the record). The device
list lives in `localStorage` next to `hextable.solo` and shares its roughly
5 MB; the list holds at most 20 characters and the screen says so when full.

**Touches.** New client module `mycharacters.js` and the lobby in
`index.html`; `transport.js` gets one new storage key (`hextable.characters`)
and nothing else; `buildsheet.js` gains a mode with no game attached
(Decision 6).

### Decision 2: what a history can prove, and what it only claims

This is the decision the rest rests on. The honest position first.

**What the server can do.** The table server runs every action through
`apply()` with the sender's role (`act` in `tables.js`), so what a *server*
records of its own table is a record of what its engine did. It is as trustworthy
as the person who runs it. A player on their own device can forge any file
they hold. A DM is, at a small table, the authority: the DM sends `setSheet`
and `levelUp` and can make any character any level.

**Four grades of evidence, and no more.** Every part of a character's history
falls into exactly one grade, and the display names the grade:

| Grade | What it is | What it proves | What it does not prove |
|---|---|---|---|
| **Official** | A block signed by the project's own key, whose public half is built into the game, for play recorded on the official server (Decision 8) | That the official server wrote it, nobody changed it, and (through the stored hash) that this file leads to the latest officially recorded state | That the DM did not hand the levels out, that the play was fair. Official means *recorded and validated by the project*, not *honest* |
| **Signed here** | A block signed by *this* server's key, for a character this server's table held, where this server is not the official one. Unofficial | That this server wrote it and nobody changed it since (the signature covers a chain of hashes) | That the play was fair, that the DM did not hand the levels out (the record says which levels were XP-backed and which the DM granted), that the players were real |
| **Signed elsewhere** | A block signed by another unofficial server's key. The signature is checked. Whether anyone **vouches for that key** is a separate question, answered per table by the DM (Decision 4). A key a DM trusts never makes a block **official**. | That the holder of that key wrote it and it is unchanged | Everything above, and in addition that the key belongs to an honest server. **A key nobody has vouched for gives no more weight than no signature at all**, because anyone can make a key and sign any history they like |
| **Self-reported** | Anything without a signature: a file made on a device, edits made outside play, the whole of a character that never sat at a table, and anything after the last block | Nothing. It is the player's claim | |

A second, different server **can verify** a first server's blocks: the
signatures, the order, and that the sheet in the file is the one the last block
sealed. It **cannot verify** that the first server's play was honest, and it
cannot find out about a block the file leaves out.

**What a forger can still do, and the display must not hide it.**

- **Roll back.** Delete the last blocks of a chain and present the earlier
  head, to hide an event (a curse, a death, a lost item). Nothing in the file
  shows a block is missing. Only the server that sealed the later block can
  tell, and only if it sees the file again (Decision 4, fork check).
- **Copy.** A file can be copied, so one character can be at two tables and
  continue two chains. Playing at two tables with a copy is not cheating in
  itself; the record shows a fork where a server can see one, and says nothing
  otherwise.
- **Run a server for the purpose.** Anyone can host a table, make their
  character level 20 in two actions and have the server sign it. The block
  would say `granted` (the DM gave the levels, no XP) and the table would be
  unknown to anyone receiving it. That is as strong as the evidence is, and it
  is why unknown signers weigh nothing.
- **Share a file.** A file is not bound to a person. Binding it to a device
  key would stop a leaked file being used by someone else, but protects
  nothing a table cares about, so it is not built.

**Therefore the claim this feature makes is narrow.** A signed history shows
*what a server wrote down, in what order, and that it has not been altered
since*. Where the signing server is the official one, or one the receiving DM
has chosen to trust, that is good evidence that the character came by its levels
at tables run by people the receiving DM trusts. It is a label that helps a DM decide. It is not an
anti-cheat and the interface never says "verified" without saying by whom.

**Checks the receiver can add without trust.** A *consistency check* runs on
any chain, signed or not (`verifyChain`, Decision 3): every sheet a block seals
passes `validate`; levels go up one at a time in the way `levelUp` allows; the
XP at each level is at or above `xpFor(level)` where the block says the basis
was XP; hashes link. A consistent chain is not proved honest, but an
inconsistent one is certainly wrong, and the report says "inconsistent" and
refuses the file when a signature fails. A failed signature or a broken link is
**broken**; it is never shown as merely self-reported.

**Cost.** The honest wording costs the feature its easy "verified" badge. The
benefit is that no player or DM is misled into trusting what a stranger's
server said. The wording is part of the acceptance test of the meter task.

### Decision 3: what the history records, and how it is kept

**Question.** What goes in the record, who makes it, and where does it live,
given that the engine is pure, the state is replayable, and a new field on a
creature would be sent to every player (`playerView` clones party creatures
whole)?

**Options.**

- A. Put a `lineage` list on each creature in the state, written by the
  handlers. Replayable and undoable with the game, but it needs a state version
  bump and a migration (`VERSION` is 20 in `migrate.js`), it travels in every
  player's view unless `view.js` strips it, and it would put signing in or near
  the engine.
- B. **Keep the record outside the state, on the server, made from what
  `apply()` returned.** After each successful action the server calls a pure
  function with the character before and after and the events; it appends
  entries to a list kept in the table's record (beside `state`, not in it) and
  signs blocks when asked. The state, its version, `view.js` and the undo
  history are not touched.

**Choice: B.** The record is `table.chars[entityId] = { cid, entries, blocks }`
in the table's saved JSON (the object `tables.js` already saves). It is not in
`state`, so it is not in a player's view, not in the DM's export of the table,
not in the undo history and needs no state migration. Players are never sent
another character's record, and a player is sent only their own, on request
(Decision 6).

**What is recorded.** A closed list of entry kinds. Every field is a number, an
id from the pack, a day (a date only, never a time), a moniker, or one of a few words; **no free text from a player or
a DM is ever copied in**, which keeps names, jokes and plot out of the file.

| Kind | When | Fields |
|---|---|---|
| `born` | The character first exists: built on the start screen (made by the device, self-reported), made at a table by `setSheet` without an `actor`, imported (Fantasy Grounds now, Roll20 later: Decision 8) or a ready-made hero | `level`, `how`, `by`: `self` or `table`. For an import or a ready-made hero this is the one self-reported line that says how the character arrived |
| `joined` | A table admits the file (Decision 5) | `level`, `xp`, `fork`: set when this admission was a fork (Decision 8), `from`: the verdict the table gave the incoming history (`none`, `unsigned`, `broken`, `official`, `signed-here`, `signed-trusted`, `signed-unknown`), `adjusted`: the number of stand-ins the DM chose |
| `levelUp` | `levelUp` succeeds (the engine pushes the `std` event "reached level N") | `from`, `to`, `class`, `xp` at that moment, `basis`: `xp` when the character's XP was at or above `xpFor(to)`, else `dm` (the DM raised the level without the XP) |
| `reset` | `setSheet` with an `actor` changes the level by more than one, or changes class | `from`, `to`, `basis: 'dm'` |
| `xp` | A conclusion is published (`xp` events from `publish` in `rewards.js`) | `n` gained, `foes`: how much of it came from foes and how much from the DM's bonus lines (the engine holds both: `xp.base` and `xp.bonus`) |
| `item` | `gear` events for the character: loot from a conclusion, `give`, an item taken back | `item`: a pack id (magic items) or the word `item` for a name-only gear string (the name is not copied), `why`: `loot`, `dm`, `taken` |
| `left` | The character is sent off or leaves (Decision 5) | `level`, `xp`, `coins`: the worth of the coins it leaves with, in copper pieces (one number), `kept`: the items it leaves with, `stayed`: those left at the table |
| `revoked` | An undo or rewind took back entries that a signed block had already sealed | `n`: the block |

The "which DM" of the owner's list: **the DM's moniker, always**, not opt-in.
A block names the server (its key), a random per-table id (`tid`, made when the
table is hosted, never the six-character join code, which lets people in), the
day and the DM's moniker (`dm`). A table whose DM has no moniker (a table on an
unofficial server, or a DM who never registered) records `dm: null` and the
meter says "a DM who is not registered"; the name a DM typed when hosting
(`cleanName`) is never copied in, because it is not unique and not chosen as an
identity. A DM's moniker in a character's history is the same moniker that
holds the DM's reputation (Decision 8).

**Outside play.** Anything the player does to the file without a table (the
build screen opens a file and saves a new sheet; Decision 6) adds an entry to
`edits`: the day and the names of the sheet fields that changed, never their
values. Edits are self-reported by definition. Because each signed block seals
`sheetHash`, the SHA-256 of the sheet as a canonical string (keys sorted,
numbers as integers), an edited sheet no longer matches the last block, and the
record says "changed since the last block".

**How blocks are made.** A block is the batch of entries since the previous
block, plus the character's head, plus a signature:

```js
{ cid, n, prev: '<hash of block n-1 or null>', tid, dm: '<moniker>' | null, at: 'YYYY-MM-DD', key: '<keyId>',
  entries: [ ... ], head: { level, xp, sheetHash }, sig: '<Ed25519 over the canonical block without sig>' }
```

`dm` (the DM's moniker or null) sits beside `tid` in the block, and `at` is a
date only. `prev` makes the chain: removing or reordering a block breaks it. A new table
continues the incoming chain, so a character's whole life is one chain with
blocks from several servers. The date and the key come from the server; the
package that builds and checks blocks has neither.

**When a server seals.** Not on every action. It seals when the character is
admitted (`joined`), when it gains a level (so the date and table of each
level are fixed when it happens), at the end of a published conclusion that
changed its XP or items, when it is sent off (`left`), and when the owner or
DM asks for the file. Between seals the entries wait in the table's record.

**Undo.** The DM can undo or rewind (`history.js`). After any undo, redo or
rewind the server checks each tracked character's head against its sealed
blocks (`reconcile`); where an entry the server had sealed no longer matches
the state, it appends a signed `revoked` block rather than deleting anything.
The chain is append-only and the history stays honest. The cost: a player who
already downloaded a file before the undo still holds the unrevoked block. A
later table that sees the file and the revocation (they are on the same
server) can say so; no other can.

**Verification and the meter.** Two pure functions in a new
`packages/rules/src/lineage.js`, both async because Web Crypto is:

```js
verifyChain(file, { trusted, own, official, content }) -> {
  verdict: 'none' | 'broken' | 'self-reported' | 'signed-unknown' | 'signed-trusted' | 'signed-here' | 'official',
  consistent: boolean, problems: [ 'plain words' ],
  born: { level, by }, level, blocks: [ { n, signer: 'here'|'trusted'|'unknown', at, level } ],
  editedSinceLastBlock: boolean, forked: boolean,
  meter: [ /* 20 segments, see below */ ]
}
lineageStep({ before, after, events }) -> [ entries ]      // what apply() just did to this character
```

`trusted` is the set of key ids the table's DM has chosen to trust; `official`
is the project's built-in public key; `own` is this server's key id. The same function runs in the
browser to show a file before it is sent and on the server to decide what the
DM is told; **the server's answer is the one the DM sees**, because a client
can show whatever it likes.

**Cost and what it touches.** One new rules file and its tests; a field in the
table record; hooks in `tables.js` after `apply()`. No state version, no
`view.js` change. The record is not replayable from the state alone: it is
derived from observation. Entries a crash lost between an action and the next
save are lost (the table file is saved on every action, `save(table)`, so the
window is small).

### Decision 4: servers sign; one key is official, and other trust is a table's own choice

**Question.** What does a server need in order to sign, and how does a table
decide whose signatures count?

**Choice.**

- **A key per server.** On first start the server makes an Ed25519 key pair
  with Web Crypto and writes it to `DATA_DIR/server-key.json` with owner-only
  permissions. Its **key id** is the first 16 hex characters of the SHA-256 of
  the public key. `GET /api/server` returns `{ keyId, publicKey, v: 1 }` (no
  secrets, no host name beyond what the request already shows). The private key
  is never in a table's file, an export, an undo file or a log. A server that
  cannot write `DATA_DIR` already refuses to start (`index.js`), so a key is
  always kept with the tables it signs for. If the data directory is lost, the
  key is lost and the server has a new identity: old files still verify, as
  "signed elsewhere" by a key nobody now vouches for. (The official key is
  kept with more care, a matter for the operator notes of Decision 8.)
- **One official key.** The project has a single trusted server, built into
  the game, and its **public** key ships with the game (a public key is not a
  secret; the private key stays on the project's server). Blocks that verify
  against it are **official**. **Nothing grants the designation to anyone
  else**: not an operator's setting, not a DM's tick, not a list. The
  designation rests on the project's signing key, not on the code, because the
  licence (AGPL) lets anyone run a modified server (Decision 8).
- **Who else is trusted, and what that means.** A table trusts itself ("signed
  here": its own server's key) and the official key. A DM may also tick "trust
  this server for this table" in the join review for another server's key (the
  DM sees the key id and the server name the file claims). The list is kept in
  the table's record, not the state, and is never sent to players. A trusted
  key makes a history *signed by a server this table trusts*, never *official*;
  an operator-wide `TRUSTED_KEYS` list is in (question 12, answered 15 November: a self-hosting
  operator may list trusted keys for all their tables; it never makes anything official).
- **Fork check.** On the **official** server the check is the stored hash
  (Decision 8): a file whose history does not lead to the recorded fingerprint
  is detected, whether edited, rolled back or an older copy. On an unofficial
  server the check is as before, same server only: it keeps the head hash of
  every `cid` it has sealed, and a file whose chain passes through one of its
  blocks but is not at the head is reported "continued here by another copy",
  neutrally. Whether and how a copy may then play is Decision 8's id rule.

**Reasons.** Signatures that anyone can check without calling the signing
server (offline, in a browser, on a second server) need public-key signatures.
A shared-secret MAC would only let the server check itself.

**Cost.** One more file on disk to protect; a public server whose key
file is not persistent would sign things nobody can later link to the
server (the start-up line prints the key id so an operator notices a change).
Web Crypto's Ed25519 needs a recent browser; where the browser lacks it,
the file is shown with "this device cannot check signatures; the server will"
and the DM's server does the real check. `node:crypto` on the server is the
same primitive.

### Decision 5: the DM chooses, the report is made by the server, and what is changed is written down

#### The choice at the start of a table

A new table setting, validated against `SETTINGS` like the others and sent to
players like the others (it is not a secret that a table takes own characters):

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `characters` | `new`, `own-trusted`, `own` | `own-trusted` | **Default changed 15 November 2026** (question 2: bring-your-own characters on from the start, the DM still reviews each; the choice of `own-trusted` over `own` is the lead's proposal, since it is the one that tells the DM when a history is not official). `new`: today's behaviour, the DM makes or assigns the characters; offering a file is not shown. `own-trusted`: own characters may be offered, and the DM is told when the history's verdict is not official, signed by this table, or signed by a key it trusts, who may still choose to accept. `own`: own characters may be offered, any history. |
| `level` | a range `{ min, max }`, 1 to 20 | **required** while `characters` is not `new` | The adventure's character level range (Decision 8, "Admission"); question 3, answered 15 November 2026: **a level range is required**. Until the DM sets one (or a module's `level` supplies it), an offer is held and the DM is told "Set a level range before admitting characters"; a character above `max` is forked to it, one below `min` may be raised (question 14). A single level is `min = max` **(design choice, lead's proposal for how "required" is enforced and shaped)**. |
| `takeaway` | `everything`, `level-only`, `nothing` | `everything` | What a character leaves with (below). |

Settings are chosen by the DM in the table settings (`tablecontrols.js`) and
absent means the default, so no state version bump is needed, as for
`conclusion` and `xpShare` (table-ui E9). The setting `characters` is a *policy
for the review*; it does not make the server accept anything the review would
refuse.

#### The flow

How characters arrive is a step of setting up the adventure (Decision 8,
"Admission"); `characters` above is the simple form of it for a table that does
not use the adventure setup. The flow below is the route "supplied by a player
and approved by the DM".

1. On the lobby, with a table code typed, a player can choose "Join with a
   character from this device" or "Join and build one at the table" (today's
   path). The first picks from My characters or a file.
2. `join` is unchanged. After it, a pending member may send one new message
   `offer { character }` (at most 192 KB, of which at most 96 KB is a homebrew bundle; one per ten seconds; at most three
   kept). The connection's frame limit is raised for a player at a table whose
   `characters` is not `new` (`FRAME_MAX` in `index.js` is about 8 KB until
   now). The server parses it, runs every check below on its own and stores the
   result with the pending member. It never trusts a verdict from the client.
3. The server's checks, in this order, any failure refuses the offer whole
   with a plain sentence:
   - the envelope is well formed and within its limits (a list of keys and
     lengths in `characterFile` in `packages/rules/src/characterfile.js`);
   - `validate(sheet)` passes after the content is looked up *in this table*
     (Decision 5, "What is compared"); a sheet naming content the table lacks is
     not refused: it becomes a difference in the report;
   - `derive(sheet)` and `lintRecord` pass;
   - `verifyChain` gives a verdict, never throwing on a hostile chain (it is
     bounded: at most 400 entries, 100 blocks, 8 distinct keys).
4. The DM sees the pending member in the lobby with one line ("Kerrin, level 12
   Wizard, signed by an unknown server, 3 differences, customs: coins and a Rare
   item") and a Review button that opens the report and the level meter. The
   customs part of the line is there only when the file is highlighted (below). The offering player sees the part of the
   report that concerns their own file (see "Who sees what").
5. **Accept** sends the engine action `admit` (below) with the report's choices;
   **Decline** drops the offer. Either way the player is told the outcome about
   their own character: **accepted**, **refused** or **accepted with changes**,
   with the compatibility report for their own file, plus an optional short note
   from the DM (80 letters, typed by the DM, shown to that player only). A
   player who is still waiting sees the same report about their own file, so a
   refusal is never the first they hear of a problem.
6. A player already at a table with a character who offers another does not get
   two: `claim` already refuses a second character for a player (`engine/dm.js`).
   Offering again replaces the first offer.

#### The engine action

```js
{ type: 'admit', sheet, user, userName, at?, standIns?: [ ... ], coins? }   // DM only; the server builds it, a player cannot send it; `coins` is what customs let in
```

It does what `setSheet` without an `actor` does (`validate`, `derive`,
`addCharacter`) and then claims the character for the offering member, so the
player has exactly one. It refuses what `setSheet` and `claim` refuse (twelve
characters at most, no room to stand, a second character for the same player).
`coins` is what the DM's choice at customs let in (below): the engine sets it as the
creature's purse (`shops.md` Decision 5), and what was held back stays in the file's
`parked`. The server composes it from the checked offer and calls `apply()` with the
DM's role; the 4 KB cap on actions (`MAX_ACTION_BYTES`) does not apply to a
call the server makes itself, and `validate` already caps a sheet at 20,000
characters. A new handler goes in `engine/characters.js` and joins the table of
handlers there; `engine.js` is not edited. Two actions must not share a name,
and `admit` does not.

#### What is compared

`compat(file, tableView)` in a new `packages/rules/src/compat.js`, pure, run on
the server over the checked file and the table's own content and settings. It
returns a list of differences, each `{ kind, what, detail, can }`, where `can`
is what the DM may do. Each kind below says what is compared and what the DM can
do about it.

| Kind | What is compared | What the DM can do |
|---|---|---|
| **Missing content** | Every id the sheet names (class, subclass, spells, feats, magic items, weapons, armour, tools): is it in this table's content? Homebrew ids (`hb-...`, `homebrew.md`) are looked for among the DM's own packs for this table. **A homebrew piece is denied by default** (the owner, 15 November 2026). It plays if the table's packs already hold an entry with the same id and hash; otherwise the report shows it as "not in this table's rules", and, when the file's `homebrew.bundle` carried it and it passed the server's gate (budget, strict lint, hash, and since 20 November the kind test and the own-ness test: it must be one of the character's own pieces, not a table-wide one), with a generated plain-language reading from which the DM may **allow** it, one piece at a time (`homebrew.md`, Decision 4; the details are the lead's proposal). | **Refuse** the character. **Accept without it**: the entry is taken off the playing copy and written to `parked` in the file (a name, never stats), and the report says what the character does not have here. **Stand in**: a stand-in rule below. For a homebrew piece the DM may **allow** it inside the review when the file carried it and it passed the gate (it enters the table's guest store); a piece the DM declines is **removed** from the playing copy and listed in `parked`, never handed to the DM as a `manual` note, and the character plays without it (`homebrew.md`, Decision 4, "A piece the DM declines"). A table-wide piece, or one the gate refused, can only be added by the DM to their own table pack outside the review, and the player offers again. |
| **Different version of content** | The `needs.packs` versions (`pack.version` in `content/srd52/pack.js`) against the table's; for homebrew, the `hash` of the entry against the table's entry with the same id. | **Accept** (the table's version plays), or **refuse**. A homebrew entry with the same id and a different hash is flagged separately: it is a different thing with the same name, and the table's entry is the one that plays. |
| **Tier differences** | The sheet's features and items by tier (`auto`, `assist`, `manual`; `derive(sheet).record.feats`, `CONTENT.items[x].tier`). Not a fault, a fact: "of this character's 21 features, 4 need you to apply them by hand." | Accept. Information, never a block on its own. |
| **Table rules** | The table's `settings` against the `rules` snapshot a block records (the settings that touch characters: `conclusion`, `xpShare`, `passiveFind`, `vertical`, `climbing`, `cover`, `creatureCover`; the list is a constant in `compat.js`). The snapshot is a signed claim like the rest: it says which rules the previous table played under. | Accept. Information: "levelled at a table where Experience Points were shared in full; here they are split." |
| **Level range** | The sheet's level and `born.level` against the table's `level` range, which is required (the owner, 15 November 2026: Settings table). A character above the adventure's level is offered as a **fork** rewound to that level (Decision 8); one below the range may be raised at the table and recorded as such (design choice, lead's proposal). | Refuse, accept, fork, or raise. |
| **History** | `verifyChain` verdict and the meter (Decision 6): official, signed here, signed by a key this table trusts, signed by an unknown key, self-reported, inconsistent, broken. With `characters: 'own-trusted'` a verdict below "signed by a trusted key" is highlighted and needs the DM's explicit tick. A broken chain is refused whatever the setting says. On the official server a file that does not lead to the stored hash is refused as official and may be offered only as an unofficial character. | Accept (with the tick), refuse. |
| **Sheet rules the engine cannot play** | What `validate` says about *this* engine: a sheet built for a later version, a feature with no engine support at this version. | Refuse; or, with the stand-in rule, the nearest legal sheet. |
| **Customs** | The file's `coins` and magic items, looked at as a customs officer looks at a bag, against the thresholds below. **Highlighted** (never a block on its own) when the coins are worth a lot for the character's level, when the sheet holds magical gear that is rare or a lot of it, or when the file carries more coins than the last signed `left` block it holds says it left a table with. The report shows the amounts and items by name. | **Accept** as it is; **accept with the coins held back** above a limit the DM types (the default is the threshold); **accept without the coins**; **hold back** a flagged item (taken off the playing copy and written to `parked`, as for missing content); **refuse** the character. |
| **Imported** | `born.how` is `imported-fgxml` (or a later importer's value, or `pregen`): the DM is told the stand-ins that import made (the count in `born`, not the importer's text). | Accept. |

**Customs** (the owner, 15 November 2026: "A DM needs to be able to screen money
when importing a character, customs if you will. We should add a highlight when
bringing in characters for large amounts of cash and magical gear." His worry: with
character archiving, "someone hoarding money though they always find a way"). The
owner asked for the highlight; the thresholds are not his and are **(design choice,
lead's proposal)**, constants in one object, `CUSTOMS`, in `compat.js`, so they can
be changed without touching a screen:

| Highlight | When |
|---|---|
| **Coins** | the coins are worth more than **500 GP for each level of the character** (level 1: 500 GP; level 12: 6,000 GP; level 20: 10,000 GP), by the Coin Values (`shops.md` Decision 5) |
| **Magical gear** | the sheet has **any item of Rare rarity or higher**, or **more than three items of Uncommon rarity or higher** (Common items are never highlighted); rarity is the pack's (`CONTENT.items[id].rarity`) |
| **More than it left with** | the file holds a signed `left` block (Decision 3) and the coins in the file are worth **more than that block's `coins`** by more than 100 GP: "more than when it last left a table", a gain no recorded table explains |

What it proves and does not, in the spirit of Decision 2: **coins in a file are the
player's claim.** Only the `left` block's total is a signed fact, and only about the
moment it left that table; the lineage does not record spending or earning coins
(only the `item` entries record gear), so customs can compare and say "more than
before" but never say a sum is honest. It is the DM's screen, not a guard, and the
screen says so ("The player says so"). **It is information for the DM**: the
highlight changes no verdict, the meter and the history grade are untouched, and a
file that passes everything else is not held up by it. What the DM chose is written
down like the other choices (the `joined` entry's `adjusted` count and the DM's
chronicle line, never public). The **offering player sees the customs part of the
report about their own file** ("Your coins and one Rare item will be shown to the
DM"), because a pending member is shown what concerns their own file (Decision 7).
**Coins and gear are never in the public summary** of Decision 8 (id, moniker, name,
class, level, the meter's figures), so a character's wealth is not shown in the
lobby.

**Stand-ins, modelled on the Fantasy Grounds importer.** The importer's
`adjustments` (`{ what, from, to, why }`) are the pattern: where a sheet needs a
value to load, the nearest legal one is used and the change is listed with its
reason. For a character arriving from a file the same list is built, shown to
both people, and written to the table's chronicle for the DM (never public) the
way `importfg.js` writes its report, and its count goes into the `joined`
entry. Stand-ins are **never** applied silently, and a stand-in is always
marked in the sheet header ("Subclass is a stand-in; its features are NOT this
character's") as the importer's is. The rules for each kind:

- A missing spell or item: removed from the playing copy (not replaced by a
  different spell), listed in `parked`.
- A missing subclass at level 3 or more, which `validate` cannot do without:
  the SRD subclass of the class, listed as a stand-in, exactly as
  `importFgxml` does.
- A different version of a pack entry: the table's entry is used.
- Anything else `validate` refuses: the DM is told and the character is
  refused; the table does not guess.

The stand-in applies **to the playing copy**. The player's file keeps the
original `sheet` until the character leaves, and `left` writes the sheet that
leaves with what is parked, so a character does not come home having lost a
spell it still has. When a character comes home with a stand-in subclass the
`left` block says so and the player's file marks it, so no table downstream
mistakes the stand-in for the real thing.

#### What changes in play, and what leaves

Inside the table the character is an ordinary party `pc`. Levelling, loot,
XP, equipping and attuning go through the actions that exist (`levelUp`,
`conclusion`, `give`, `equip`, `attune`). Nothing about a portable character
changes how a fight plays.

**What leaves.** The `takeaway` setting decides:

- `everything` (the default, the owner's answer): the sheet as it stands, level
  and items and attunement, the XP and **the coins it carries** (the owner, 15
  November, confirming the default of `shops.md` question 6: "yes, as items do"),
  **with the DM's sign-off at send-off**.
- `level-only`: the sheet with the items it gained at this table taken off
  (the record knows them: `item` entries). They are listed in `stayed` and
  stay on the table's record, not in the file. **The coins**: what it holds leaves
  whole when it is worth no more than what was admitted, and else as much as was
  admitted, so what it earned at this table stays (the record does not follow coins
  one by one, so this is the one rule that needs no history) **(design choice,
  lead's proposal; amended 28 December: "per-kind rule lost a player's change")**.
- `nothing`: the file leaves with the sheet it arrived with plus the history
  of what happened (`left` with the original sheet), no gains, and the coins it
  arrived with (by worth, as above). A table that
  wants a character to be "a guest" says this.

Whatever the setting, **the DM decides at the moment of leaving**. The
send-off screen (Decision 6) lists level, XP, the coins (one tick, with the amount)
and each item gained here with a tick for each, ticked as the setting says; the DM changes the ticks and
confirms, and the server builds the file from that and seals `left`. The
player sees the result before it is made and may say no to taking it. The DM
cannot take away what the player arrived with: the send-off only removes
things the record says this table gave.

*Who decides the level.* The DM sets the level the adventure starts at (Decision 8);
after that nobody removes a level a character earned at this
table, since a level is not an item; a DM who does not want it counted can mark
the character `nothing`. The meter shows what the record says.

**When a player leaves** (the existing `leave` handler in `tables.js` frees the
character and removes the seat): the player is offered the file first, with
whatever `takeaway` allows, before the character is released. If the player
disconnects without taking it, the table keeps the record until the table is
deleted, and the DM may produce the file for them later (`takeaway` still
applies).

**Cost.** A new action, a new server message pair (`offer`, `offerResult`), a
`compat.js`, the take-away flow. The one real engine change is `admit`.

### Decision 6: the level meter, and the screens

#### The level meter

**Question.** How does a bar show where the character is and where it
started, without a badge that overstates?

The meter is 20 segments, one per level, on a bar. A **notch** under the
segment of the level it was created at (`born.level`); the **current level** is
the last filled segment. Each filled segment has a **kind**, and the kind is
shown by pattern and by words, never by colour alone (colours come from the
theme tokens, `--accent` and friends, and no layout depends on a theme):

| Segment kind | Looks like | Words | Meaning |
|---|---|---|---|
| **Arrived** | Plain fill up to the notch, then the notch | "Created at level 12" or "Started at level 1" | Levels up to `born.level`: the character did not grow through them here; it was made at that level. For a character grown from level 1 the notch sits under 1 and there are no arrived segments to speak of. |
| **Earned, official** | Solid with a small seal mark | "Gained at a table recorded by the official server" | A `levelUp` with `basis: 'xp'` in a block signed by the official key. |
| **Earned, signed here** | Solid | "Gained at this table" | A `levelUp` with `basis: 'xp'` in a block signed by this server, which is not the official one. |
| **Earned, signed by a trusted server** | Solid with a small tick mark | "Gained at a table whose server you trust" | The same, signed by a key in the trusted set. |
| **Earned, signed by an unknown server** | Outlined with a dashed edge | "Signed by a server nobody here knows" | Valid signature, no one vouches: reads like self-reported on purpose. |
| **Granted** | Diagonal hatch | "Given by the DM, no XP" | A `levelUp` or `reset` with `basis: 'dm'`, in any signed block. Counts as the signer's record, flagged. |
| **Self-reported** | Empty box with dotted edge | "The player says so" | Levels the file claims that no signed block covers. |
| **Broken** | The whole bar greyed, a cross | "The record does not add up" | A signature failed or a link is missing. The character is shown, not trusted. |

Above the bar one plain line sums it up, written to be read aloud on a phone:

> Created at level 1. Grown through 3 tables. 9 levels signed by this server,
> 2 by a server you trust, 1 given by the DM. Edited since the last record.

and below it a Details button listing each block: the day, the signer
("this server", "a trusted server, key 3fa9...", "an unknown server, key
91c0..."), the level, the XP basis and whether XP came mostly from the DM's
bonus lines (more than half of a level's XP from bonus lines is called "mostly
awarded by the DM"). Wording lives in one table in `levelmeter.js`, the tests
read it, and no screen says "verified" alone.

**Created at 12 versus grown from 1.** The notch and the first line say it
without a click. A `born` of `by: 'self'` is the player's claim and the line
says so ("The player says it was created at level 12"). A `born` made by a
table (`by: 'table'`: the DM made the character with `setSheet`) is signed by
that table.

**Who sees it.** **Everyone** sees a character's level meter and history grade,
including in the lobby before joining (the owner's decision, replacing the
earlier default of owner and DM only). What everyone sees is the summary: the
meter's figures (level, where it started, the count of levels by kind) and the
grade. The block-by-block **Details** (each day, table and DM) stay with the
owner and the DM until the owner says otherwise (question 6). On the official
server the summary is kept beside the hash so it can be shown while the owner is
offline (Decision 8). The meter is also shown on the start screen's My
characters list with the same words.

#### The start screen

The lobby (`#lobby` in `index.html`) gets a single new button, **"My
characters"**, beside "Play solo". It opens a panel with:

- **New portable character**: opens the build screen with no game attached
  (below). Saving stores the file in `hextable.characters` and offers Export.
- **Import a character file** (`.hextable-character.json`) and **Import from
  Fantasy Grounds** (the same importer and report, `importfg.js`, run with no
  table; the result becomes a character whose `born.how` is `imported-fgxml`
  and whose report is shown now and not kept, because the importer's report may
  hold text from the player's file).
- A list of the characters on this device, each with its name, class, level and
  meter, and Export, Duplicate (a new `cid`: a copy that is a different
  character, so a fork is never a forgery of the same one), Delete.
- With a table code typed in the lobby, **Join with this character**.

#### The build screen without a game

`buildsheet.js` takes `act` and the engine's `getState` from the game it is in.
For a portable character it is given a *local* engine of its own (the same
`localTransport` the solo game uses, with a private storage key so it does not
touch `hextable.solo`): "New portable character" starts one, the player builds
as they would in a game, and Save writes the sheet that `sheet()` already
produces into the file with a fresh `cid` and `born`, `by: 'self'`. Opening an
existing file runs `fromSheet(file.sheet)` (the function that already loads a
sheet into the form), and on Save the names of the changed fields go to `edits`.
The build screen is otherwise unchanged; the engine still checks the sheet
(`validate`) when it is saved, so a portable character can never hold a sheet the
engine would refuse. A level above 1 built here is allowed and shown as
"created at level N, by the player", which is exactly what the owner asked the
meter to make visible.

#### The DM's screens

- **Table settings**: the `characters` and `takeaway` choices, and the list of
  trusted servers for this table.
- **The lobby**: a pending member with an offer shows its summary line and
  Review. Where an adventure states what characters it admits, the lobby applies
  that screening before the DM is asked (Decision 8).
- **The review**: the meter, the verdict in words, then the differences grouped
  by what the DM can do, each with its choice (Refuse, Accept, Stand in) and a
  default; **customs, when the file is highlighted, comes first and is marked as a
  banner** ("Customs: 3,200 GP in coins, a Ring of Spell Storing (Rare)"), with its
  choices (Decision 5) and the coins' limit as a number the DM can type; at the
  bottom Accept and Decline. On a phone the review is one
  column, tick rows at least 44 px, and the choices are text buttons.
- **The send-off**: reached from the sheet's menu and from the player's Leave:
  the ticked list of level, XP, coins and gained items; Confirm; the file is made and
  the player is offered the download.

### Decision 7: privacy

The repo and the public server are public. The rule: **the file carries
nothing about a person beyond the name the player gave the character.**

- Never recorded: the player's table name (`m.name`), a real name of anyone,
  the member id or session token, the join code,
  addresses, device information, chronicle text, notes, handouts, the table's
  map or other characters' names, any free text from a player or DM.
- Recorded: the character's name (it is in the sheet; the player chose it),
  levels, XP totals, pack ids, a date (never a time), a random table id, the DM's
  **moniker** (Decision 3), a server key id, the settings listed in `compat.js`.
  A moniker is a handle chosen for the purpose, never a real name; it is public
  on purpose, because reputation belongs to it (Decision 8).
- The offered file is stored in the table's record only while the table keeps
  it, shown to the DM, and removed when the offer is declined or the member
  leaves. It is not copied into the chronicle; the report's text goes into the
  DM's chronicle (not public) as the importer's does, and is cut at 8,000
  characters.
- The DM's export of a table (`export` in `tables.js`) holds the state. The
  records are not in the state and are not in the export, so exporting a table
  does not hand its players' histories around. Nor does the export carry a
  player's arriving file, its history, what was left aside or their name (stage
  P9's build notes; the lead's ruling, 28 December).
- Test data and examples in the repo use invented names.
- A table's records stay with the table's file until the table is deleted;
  there is no deletion path for a table today, which is a gap this spec does
  not close (listed in the review).

**Who sees what at admission.** A pending member is not yet in the game and
anyone with a code can be one. So the player is shown a report about **their
own file** (what the table cannot take: their entries by name) and the verdict
on their own history, and **not** the table's settings or its homebrew; those
are sent only after approval, as `stateFor` already holds. The DM sees the
whole report.

### Decision 8: the official server and online play

Recorded from the owner's decisions in #244. **Not scheduled.** Nothing in
Decisions 1 to 7 waits for this; it is written so that they do not have to be
redone when it comes. An official server is a service the project operates
(accounts, cost, moderation, take-down, abuse of the reputation board); that
work is named at the end of this decision and is for the owner to schedule.

**What "official" means.** One server, the project's own, built into the game.
It validates characters and their histories and keeps reputation. It is **not
required**: anyone can play and host without it, and such play is simply not
official. No separate service can grant the designation; other servers can sign
histories and those count as unofficial (Decision 4). "Official" rests on the
project's signing key, not on the code (AGPL: anyone may run a modified server).

**Moniker.** Everyone who uses the official server registers a **unique
moniker**, a chosen handle and never a real name. It is the only identity: no
real name, no address, no device data. A person without a moniker still plays
unofficially.

**What the official server stores per character: a hash.** Players keep their
characters on their own phone or PC. For each character id the server keeps the
fingerprint (hash) of the latest officially recorded state of its history and
checks it at each connection. A file presented later is official only if its
history leads to the recorded fingerprint, so an edited file, or an older copy
from before a loss or a death, is detected. New entries are signed and the stored
fingerprint moves forward. It cannot restore a lost file (server-side backups
could be a paid upgrade, outside this spec) and it cannot show a character in the
lobby while its owner is offline. The default is therefore to keep, beside the
hash, a **small public summary**: id, owner's moniker, name, class, level, the
meter's figures and, since 15 November 2026 (question 13), **the reputation
information**. That summary is public by design (it is what the lobby shows), so it holds
nothing else, and **nothing in it is personal information** (the owner: "Nothing should be
pii"). Which reputation fields exactly is the lead's proposal: the owner's moniker's
reputation **grade** (one word from a closed list), the **number of tables completed**
and the **date of the first record** (a date only), the same figures the meter already
shows for history. No score a person could be ranked or identified by, no table, DM or
player names, no times; the consent, visibility and contest rules of review point 15 apply
before any of it is collected.

**Unique ids and forks.** Every character has a unique id (`cid`), and **every
fork is a unique character**: when a character is forked, one keeps the original
id and the other gets a new one, with the shared ancestry visible in its
history. Proposed rule, awaiting the owner's confirmation: the original keeps its
id and the fork gets the new one. On the official server a character id can be in
one adventure at a time, so playing it in a second adventure means forking it
first. If two diverged histories with the same id ever reach the official server
(played off the record in two places), the first one seen keeps the id and the
other is registered as a fork. This replaces the earlier "one copy at two tables:
allowed" default for official play; unofficial servers still only flag neutrally
(Decision 4). The "Duplicate" button on the start screen already makes a new id.

**Admission to an adventure.** How characters arrive is a step of setting up the
adventure, and **every character is new to that adventure**. The DM switches on
the routes: **built at the table**; **from the DM's stable** (characters the DM
keeps); **supplied by a player and approved by the DM** (the flow of Decision 5);
**nominated by a player** (the player proposes one the DM holds or may make).
The DM sets the adventure's character level. A character above it can be
**forked**: a duplicate rewound to that level with later history stripped,
marked as a fork. A lower-level one may be raised at the table, recorded as such
(the lead's assumption, unconfirmed). What leaves with a character is everything,
with the DM's sign-off at send-off (Decision 5). An adventure also states what
characters it admits; the first screening item is the character (level,
compatibility, history grade) and **the lobby applies it before the DM is
asked**. Stretch: the DM can **suspend** things a character brings (an item that
would undo the adventure) for the length of the adventure; items first, spells
and features later.

**The lobby.** It lists games with information such as one-shot or campaign,
estimated length and reputation for completing adventures. A character's level
meter and history grade are visible to everyone there, before joining.

**Reputation and reliability.** A **reputation board** (reputation, not power) for
a community that generates its own interest. **Reputation belongs to the player
(the moniker), not to a character**; a player may have many characters. It grows
**only from play recorded on the official server**, so it is attributable by
nature. **Reliability is its own stat**, separate from reputation: for example how
often a player finishes the estimated play time of the adventures they join, so
that someone who constantly drops out is visible. **DMs have reputation too**: a
moniker has a DM reputation and a DM reliability beside its player ones.

**Play statistics.** Statistics on how long play takes are collected from the
outset, for regression against things like DM reputation, monsters per
encounter, number of encounters and types of monsters, with the aim of honest
estimated lengths in the lobby. They are **non-attributable**, **completely
transparent** (anyone can see exactly what is reported) and carry a **separate
switch with no penalty for opting out** (reputation never depends on it). Two
streams: the anonymous statistics carry a reputation *band*, not a moniker, so no
table or person can be picked out; reputation records are attributable and are a
separate thing. They use UTC timestamps; the proposed default is exact durations
but start times rounded to the hour, and coarse buckets reported only above a
minimum number of games, so a small table is not identifying.

**Dates.** A character's history shows the date only (Decision 3). The anonymous
statistics use UTC timestamps, rounded as above.

**AI stand-ins and companions (recorded, not specified here).** An AI takes over
the character of a player who bails out, with an **engagement score** that can
correspond to a player's, possibly in facets (imagination, tactics, aggression,
compassion, effectiveness). Stepping away mid-fight (pushing down the order, a
"need a break" button, an AI stand-in for the gap) is recorded on #246, the
connection status indicator on #246 as well. Companions (familiars, pets, mounts,
summons) are a player controlling more than one creature, attached to a
character; they need their own spec (listed in the index). A wanted importer is
Roll20 (no official file export exists; it would read a third-party extension's
export and needs a sample). A ready-made hero or an imported character becomes a
travelling character whose history starts with one self-reported line saying how
it arrived (`born`, Decision 3).

**Points the eventual build must face.**

- **A service the project runs:** accounts, cost, moderation, take-down, and
  abuse of the reputation board.
- **Scores about how a person plays are personal data:** consent, visibility,
  deletion and European privacy law apply. A player must be able to **see,
  contest and remove their own** scores; the engagement score and the
  reputation and reliability stats are designed to that. Consent for the
  anonymous statistics must be freely given, which is why opting out has no
  penalty.
- **The designation rests on the project's signing key.** Its loss or leak is the
  operator's emergency (a new key; old official files then read as unknown until
  re-signed), stated in the operator notes.
- **Public summary and the lobby are public.** Nothing in the summary may be
  something a player would not want a stranger to see.

**Cost.** A server the project runs, a registry of monikers, the hash and summary
store, the reputation and statistics stores, and the privacy work. None of it
touches `apply()`: it is bookkeeping about what the engine did, like the record
of Decision 3.

## What the engine and server must add

One table for the engine and server lanes. "Touches" is the file that changes.

| # | Addition | Kind | Who may send | Touches | State version |
|---|---|---|---|---|---|
| A1 | `lineage.js`: canonical JSON, SHA-256 hashes, `lineageStep`, block building and `verifyChain`, `meter` | pure rules | n/a | `packages/rules/src/lineage.js`, `tests` | no |
| A2 | `characterfile.js`: envelope shape, limits (192 KB, bundle 96 KB and 48 entries, `HOMEBREW_CARRY`), parse and build (the optional `coins` and `homebrew.bundle`) | pure rules | n/a | `packages/rules/src/characterfile.js`, `tests` | no |
| A3 | `compat.js`: the differences, the stand-in rules and customs (`CUSTOMS`) | pure rules | n/a | `packages/rules/src/compat.js`, `tests` | no |
| A4 | Settings `characters`, `takeaway`, `level` | settings | DM (`setting`) | `engine/dm.js` (`SETTINGS`) | no (absent means default) |
| A5 | Action `admit` (with `coins`) | action | DM (the server composes it) | `engine/characters.js`, `tests` | no |
| A6 | Server key, `GET /api/server`, the built-in official public key, the DM's per-table trust list | server | n/a | `packages/server/src/identity.js` (new), `index.js` | no |
| A7 | Per-table record `chars`, sealing, `reconcile`, `revoked`, fork check | server | n/a | `tables.js` | no |
| A8 | Messages `offer`, `offerResult`, `take` (the file for the owner or DM), frame limit raised for a player while `characters` is not `new`, to the 192 KB file plus the envelope (amended 20 November) | server messages | pending member, member, DM | `tables.js`, `index.js`, `packages/server/README.md` | no |
| A9 | `view.js` unchanged. `playerView` sends no `chars`. A test that proves it. | review | n/a | `tests` | no |

Nothing here lets a client send what the engine should compute: the client
sends a file and a choice, and the server computes the report, the verdict and
the block.

## Tasks

Ordered so each stage is useful alone. "Opus" is the strongest model and the
engine lane (these change `tables.js`, `index.js` or the engine); "Sonnet" is a
client or server lane agent; "Haiku" is enough for small, well-specified
content. Each task is one pull request and lists the files it may touch
(`AGENTS.md`). Every one runs `npm test` and `npm run build`; client ones are
checked at 390 x 844 with touch and at 1280 x 800.

| # | Task | Lane | Model | Touches | Done when |
|---|---|---|---|---|---|
| P1 | **Lineage, pure.** A1: canonical JSON (keys sorted, integers only), `sheetHash`, `lineageStep` for `levelUp`, `reset`, `xp`, `item`, `verifyChain` with verdicts, `meter` segments. Ed25519 and SHA-256 through `globalThis.crypto.subtle`. | engine | Opus | `packages/rules/src/lineage.js`, `packages/rules/test/lineage.test.js` | A chain made in the test verifies; changing any byte of an entry, a signature, `prev`, `head` or the sheet gives `broken` (or `editedSinceLastBlock` for the sheet alone); a key nobody trusts gives `signed-unknown` and the same meter weight as `self-reported`; a levelUp whose XP is below `xpFor(to)` has `basis: 'dm'`; a 5,000-entry or deeply nested hostile chain is refused in bounded time and never throws; two runs give identical bytes. |
| P2 | **The file, pure.** A2 and A3: envelope limits and parse, `compat` with the kinds of Decision 5 and the stand-in rules. | engine | Opus | `packages/rules/src/characterfile.js`, `compat.js`, tests | A file with an unknown top-level key, a sheet over 20,000 characters, an `at` that is not a date, or a free-text field is refused; a sheet naming a spell the table lacks gives "missing content, can: refuse / accept without / stand in" and the stand-in removes exactly that spell and lists it in `parked`; a level-3 sheet whose subclass is missing gets the SRD subclass as a marked stand-in; no stand-in is ever silent; customs highlights 6,001 GP at level 12 and not 6,000, a Rare item and not a Common one, four Uncommon items and not three, and coins 101 GP over a signed `left` block's total and not 100, each with the amounts in its sentence; a file with `coins` of 10^9 or a negative or fractional kind is refused. **Amended 20 November (#592):** a file with a `homebrew.bundle` of 49 entries, one over 96 KB, a `monsters`, `objects`, `rules` or `packs` key, or an entry nothing of the sheet names is refused or reported piece by piece with the sentences of `homebrew.md` Decision 4; a bundle at the limits parses in bounded time. |
| P3 | **Server identity and sealing.** A6 and the signing half of A7: `identity.js`, the key file, `GET /api/server`, the built-in official public key (the verdict `official`), a `chars` record per table, seals at `joined`, `levelUp`, conclusions and `left`, `reconcile` and `revoked`, the fork check. | server | Opus | `packages/server/src/identity.js` (new), `index.js`, `tables.js`, `packages/server/README.md`, `packages/server/test/` | A level-up at a table appends an entry and a signed block with the server's key id and the day; undoing it appends a `revoked` block, never deletes; the key is read from `DATA_DIR` across a restart and the start-up line prints the key id; the private key is in no table file, export or undo file (a test greps them); the server refuses to sign when its key could not be written. |
| P4 | **Settings and `admit`.** A4 and A5. The coins part needs the purse of `shops.md` P3; until then a file's coins are listed and held back in full. | engine | Opus | `engine/dm.js`, `engine/characters.js`, `tests` | `setting characters own` is accepted and refused for a player; `admit` makes a party character, claims it for the member, refuses a second character for the same member, a thirteenth character and a sheet `validate` refuses, and changes nothing when it refuses. |
| P5 | **The offer, server side.** A8 (offer, offerResult, frame limit) and the review result kept with the pending member. | server | Opus | `tables.js`, `index.js`, `packages/server/README.md`, `packages/server/test/` | A pending member's offer is checked by the server and stored; the DM's `lobby` message gets a summary and the report, never a player's; an offer over 96 KB, a second within ten seconds, or one at a table whose `characters` is `new` is refused; accepting sends `admit` and the player has the character; declining says why; a pending member sees only the report about their own file, which includes their own customs highlight and no one else's. **Amended 20 November:** the offer limit is 192 KB; the review result holds each piece's reading and its Allow or Deny, and a pending member's reply names only pieces of their own file. |
| P6 | **My characters, client.** The start-screen list, New portable character, import and export of files, the build screen without a game, Import from Fantasy Grounds with no table. | client | Sonnet | `packages/client/index.html`, `style.css`, `mycharacters.js` (new), `buildsheet.js`, `importfg.js` (an entry point only), `transport.js` (one storage key), `tests/` | At 390 x 844 a player builds a level 12 character with no game, saves it, exports it, imports it on a second "device" (a cleared storage) and the file is the same; its sheet passes `validate`; the file has `born: { level: 12, by: 'self' }`; opening and re-saving it with a changed spell list adds an `edits` entry that names `spells` and no values. |
| P7 | **The level meter.** The component and its wording table. | client | Sonnet | `packages/client/levelmeter.js` (new), `style.css`, `tests/` | The wording test passes for every verdict and no string contains "verified" without a signer; each segment kind is told apart without colour (patterns tested by their class names and by the words); a created-at-12 file and a grown-from-1 file give different first lines and notches. |
| P8 | **Join with a character and the DM's review.** The lobby choice, the offer, the pending line, the review screen with the report, Accept and Decline, and the table settings. | client | Sonnet | `index.html`, `style.css`, `app.js` (small), `tablecontrols.js`, `reviewchar.js` (new), `transport.js` (message pass-through), `tests/` | A DM and a player in two windows: the player offers a file; the DM sees the summary and the review at both sizes; Accept puts the character in the party owned by that player; Decline tells the player why; the pending player's screen shows no table setting; a file with 7,000 GP at level 12 shows the customs banner first, with its choices, at both sizes, and accepting with the coins held back above 6,000 GP admits the character with 6,000 GP and lists the rest as parked. **Amended 20 November:** the review lists a character's homebrew pieces one by one, each with its reading, its own Deny (default) or Allow, links between pieces, and an "Allow all of this character's pieces" button that only fills the screen; a declined piece shows as removed. |
| P9 | **Send-off.** The `take` message, the send-off screen, `takeaway`, the DM's ticks, the player's confirmation, the file and the `left` block; Leave offers it first. | server, client | Opus (server), Sonnet (client) | `tables.js`, `packages/server/README.md`, `sendoff.js` (new), `app.js` (small), `tests/` | A character that gained a level and a magic item at a table leaves with both under `everything`, with the level only under `level-only`, and with neither under `nothing`; the DM's ticks change that; the file verifies back at the same server as "signed here"; a stand-in subclass is marked in the file; coins leave under `everything`, only as they arrived under `level-only` and `nothing`, and the `left` block's `coins` is the worth of what left. |
| P10 | **Stretch: a character in two files.** Detecting that the incoming chain forks a block this server sealed, and showing it. Also the DM's "trust this server" tick and the operator list shown in settings. | server, client | Sonnet | `tables.js`, `reviewchar.js` | A file with a block removed and returned to its sealing server is reported "continued here by another copy"; the trust tick adds the key id to the table's list and the next file from that key reads "signed by a server you trust". |
| P11 | **Carry a character's own homebrew (#592).** In My characters, a player attaches pieces to a character from a pack file they hold: only the kinds a file may carry, only pieces the sheet names, with the size guard shown as room left; the file's `homebrew.bundle` and `needs.homebrew` are written, and a file with a bundle that a table refuses or the DM declines is not changed. | client | Sonnet | `mycharacters.js`, `index.html`, `style.css`, `tests/` | At 390 x 844 a player attaches a homebrew spell and a companion to a character, exports, and imports on a second "device": the bundle is the same and `needs.homebrew` lists both ids and hashes; a piece the sheet does not name, a monster that is not a companion and a fiftieth entry are refused on the screen with the sentence; a file offered at a table and declined for one piece still holds that piece. |

Customs and the coins in a file wait for the purse of `shops.md` (P3 there); the rest
of P2 to P9 do not.

Decision 8 (the official server, monikers, the hash and summary store, reputation,
the lobby, the adventure setup and forks) has no tasks yet: it needs the owner's
decision to run a service and a spec of its own for the server side. A1 to A9
and P1 to P11 are built so that it can be added later (the `official` verdict,
`dm` and `fork` fields, `cid` uniqueness) without redoing them.

The first four can run in parallel after P1 and P2 are agreed; P5 needs P3 and
P4; P8 needs P5 and P7; P9 needs P3; P6 needs only P1 for the file shape and
can start with a stub.

## Security and hidden-information review points

Each is a thing a reviewer of the pull requests above must check.

1. **A file is untrusted input.** The offer is parsed with bounds before anything
   else: at most 192 KB (96 KB without a homebrew bundle), 400 entries, 100 blocks, 8 keys, depth under 12, no
   function, no key outside the listed shapes, no string over 200 characters
   outside the sheet. `JSON.parse` of a hostile document throws on deep nesting;
   the server catches it. The hash and the Ed25519 checks use only data the file
   carries.
2. **The server's verdict is the one the DM sees.** A client may compute and
   show its own meter to its owner; the DM's review is built from the server's
   result, and a message from a client claiming a verdict is ignored.
3. **No client sends a block, a key id for this server, or a `joined` entry.**
   Blocks are made only by the server from `apply()`'s result; a file with a
   block claiming *this* server's key id that does not verify is `broken`, not
   "signed here".
4. **The private key never leaves `DATA_DIR/server-key.json`.** Not in a
   table file, an export, the undo file, a log line, an error message or the
   `/api/server` response. Written with mode 0600. A test greps for it.
5. **`playerView` must not carry the record.** (The public summary of
   Decision 8 is not the record: it is served by the official server's lobby,
   holds only the fields listed there, and is never put in `state`.) The record is not in `state`, so
   it is not in `playerView`; a test builds a table with records for three
   characters and asserts that no player's view and no player's event contains
   `cid`, a block, a hash or an `entries` key. A player is sent their own
   record only by the `take` message, to the member who owns the character.
6. **Events carry nothing new to players.** The record is made from events the
   owner was already sent (`xp`, `std`, `gear` for an open creature,
   `levelReady`); `lineageStep` reads state before and after, and a test checks
   that a hidden creature, a hidden object or the DM's notes never appear in an
   entry.
7. **A pending member is not in the game.** The offer's result to the player
   names only things from their own file. No table setting, no homebrew entry
   name, no member list. The lobby's `pending` list still goes to the DM only.
8. **Rate and size.** One offer per ten seconds per member, three stored, a
   joined-per-address limit already exists (`allowJoin`); the frame limit is
   raised only for a player at a table whose `characters` is not `new`, and the
   per-connection message bucket still applies. Verifying 100 signatures is
   bounded work; a test runs a worst-case file against a time budget.
9. **Replay and splice.** A block is bound to `cid`, `n`, `prev`, `tid` and the
   head hash; a block cannot be moved to another character or reordered. A
   test splices a block from character A into character B's chain and expects
   `broken`.
10. **Undo.** `reconcile` runs after `undo`, `redo` and `rewind`; a signed
    entry that no longer matches the state is revoked by an appended block, and
    a test undoes a level-up after the seal and checks the verdict.
11. **Stand-ins.** Never silent; always in the report, the chronicle (not
    public), the `joined` count and the sheet header. A stand-in is never
    written back as if it were the player's real choice.
12. **Names and text are escaped.** A character name, a `parked` name and a
    pack name are shown with the escaping the client already uses (`esc`); a
    name with markup shows as text. The envelope limits cap their length.
13. **A gap, named.** There is no deletion path for a table or a member's
    record today (`IDLE_MS` only stops counting a table against `MAX_TABLES`),
    so records stay with the table file. The README of the server states it.
14. **Key identity.** For an unofficial server the key matters only to people
    who trust it: a leaked key lets anyone forge "signed by this server" files;
    the operator's remedy is a new key, after which old files read as unknown.
    For the **official** key a leak lets anyone forge official files; the
    project's remedy is a new key built into a new release, stated in the
    operator notes, not hidden. A modified server cannot make its own blocks
    official: a test presents blocks signed by another key claiming to be the
    official one and expects `signed-unknown`.
15. **Scores are personal data** (Decision 8): reputation, reliability and any
    engagement score need consent, visibility, contest and deletion before they
    are collected. Anonymous statistics must be non-attributable (a coarse
    bucket, a minimum count, hour-rounded UTC start) and their opt-out must change
    nothing about a player's reputation.
16. **Customs reads a claim and says so.** `coins` in a file is untrusted input:
    each kind a whole number from 0 to 10,000,000, at most five kinds, no other key;
    a hostile value refuses the file whole. The customs result is built by the server
    and sent to the DM and to the offering player only; it is in no player's view, no
    lobby summary and no public summary, and a test builds a table with a rich
    pending file and asserts that no other player's message holds its coins or items.
    The DM's choice (held back, without, refused) is made by the server's `admit`,
    never by a client's claim.

## Risks

- **People will read "official" and "signed" as "honest".** The whole design bends to avoid it:
  grades, the unknown-signer rule, the wording test. If playtests show the
  words still mislead, the meter loses its tick marks and keeps only the
  words.
- **A DM hands out levels.** The record says `granted` and "mostly awarded by
  the DM"; it cannot stop it. The feature is a label, not a guard.
- **The record is observation, not replay.** If `lineageStep` misses a way a
  character can gain a level (a new handler), the record has a gap. The test in
  P1 lists every handler that changes `e.sheet.level` and fails when a new one
  is not covered.
- **Browsers without Ed25519.** Verification falls back to the server; the
  screen says so.
- **Storage.** 20 characters of up to 96 KB is under 2 MB, inside a typical 5 MB
  quota but shared with `hextable.solo`; the panel shows the room left.
- **Customs is a screen, not a guard.** A player who hides coins in a second file, or
  spends and re-earns elsewhere, is not stopped; the highlight is there so the DM sees
  what a file says and decides. The thresholds are guesses until a real table uses
  them (the owner has not set numbers), and a table that finds them noisy changes
  one constant.
- **Two tables, one copy.** Fork warnings may annoy honest players. The wording
  stays neutral ("continued here by another copy").

## Questions for the owner

Questions 1, 4, 5, 6 (in part), 7, 8, 9, 10 and 11 were answered or overtaken by
the owner's decisions in #244; their answers are in "What the owner has settled"
and Decision 8, and are recorded here so nobody asks again. Questions 15 and 16 were
answered on 15 November 2026 (issue #193, the comment "Q&A lead, 15 November, 08:00
ET", with the shops questions), and questions 2, 3, 6, 10, 12, 13 and 14 on the same
day (the comment "Beej (lead 4), 15 November, 09:45 ET"). Every question now has an
answer; the lead's proposals inside them are marked.

**Owner's answer, 20 November 2026** (#592; issue #349, proposal 1). On a character carrying homebrew: "why the
limitation. The DM has to approve any homebrew. Agreed, no monsters unless it's a companion or something specific to
the character. A homebrew rule that affects the table shouldn't be in a character sheet, it should be in a table
package. can we separate those. The character should have equipment and special spells, etc." *What changed:* the
file may carry a character's own pieces (spells, items and equipment, feats, subclass, species, a companion) and
nothing table-wide; the 12-entry, 24 KB cap is replaced by a size guard for the server (the file 192 KB, the bundle 96
KB and 48 entries); each piece is allowed or declined by the DM one at a time and a declined piece is removed. The full
amendment, its four questions for the owner (numbered 10 to 13 there) and the rows affected are in `homebrew.md`,
"Owner's answer, 20 November 2026" and Decision 4. Here: the file shape and limit (Decision 1), the missing-content
row (Decision 5), A2, A8, P2, P5, P8 and the new P11.

**Answered**

1. *A list of servers the project vouches for?* **No list; one official server
   whose key is built into the game, and no way to grant the designation to
   another.** Other servers are unofficial; a DM may trust a key for one table,
   which never makes it official.
4. *What leaves.* **Everything, with the DM's sign-off at send-off.**
5. *The DM's name in the history.* **The DM's moniker, always.**
7. *What an unapproved or refused player is told.* **About their own character:
   the compatibility report, and accepted, refused or accepted with changes, plus
   an optional short DM note.**
8. *Accounts.* **A moniker on the official server, not a server-held library:
   the official server keeps a hash and a small summary; backups may be a paid
   upgrade.**
9. *Ready-made heroes and imports.* **Yes; they become travelling characters and
   their history starts with one self-reported line.**
11. *A signed day.* **Date only in the history; anonymous statistics use UTC
    timestamps.**
15. *Customs: should the DM be able to screen money and gear when a character is
    imported?* **Answered 15 November 2026: yes.** The owner: "A DM needs to be able
    to screen money when importing a character, customs if you will. We should add a
    highlight when bringing in characters for large amounts of cash and magical gear."
    His worry: with character archiving, "someone hoarding money though they always
    find a way." What changed: a **Customs** row in Decision 5's "What is compared",
    with the DM's choices, the offering player's view of it, and the privacy rule
    (never in the public summary); the file's optional `coins`; `admit` takes `coins`;
    `CUSTOMS` in `compat.js`; tasks P2, P4 and P8; review point 16. The **thresholds**
    (500 GP a level, Rare or higher or more than three Uncommon, 100 GP over the last
    signed `left`) are the lead's proposal, not the owner's, and wait for his
    confirmation. Character archiving is his thought aloud, not a design in this spec.
16. *Do coins leave with a character?* **Answered 15 November 2026: yes, as items do,
    under `takeaway` and the DM's send-off** (the default of `shops.md` question 6,
    confirmed). What changed: "What leaves" in Decision 5, the send-off's coin tick, the
    `left` block's `coins`, task P9. How `level-only` and `nothing` treat coins is the
    lead's proposal.

**Also answered 15 November 2026** (issue #193, the comment "Beej (lead 4), 15 November, 09:45 ET";
the owner's page of questions)

2. *Default table policy.* **Changed: bring-your-own characters is on from the start; the DM
   still reviews each.** What changed: the `characters` default is `own-trusted`
   (Decision 5's settings table); a table that wants today's behaviour sets `new`.
3. *Level limits for own characters.* **Changed: a level range is required.** What changed:
   the `level` setting is a required range while own characters are allowed, with the
   "offer held until set" rule; a higher character is forked, a lower may be raised
   (Decision 5 and 8). The enforcement is the lead's proposal.
6. *Who sees the block-by-block details.* **Default confirmed: the owner and the DM
   only.** What changed: nothing.
10. *Fork id rule.* **Confirmed, in the owner's words:** "We talked about a hash, that coupled
    with an id is what makes someone special. When you twin a character you're creating a
    copy and that copy will now have an id and a hash. since it's essentially copy and paste,
    the new one would have the new id. It's not like a biological split where the character
    itself splits." So: the original keeps its id, the copy gets a new one; on the official
    server an id is in one adventure at a time; the first of two diverged histories seen
    keeps the id. On unofficial servers a copy at two tables is allowed and flagged
    neutrally. What changed: nothing; the wording is his.
12. *Operator trust lists.* **Changed: yes.** A self-hosting operator may list trusted keys
    for all their tables. What changed: Decision 4's "not built" becomes an operator-wide
    `TRUSTED_KEYS` list beside the DM's per-table tick (task P10 and A6); a key on it makes
    a history "signed by a server this table trusts", never official, and the DM can still
    see which list it came from. The list's file and format are the lead's proposal: a file
    in `DATA_DIR`, key ids and names only, read at start-up.
13. *The public summary's contents.* **Changed, more.** The owner: "start with teh default but
    we need the rep info in there as well. Nothing should be pii". Read as the default
    fields plus the reputation information, and no personal information. What changed:
    Decision 8's summary (above); the exact reputation fields are the lead's proposal and
    wait for his confirmation.
14. *Raising a lower-level character at the table.* **Default confirmed: allowed, recorded
    as raised by the DM (`basis: 'dm'`).** What changed: nothing.

## Build note: My characters and the solo party (#308)

The first slice of P6, built ahead of P1 and P2 with only what the device list and the file need. Decision 1's option C is as written; what
was settled while building:

- **The file.** `packages/client/mycharacters.js` makes and reads exactly the envelope of Decision 1 (`format`, `v: 1`, `cid`, `sheet`, `born`,
  `blocks`, `edits`, `keys`, `needs`, `parked`). `blocks`, `keys` and `parked` are written empty and **never read**: a file that carries them
  is imported without them and a note says so. `born.by: 'table'` is read as `'self'` for the same reason (nothing here can check a signature).
  `parseFile` refuses, with every reason listed, a file over 96 KB, one that is not JSON, one with a field the envelope does not have, a bad
  `cid`, a `born` that is not `{ level 1..20, how, by }`, `edits` that are not `{ at: 'YYYY-MM-DD', fields: [names] }`, and a sheet `validate`
  refuses (which is also what keeps non-SRD content out). The file kept is rebuilt from the parts that were checked. When P2 lands its
  `characterfile.js` should replace `parseFile`; the tests in `packages/client/test/mycharacters.test.js` are the cases it must keep.
- **The list.** `localStorage` key `hextable.characters` (the key Decision 1 names), at most 20, each entry a character file. Every entry is
  read back as a file is, so a hand-edited or damaged value is not shown (and is dropped at the next save; the screen says how many).
  Every access is in try/catch; a browser that refuses storage still plays (starters) and says why My characters is empty. Same `cid` twice is
  refused on import (Delete the old one first, or Duplicate); a copy gets a new `cid`.
- **Edits.** Saving from the build screen, or renaming, adds `{ at: today, fields: [names of the sheet fields that differ] }`, never values,
  at most 50 kept. `born.level` is the level the character was first saved at and does not change.
- **Limits** are one object, `LIMITS` in `mycharacters.js`: party 1 to 6, level 1 to 20, 20 saved, 96 KB a file. Each disallowed choice in the
  lobby says why next to the choice (a starter or a character already in the party, a sheet `validate` refuses, no one chosen, My characters full).
- **The build screen** is the one panel `buildsheet.js` already makes, opened with `openBuild({ mode: 'mine', sheet?, onSave })`; Save calls
  `onSave(sheet)`, which returns '' or a reason shown with the other problems. It opens above the lobby (`.over-lobby`). No second panel, no second
  engine: nothing is sent to `apply()` because no game exists yet.
- **The party.** `newGame(seed, { party })` in `scenario.js` takes 1 to 6 entries, `{ pregen: id }` (a starter, once at most) or `{ sheet }`
  (`validate` must pass; a bad party throws and nothing is made). Built heroes are `pc1`..`pc6` and keep their sheet (as `setSheet` keeps it);
  the starters keep their ids. This was less engine change than a `setSheet` per hero after `newGame`, which could not take the four starters
  away. Hex and square valleys both place up to six. Without the option the valley has the four starters, built from their sheets (#672: `PREGEN_SHEETS` in `content/srd52/pregens.js`, through `derive`; the typed record beside each sheet is kept for the starter lists and tests, and `derive.test.js` fails if they drift). The lobby remembers the last party
  (`hextable.party`, `{ count, picks }`) and **Continue** keeps the saved game as it is; **New game** (two taps, in the lobby or in the menu) starts with the remembered party.
- **Not built, as the issue says:** keys, blocks, servers, the level meter (P7), Import from Fantasy Grounds with no table, species and
  background (a sheet has no field for them), a multiclass sheet in the build screen (`fromSheet` reads one class: such a character can be listed,
  exported, imported and played, but its Edit button says it cannot be opened yet).
- **For a player joining a table later (P8, not built):** the lobby's Join would need a chosen entry from this list sent as an offer; the file is
  already the shape P5 expects, and `LIMITS` and `pickProblem` can be reused for what a table admits. The server has no `admit` yet (P4).

## Build notes: offering and admitting in the engine (#757 part 1)

P4 built, with the offer kept in the game state rather than only on the server (the server's `offer` message, P5, is not built and `tables.js` is not
touched). What was settled where the spec was silent, each time by the reading that keeps the DM in control:

- **Actions.** `offer { sheet }` (a player; the DM has `setSheet`), `admit { user, userName?, ack?, at? }` and `decline { user, note? }` (DM only), in
  `engine/characters.js`. `admit` also takes `sheet` in the spec's form for a server that holds the offer itself; if an offer from that player is in the
  state the two must be the same sheet, else it is refused. A player cannot send `admit`. All checks come before any change, so a refusal changes nothing.
- **Where the offer lives.** `state.offers`, a list of `{ user, sheet }`, one for each player (offering again replaces it, as flow 6 says), at most 12.
  It is classed `withheld` in `STATE_FIELDS` (`view-fields.js`); the events `offered`, `declined` and `admitted` are told to the DM only. No state
  version change: an absent list means no offers, and a bad one is read as none. `offer` and `decline` are never undone (they are lobby changes);
  `admit` can be, and the offer comes back with it.
- **Nothing is admitted by itself.** The spec has the DM review each offer, so under every value of `characters` the DM sends `admit`. `characters`
  (default `own-trusted`; absent means it) decides only: `new`, offers and admits are refused; `own-trusted`, the DM's `ack: true` (the tick that the
  history is not vouched for) is required; `own`, no tick. The engine cannot vouch for a history (signed blocks, P1 and P3, are not built), so every
  offered character counts as self-reported and `own-trusted` asks for the tick every time. A verdict the player sends is never read.
- **The level range.** `level` is a setting (`setting level` takes a level or `{ min, max }` and keeps `{ min, max }`), required for `admit`: with
  none set an offer is held (the DM's `offered` event says so) and `admit` says "Set a level range before admitting characters". A character above
  `max` is refused (the fork is Decision 8's, not built); one below `min` is let in as it is, with a `manual` note to the DM (question 14's "raise"
  is the DM's `levelUp`, which records itself; nothing here raises it).
- **The name.** The server does not put the player's name into an offer, so `admit` takes `userName` from the DM's action, cut to 40 letters.
- **Not built here:** `takeaway` (P9), the coins part of `admit` (needs the purse, shops P3), stand-ins and compat (P2), and telling the offering
  player the outcome (it needs a field or event only that player is sent; part 2 with the server and client).

## Build notes: the history and the file, pure (P1 and P2, #2165)

`packages/rules/src/lineage.js`, `characterfile.js` and `compat.js`, with their tests. Nothing calls them yet: no engine, view, server or client
change. What was settled where the spec was silent, or where the game has moved since it was written:

- **Hashes** are the packs' own SHA-256 (`sha256` in `content/packs.js`), which gives the same hash and also works on a page served without https; only
  Ed25519 and a key's id use Web Crypto. Where the device has no Ed25519, `verifyChain` answers `unchecked: true` with every signer read as unknown.
- **The file's verdict is the weakest signer in the chain**, so a forged first block is not covered by an honest second one. The meter still shows each
  level by its own signer. A segment is `{ level, kind, signer, weight, bonus? }`; `weight` is 0 for an unknown signer and for the player's word alike.
  `none` is no history at all; `self-reported` a file with no blocks. `blocks[].signer` may also be `official`.
- **`consistent: false` is not `broken`.** Broken is a shape, link, key or signature that fails (and it is refused); inconsistent is a chain that
  verifies and whose entries do not add up. A signature or key in a second base64 spelling is broken.
- **`born.by: 'table'` counts only when a signed `born` entry says so.** Levels a file brings to a `joined` that no block covers are self-reported.
- **`fork` on `joined`** is the id of the character it was copied from. A fork starts a chain of its own.
- **`revoked { n }`** must be signed by the server that signed block `n`, and every later block with entries must be taken back with it.
- **`reset`** is any change of level or class that is not a `levelUp`, one level included, so no change goes unrecorded. `levelUp.xp` is the XP held
  before it, because making the character again raises its XP to the new level's.
- **`item.why`** has four more words than the spec's three, for ways to gain and lose things built since: `bought`, `sold`, `used`, `found`. What a spell
  makes for a while (`granted`) is not recorded.
- **Optional fields:** a block may hold `rules` (the settings of `BLOCK_RULES`, for the "Table rules" row), `left` a `standIn: true`, and `born` in the file
  an `adjusted` count for the "Imported" row. A moniker is one word of up to 32 letters, digits, `_`, `.` and `-`.
- **The file** is refused whole for anything outside its shape, a bundle key a character may not carry included. `HOMEBREW_CARRY` is in
  `characterfile.js`, not beside `HOMEBREW_LIMITS`. A sheet that names what a table lacks is a good file.
- **`compat(file, table)`** needs `table.history` from the server's own `verifyChain`; without it the character can only be refused.
  `playingCopy(file, table, choices)` makes the sheet that plays. A missing thing, a level out of range and a history that wants the tick must be decided;
  the rest is accepted unless refused. A stand-in subclass's own choice gets its first option, listed like the rest.
- **Allow** is two steps: `settlePieces` says what the ticks come to, the server adds those pieces to the table's overlay, and `compat` runs again.
- **Not built:** the fork and the raise themselves (they are only offered), `reconcile` (P3), the generated reading of a piece beside its Allow (`readEntry`,
  P5). Items of rarity `varies` (Feather Token, Spell Scroll) are never highlighted at customs. `mycharacters.js` still has its own `parseFile` (P6).

## Build notes: P3, the server's key and sealing (#2234)

`packages/server/src/identity.js` (the key) and `chars.js` (the records), with `lineage.js` doing the reading of creatures and blocks. `tables.js` only tells
`chars.js` what an action, an undo, a rewind or a leave did. No message to anyone changed. What was settled where the spec was silent:

- **The key** is made and used with `node:crypto`, not Web Crypto, so that a block is signed in the same turn as the action and the chain never races an undo
  (`blockText` and `withSignature` in `lineage.js`; `signBlock` gives the same bytes). `server-key.json` is `{ v: 1, keyId, publicKey, privateKey }` (PKCS8),
  written through a temporary file and a hard link, so it is whole or absent and never replaces another. A temporary file is swept only when ten minutes old,
  since a new one may be another starting process's. A damaged file is left alone and nothing is signed.
  Backups leave it out (review point 4), so restoring one onto an empty disk makes a new key.
- **The official key** is the empty constant `OFFICIAL_PUBLIC_KEY`: no key reads `official` until the owner makes one.
- **The record** is `chars[entityId] = { cid, start, the entries of each action, signed blocks, keys }`; `cid` is made by the server (an offer carries none) and
  `tid` is the table's, both made when first needed, so a table saved before loads and saves unchanged until something happens. It is begun by the first change to
  a character's level, classes, XP or things held. A character already at the table begins with `joined { from: 'none' }` at the level it then had; one made at
  the table begins with `born`; an admitted one with `joined` (`from: 'none'`, since an offer is a bare sheet). `dm` is null in every block. An id the engine
  gives again after an undone creation gets a new record and the old one is kept.
- **Sealing** happens at `joined` by admission, `levelUp`, a published conclusion that changed the character's XP or items, and `left`; a block takes everything
  waiting. `left` is written when the DM removes a recorded character or its player leaves the table for good; its `stayed` is empty until the send-off (P9).
- **Undo** follows the position in the DM's undo history, not the character's facts: the same facts can follow from different things (a ring given and taken
  back). Each step and pin of the history carries an opaque `ref` (`history.js`, additive), here the head of every record; the record is a tree of points, and an
  undo, redo, rewind or undo of a rewind moves each head to where it stood. What stands is the way to the head: a block holding anything else gets a `revoked`
  block, and what still stands is signed again. A step from before the record has no place in it, so going back there takes everything back.
  `test/chars-random.test.js` plays 300 random games, with admissions and reloads of the table, against a model of what stands.
- **The facts are the check** on the position: where they disagree, the way is cut back to where they agree (the point, or the state the record began from).
  Where they agree nowhere on the way, or the point is not in the record, the server does not know what stands: a `revoked` would be a guess, so it signs
  nothing more for that character, gives no file (`unfit`) and logs it. No path through the table server is known to reach this; a damaged save could.
- **Leaving** is never undone, so a player's `left` is carried to wherever the head goes, with the figures the character then has. Where the game goes back
  past the character itself (its admission undone or rewound) there are no figures to give and nothing is said: the blocks are taken back, and a redo brings
  the character and its `left` back.
- **A failure** (no key, a signature that cannot be made) leaves the entries or the owed `revoked` waiting for the next action; `fileFields` gives no file while a
  `revoked` is owed. A record whose block was signed by an earlier key and must be taken back is marked `unfit` for good, as one the game no longer matches is.
- **Bounds.** Ordinary blocks stop at 90 and 360 entries, so that a `revoked` still fits under the file's 100 and 400. Item entries stop first, at 260 (and a
  block of items alone at 30 blocks), so that things bought, sold and used never crowd out levels and XP. A point nothing can go back to and that says nothing is
  dropped. A table keeps 48 records and never drops a signed one; the list of newest blocks keeps 20,000.
- **The fork check** is `createHeads(...).check(file)`, and `judge(file)` returns `verifyChain`'s answer with `continued`; nothing calls them until the offer (P5).
- **Not built:** the DM's trust tick and the operator's `TRUSTED_KEYS` (`judge` takes `trusted`), the offer and `take` messages, the send-off.

## Build notes: P7, the level meter (#2235)

`packages/client/levelmeter.js` (words in `WORDS`, the pure `meterModel`, the drawing) and `levelmeter.css`; on each card in My characters. Settled where Decision 6 was silent:

- **My characters keeps a file's history.** `parseFile` now keeps `blocks` and `keys` that pass `historyProblem` (and then `born.by` as written, which the meter holds against the
  first block). Records of another shape are still left out with a note. A duplicate is a new character and carries none.
- **The device vouches for nobody.** It holds no server's key and trusts none, so a signed file reads "Signed by a server nobody here knows" there. A screen at a table passes
  `own`, `trusted` and `official` to `readMeter`.
- **A file with no signed block** is not an error: it is `self-reported`, and the meter says the player says so.
- **Words added to the table:** one grade sentence for each verdict (`none` is "No history."), "Its entries do not add up." for a signed chain that is inconsistent, and a line for a device that cannot check signatures.
- **Shapes:** arrived is a half-height fill (so it differs from "signed here" without colour), not reached is a flat line along the foot, and the notch is a point under the bar.
  The legend under the bar names each kind that is there with its levels, without a tap. Details (each block) is for the owner; at a table the summary alone is for everyone (P8).

## Build notes: P4's coins and P5, the offer on the server (#2260)

- **Where the offer lives.** On the member who made it (`m.offer = { file, history, allow }`), saved with the table, not in the game state, so no view, patch or
  export holds it. A waiting member who disconnects withdraws it with their seat request. The engine's own `offer` action (#757) is left as it was.
- **"Three stored"** (review point 8) is read as three unanswered offers at a table.
- **The messages** are in `packages/server/README.md`. The DM's answer is a message of the same name, `offerResult`. A lobby frame that only the offers changed
  is sent to the DM alone.
- **The owner's report** is made once, when the offer is taken, against the SRD alone (no table homebrew is lent), and leaves out table rules and the level
  range, the history tick, what the DM may do and what the history check said of the sheet. The DM's report is kept until the settings or packs change.
- **Bounds.** A sheet's lists are bounded before anything works through it (`SHEET_SHAPE` in `characterfile.js`), and past 100 things a table lacks the
  report only refuses (`MISSING_MOST` in `compat.js`). Ten seconds between offers is counted by table and address.
- **Homebrew.** Each carried piece has its reading and its Allow or Deny (deny by default). A missing homebrew thing is taken off or stood in for without the DM
  choosing it. A table's homebrew monsters are never counted as held, so a report does not tell that one exists.
- **Admit** takes `coins` (the purse) and `standIns` (told to the DM by a `manual` note). The server's `admit` sends `ack: true` once `playingCopy` has passed.
- **Not built:** the verdict and the stand-in count in the `joined` entry
  (`chars.js` still writes `from: 'none'`, `adjusted: 0`, and the arriving file's blocks are not carried on); the file's `parked` and the stand-in mark in the
  sheet header; `take`; `takeaway` (P9); fork and raise; the DM's trust list; the client (P8).

## Build notes: P8, joining with a character and the review (#2262)

`packages/client/reviewchar.js` and `reviewchar.css`; `scripts/smoke/joinchar.mjs` walks it in two windows. It draws the server's report and sends `offer` and `offerResult`.

- **The player.** The lobby has "Join with a character from this device" under Join (Join is "build one at the table"): a character from My characters, or a file, chosen
  first and offered as soon as the seat is there. The waiting card shows the report on their own file and offers another. The answer (accepted, changed, declined, with the
  note) is a card over whatever screen they are on. A file is sent as its text; the server alone judges it.
- **The DM.** A row under DM tools' table (and under "Waiting for you") with the summary line and Review. The review: customs first (coins: accept, hold above a limit in GP,
  or without; items: accept or hold back the ticked ones), then what must be decided, homebrew pieces one by one with their reading, the rest, a note, Accept and Decline.
  What was ticked is forgotten when the report changes. The level range is set in the review when there is none. The DM can read a short sheet there (the server's
  summary carries it), and the player's card lists what was held back from their own file (`parked` in `offerResult`).
- **Table settings** were already there (#757: `characters`, the level range). `takeaway` is P9 and the trust list P10.
- **Allow** (#2258, homebrew.md "Build notes: B8, the guest store"): each carried piece has Deny (chosen already) or Allow, linked pieces are tied on the screen, and
  "Allow all of this character's pieces" only sets the screen. The file's own `parked` is not written (T491).

**Since #2264.** The DM's summary carries `meter` (the server's verdict and how each block's levels were earned, or the file's `born` record when nothing is signed), and
the review draws the level meter from it; no player is sent it. A seated player's "Bring a character" sends the whole file as `offer`, like a joining player's; the engine's
`offer` action stays for saved games and is no longer sent by the client. An answer to someone who is away is kept and told when they next sit down. `offerResult` names the
offer the DM saw (`file`), and an answer to an older one is refused. My characters keeps `coins` and carried homebrew: a file with a bundle is checked as the server checks
it (`parseCharacterFile`), can be offered and is not playable solo.

**Stand-ins an import made (#2267).** A character file may hold `standIns: [{ what: 'subclass'|'species'|'lineage', name, id?, class? }]` (16 at most, `name` 60
characters, no control or direction characters; absent from a file with none): what the Fantasy Grounds sheet names that the importer could not use, and the stand-in's
id (none for a species nothing stands in for). It is the file's word. `compat` says a line only where the sheet itself bears it out and the stand-in is the SRD's, to the
DM and to the owner alike (`kind: 'standin'`). For the DM alone, a subclass or species the table holds with that name (`nameKey`, and the same class), and only one, is
offered: `can: ['use','accept']` with `offer: { id, name }`; two by that name are said and neither offered. The review has `use` chosen already, but `playingCopy` takes the
piece only where the answer says `use`, and refuses a `use` that no longer fits; offers are sent the DM again when the packs in use change. It then drops the stand-in's choices, takes the first option of each
choice the real one asks, fits the ticked skills to the room the sheet now has (the first class's list first; a skill that stops being a pick stays in `extraSkills`), says a
dropped size, and names what it took in `used`; a piece the sheet
would not load with leaves the stand-in, with the reason. The owner is told what they were admitted with only once admitted. The DM's summary also carries
`same: [{ name, player }]` when the table has a hero of that name, and is sent again when heroes or their players change.

## Build notes: P9, the send-off (#2283)

`compat.js` (`gainedSince`, `takeTicks`, `leavingCopy`, `standInsMade`), `tables.js` (`take`, `takeResult`), `packages/client/sendoff.js`; `scripts/smoke/joinchar.mjs`
walks it. Settled where Decisions 5 and 6 were silent:

- **What arrived** is kept by the server beside the game (`t.came`): each hero's sheet, gear, coins and XP as it was made, or as first seen with a sheet, with the file
  it came in where it was admitted. What the send-off can untick is what differs from that, never anything in it. A table saved before this counts what a hero held at
  its next action as arrived.
- **The DM's default** is the table rule: after 60 seconds with no answer, or with no DM connected, the player may confirm what the rule gives. No timer runs.
- **Level and XP** have one tick, offered only when something was gained. Unticked, the sheet is the one it arrived with (the kept items and things on it), and the
  history gains a `reset` before `left`. **Plain weapons, armour and gear** gained here have ticks as magic items do.
- **The player confirms what they saw** (`seen`); a change since is shown again first.
- **The file** carries the arriving file's homebrew bundle, `needs.homebrew`, `parked`, edits and stand-ins (those made at admission added); nothing from the table's
  guest store or packs. A homebrew piece of the table's own that the sheet names is listed in `needs.homebrew` (id, pack, hash, never the entry), so another table
  can say what it lacks. A request on the sheet (`copying`) does not leave.
- **The file is the end of it.** In the step that makes the file the hero leaves the game (`remove`, by the server), with what they carry, and the DM's undo and
  rewind history is cleared, so nothing brings a second copy back. Where `remove` is refused (a fight, a question waiting, the hero not on the map in play) nothing is
  signed and the player is asked to confirm again later. The file stays on the member, saved with the table, and is sent again whenever they sit down; `ok: false`
  does not take it back. The seat lets the file go only when the client says it has it, which it does once the file is in My characters or saved as a file:
  `leave` with `kept: true`, or, for a player who stays (given another hero, say), `take` with `close: true`, after which a reload does not show it again. A
  `leave` without `kept`, or a lost connection or restart, keeps the seat and the file (the DM's reseat code reaches it from another device). The DM's `lobby`
  lists such seats (`unkept`) and the DM may remove one, after a second tap that says the file is lost.
- **Written before it is handed out.** The table without the hero, with the file on the member, is written to disk first (`writeNow`); only then is the player
  sent the file, and only then are the histories' heads noted. Where the write fails, the hero stays, nothing is signed away and the player is told. The table is
  numbered past the undo history already on disk, so a crash after the write cannot bring the hero back by Undo.
- **The DM is told.** The sheet of ticks says the hero will leave the table and that earlier steps then cannot be undone; when it happens the DM gets a line in
  the log and a toast (a `manual` event with `partial` and `sentHome`, which no player is sent, so there is a to-do card too): who took whom, and that Undo
  starts again from there.
- **The DM's answer is for what the DM saw.** The DM's row carries `seen`, a hash of everything gained (level, XP, coins, each item and count), and the answer names
  it. When that changes after the answer, the answer is void: the DM is asked again, the wait starts over, and the table's rule stands without a new one.
- **Things counted by name** ("20 Arrows", "Iron Spikes (9)") are compared by kind and count: what is left of what was brought goes home, and only what was added can
  stay. A weapon, suit or Shield that the sheet's gear list and the creature's both name is that listing, and is counted once.
- **What came in a file is that player's.** A hero brought by one player and taken home by another leaves with neither the first file's history, edits, homebrew
  bundle nor what it left aside: the file has a new `cid` and a chain of its own, and a stand-in is still marked, without the old name. A moved table has no seats,
  so there the player is matched by name.
- **The history goes on.** A character admitted from a file keeps its `cid`, its blocks and their keys (`chars.js` `bring`); this server's `joined` follows the
  last block by number and hash and says what the table made of the history (`from`: `unsigned` for a file with no signed block) and how many stand-ins. Carried
  blocks are never changed or taken back: an undo takes back only this server's. A signature by another server's key is carried and vouches for nothing here.
  This server signs only what it saw: the level and XP at joining, what its actions did, the leaving copy.
- **What an arriving file may be.** A chain that does not verify (forged, a block spliced in, another character's) is `broken` and refused, and one over the
  file's limits is no file. A chain cut short (the last blocks left off), one that does not add up and one edited since are carried as they are, for the DM's
  review and the next reader to judge: cutting cannot be seen except by a server that signed what is missing ("continued here by another copy", not yet shown: P10).
  One with no room left (90 blocks, 360 entries, 8 keys or 76,000 characters) is carried unchanged and nothing is added: the file reads as changed since its last block.
- **One `cid`, two seats.** While a player at the table already plays that `cid`, the arrival is a fork (Decision 8): a new `cid`, a chain of its own, `joined.fork`
  naming the old one. When nobody plays the hero holding it (left at the table when its player went), the arrival is that character coming back: it keeps the `cid`, and no
  file is made from the hero left behind (one made for it later has a new id and no history). A player whose old seat still holds the hero counts as playing it.
  On two tables of one server each keeps the `cid` and goes on: an unofficial server only notices (Decision 4).
- **A moved table** (amended 28 December). The export carries `came`, only for heroes who gained something or had a stand-in: the sheet, gear, coins and XP each
  arrived with and the stand-ins. Never the player's file, its history, what was left aside, their name or their seat (Decision 7); such keys in an uploaded file
  are dropped, and each entry is read as untrusted (one for no hero or misshapen is dropped). So after a move a hero goes home with a chain that begins at the new
  table, under a new `cid`, with the level and XP it has there as the player's word, and without the arriving file's homebrew bundle (its pieces are only named in
  `needs.homebrew`), edits or what was left aside. The stand-ins' names go with whoever takes the hero home (T499).
- **After the 29 December play test** (#2299). The DM's row carries `wait`, the seconds left, counted down beside it and under "Waiting for you" (only the number
  is rewritten, hidden from a screen reader), with a one-tap "Let them take it" that sends the rule's ticks. The DM's first word and the row say that once the
  player confirms, earlier steps can no longer be undone. Both previews name the spells the leaving copy holds that the hero did not arrive with (`spells`:
  prepared, known, in the spellbook or given by a class, species or feat; a changed preparation counts); without the level there are none.
- My characters does not put a file over a record it does not carry on (an older file, or the same character played elsewhere since).
- **Not built:** the DM producing the file for a player who has gone (T499).

**Keeping a hero taken home (#2302).** The stored list is changed only by `changeList` (`mycharacters.js`): it reads storage again, applies the one change and saves,
keeping the entries it cannot read. The screen follows the send-off and, by the `storage` event, other windows; an edit is not saved over a character that changed
while it was open. A sound carried piece that nothing of the character names any more has no row in the report, so it cannot be allowed. The DM's "let in with
changes" note names the homebrew left out in its first sentence (`admit`'s `removed`).

## Adventure modules

An adventure module presets `characters`, `level` and `takeaway` and offers its pregens as the DM's stable: see [adventure-module.md](adventure-module.md) (Decision 3, and item 5 of "Where this spec changes or meets existing specs").

## Build notes: P11, carrying a character's own homebrew (#2311)

- **Where.** My characters: a character whose sheet names homebrew, or whose file carries some, has a **Homebrew** button. It shows what the file carries (with
  **Take off**), the room left, and the pieces of a pack file the player chooses, each with **Add**. The pack file is read on the device and not kept.
- **No rules of its own.** `attachPiece` (`mycharacters.js`) asks `parseCharacterFile` for the shape and the size guard and `gateBundle` (`compat.js`) whether
  the piece may be carried. A monster nothing carried summons or takes the form of gets "that belongs in a table pack, ask the DM to add it".
- **Pieces that need each other** are added in one step (the piece and the pieces of that pack it names, judged together), and taking one off takes the pieces
  that name it and what only they brought, and says which.
- **The sheet must already name the piece.** Nothing here writes a piece onto a sheet (DEBT T521).
- **A file that names homebrew and carries none** (a send-off from a table with its own pack) is now kept, to be offered or added to; before, My characters
  could not read it, for this device's rules do not hold the piece.
- **The row's "a fiftieth entry".** The guard is 48 entries (`HOMEBREW_CARRY`), so the 49th is already refused.

## Build notes: P10, a character in two files (#2395)

- **Continued elsewhere.** The DM's offer row and review say "Continued here by another copy" when `judge` finds it (`offer.continued`). The player is not told.
- **The tick** is in the review, beside the offer: `t.trusted` (key ids, at most 32) in the table's save, sent as `offerResult` with `trust: {key, on}`. The offers
  held are judged again. There is no other screen: a tick is taken back in the review of an offer that server signed.
- **The operator's list** is `DATA_DIR/TRUSTED_KEYS` (`<key id> <name>` a line; the server README). The review says when a key is trusted by it.
- **No server name from a file.** The format holds none, so the DM is shown the key id, and the operator's name for it where there is one.
- **Nothing a player holds says who is trusted.** The player's report is made of the verdict with no list, and the `joined` entry of the history writes
  `signed-unknown`, not `signed-trusted`, for such a server (the history goes home with the character).

