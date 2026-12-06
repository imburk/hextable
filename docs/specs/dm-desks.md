# Spec: DM desks

Status: draft, agreed in outline by the design owner on 4 December 2026 (issue #1275). Build steps 1 (the desks store and `owner` in a table's save), 2 (the protocol), 4 (devices and getting back in, server side) and 5 (reseat and migration, server side) are built; step 3 is not (the clients of steps 4 and 5 are in their pull requests).

A DM today holds a table by one secret, the seat token the browser keeps in `sessionStorage` and copies to `localStorage` as a suggestion. Clear the browser or change device and the DM seat is gone, though the table is still on the server. A **desk** is a DM identity kept on the server so that a DM can always come back to their tables, from any device, with no email and no password.

## How it works today

- Hosting makes a six-character code and one DM member record: a random id and a 24-byte token (`tables.js`, `host`). Joining does the same for a player, unapproved until the DM lets them in.
- The token is the only proof of identity. `{t:"resume", code, token}` matches it. The table's save file holds only hashes of the tokens (#1392); a save from before that is hashed when it is read and written again.
- The server has no list of tables per person. Saves are in `DATA_DIR`, idle tables leave memory after 30 minutes, are archived after 90 days, and return on a join or resume. The table persists; the DM does not.
- `host` and `join` are limited per address; `resume` is not.

## The idea

- `DATA_DIR/desks.json` holds `{id, keyHash, devices[], tables[]}` for each desk, written whole to a temporary file and then renamed, as table saves are.
- The DM's browser holds a **desk key**: 32 random bytes in `localStorage` (not per window). It is never shown and never typed. The server keeps only its SHA-256, which is enough because the key is long and random.
- Each table a desk hosts gets `owner: <desk id>` in its save, so ownership survives eviction, archive and backup.
- The old per-table token keeps working. The desk is an extra way in.

### My tables, in any order

- `{t:"desk", key}` answers a list `[{code, name, lastPlayed, online}]`; the start screen shows it as "My tables".
- `{t:"open", code, key}` checks that the desk owns the code, seats the DM as `resume` does, and returns a fresh per-table token for that window. Two groups are two rows, opened in any order, each saved on its own. Per-window seats stay, so two windows can sit at two tables.
- Hosting with a key adds the code to the desk. Hosting with no key makes a desk and hands the browser its key, which the browser stores without showing it.

### A second device, and getting back in

There is nothing for the DM to write down.

- **Signed in.** A browser that holds a desk key stays signed in on its own.
- **Add a device.** On a signed-in device the DM chooses **Add a device** and sees a 6-digit code, valid for a few minutes and good for one use. Typed on the new device, it gives that device a key of its own. The desk lists its devices (a label and when each was added); the DM can remove one, and **Sign out other devices** replaces the desk key so every other device must be added again.
- **Last resort: every device lost.** Someone with access to the machine the server runs on can always get back in.
  - *On the server's own computer.* The game opened on the machine the server runs on lets the person at that screen choose a desk and shows a new pairing code; the tables of each desk are listed by name so the right one can be chosen. Loopback alone is not proof, because a reverse proxy on the same machine (nginx, Caddy) reaches the server from 127.0.0.1. The path is open to a request only when ALL of these hold: the socket's peer address is loopback; the `Host` header is `localhost` or `127.0.0.1` (this stops DNS rebinding); the request carries no `Forwarded`, `X-Forwarded-*` or `X-Real-IP` header; and a WebSocket `Origin`, if there is one, is loopback too. The path is also an opt-in server setting (`DESK_LOCALHOST_RESCUE=1`), off by default, and it stays off whenever `TRUST_PROXY` is set, whatever that setting says.
  - *On a hosted server with no local screen.* A command run on the host does the same: `node scripts/desk-rescue.mjs` (run in the server's own environment, so it sees the same `DATA_DIR`) writes a one-use rescue request, with an expiry of a few minutes, beside the store and prints a 6-digit pairing code, which is then typed on a new device like any other. It names the desk by its tables. It is a command and not an environment setting on purpose: a setting left switched on would be a standing way in, while a command leaves nothing behind once its code is used or has expired. Whoever can run it already owns the data folder and every table in it.
- A pairing code is held as a hash with its expiry, is used once, and shows on the device list when used.
- Anyone may host, as today; there is no host key. An authenticator-app second factor (TOTP, with Node's crypto and no dependency) can be added later for a public hosted service. Passkeys do not suit: they need HTTPS or `localhost`.

### Players

Players stay accountless and seat tokens are unchanged. A **reseat code** fixes a lost seat: the DM chooses "Give a new seat" on a member and gets a one-time 10-character code (a 2-character member part and an 8-character secret, #1296), good for 24 hours. The player enters the table code and the reseat code on any device; the server rotates that member's token, the old device stops working, and the character is the same. The DM stays in control, so a stranger cannot take a seat by guessing.

## Self-hosted, and a central host later

**Self-hosted, one machine, maybe offline.** Everything is files in `DATA_DIR`, so there is no external call, and the nightly backup already copies it. A backup holds key hashes only and cannot sign anyone in.

**Central host (a sketch, not planned).** A central service would hold accounts and a directory of which server runs which table, and hand the browser a short-lived signed assertion instead of a desk key. To keep that open now:

1. One server function, `authenticate(credential) -> deskId | null`. Today it hashes a key and compares in constant time; later it could also check a signature against a configured public key.
2. Desk ids are opaque random strings, never derived from a key or an address.
3. `owner` in the save is that id, so a central service can map accounts to desks and tables to servers without touching table internals.
4. After sitting down the DM uses the same seat and `apply()`, so passing control is just "this table's owner is now this desk".

## Security

- **Table code guessed:** a join request the DM can decline. As today.
- **Player token stolen:** that seat only. A reseat code is good for one seat, once, within 24 hours.
- **Pairing code:** gives a device on that desk if used first within its few minutes; it shows on the device list.
- **Desk key stolen** (a stolen browser profile): all that DM's tables. That is wider than today's one token per table, so the device list, removing a device and **Sign out other devices** are required parts of the feature (step 4), not extras.
- **Rate limits:** per-address budgets in `limits.js` for `desk`, `open`, pairing and reseat, counting failures only so a good DM is never blocked; a per-desk lockout after repeated bad codes; `resume` gets a failure budget and a constant-time compare. Six secret digits are a small space: the pairing code is safe only with its expiry, its single use and a failure budget (per address and per desk).
- **Pairing code shape (#1288, T167).** The code a desk is shown is nine digits, typed and read as `123 456 789`: a *desk part* (the first three, random, never reused by another live code, so two desks do not share one unless a rescue file from another process clashes, in which case the secret tells them apart) and a *secret* (the last six, `crypto.randomInt`, held only as a salted SHA-256). The desk part is not a secret and adds nothing against guessing; it exists so the server knows which desk a guess is for and charges only that desk's lockout, so one address cannot lock pairing for every DM. It must not tell a guesser whether a desk part is real: a desk part no live code carries is hashed once against a dummy, refused with the same sentence as a wrong secret, and charged to the address's `pair` budget only (a wrong secret under a real part is charged to the address and to that desk). Because a real part is one of 1000, a blind guesser can still lock a desk but only by hitting its part, and learns nothing from the reply; the lockout of one desk covers rescue requests too. A code typed without its desk part (six digits) is malformed and refused the same way. Nine digits is still easy to type on a phone (numeric keypad, grouped by three).
- **No secrets in URLs or logs.** Keys and codes travel only in WebSocket frames, as tokens do. Logs carry the desk id and the table code, never a key or a code. Journals, crash bundles and feedback reports exclude them as they exclude tokens.
- **The store:** `desks.json` is as private as the table saves. It holds key hashes and table codes, never a key. A file that cannot be read is moved aside, not overwritten.

## What players are sent

Nothing new. A player's `welcome`, `lobby`, `update` and error frames are byte-identical whether or not the DM owns other tables. `owner`, desks and devices enter no view; only the DM's `welcome` gains the desk id. A `twin()` test proves it: one world where the DM owns a second table, one where not.

## Migration

- Old tables have no `owner` and keep working by token.
- When a DM resumes an old table while holding a desk key, the client sends `{t:"claim", code, token}`; the token proves the DM seat and the server sets `owner` if there is none. Tables are claimed as the DM visits them.
- If tokens are lost, `scripts/own.mjs` (run on the machine, where shell access already means owning the tables) assigns an unowned table to a desk.
- Archived tables carry `owner` in their save, so they appear in "My tables" and restore on open.

## Build plan

1. **Desks store** (built). `packages/server/src/desks.js` and its test; `owner` in the save (`tables.js`, `setOwner`; a value that is not a string is dropped at load); `index.js` loads the store. No protocol messages. The store keeps a desk key's hash, and gives each added device a key and hash of its own, so removing a device ends that device's access alone; **Sign out other devices** is a later replacement of the desk key's hash. `authenticate` compares every stored hash with no early exit.
2. **Protocol.** `desk`, `open`, `claim`, host-adds-to-desk in `tables.js`; budgets in `limits.js`; README protocol; a `twin()` test in `server/test/twin-worlds.test.js`.
3. **My tables screen.** `client/transport.js`, `windowseat.js`, `startflow.js`, `hostcard.js`, `app.js`; checked at phone size.
4. **Devices and getting back in.** Pairing codes, the device list, sign out other devices, the `localhost` path and `scripts/desk-rescue.mjs`: `desks.js`, `tables.js`, `limits.js`, client screens in `hostcard.js`, `app.js`. Tests: a pairing code expires, works once, and is refused after the failure budget is spent (per address and per desk); the localhost path is refused for a proxied request (forwarded header, non-local `Host`, non-local `Origin`, or `TRUST_PROXY` set) and for a server with the setting off.
5. **Reseat and migration.** Reseat code (`tables.js`, DM panel in `app.js`), constant-time resume with a failure budget, `scripts/own.mjs`, a claim-path test.

### Build notes, step 2 (protocol)

- `claim` carries `key` as well as `token`, and works seated or not (it seats nobody); `desk`, `open` and `host` are for a connection that is not seated.
- `open` seats the table's DM member and returns that member's existing seat token in `welcome`. It does not mint a new one: a member holds one token, and rotating it would lock out the DM's other windows. A per-window token (a member record for each window) is left to step 5 with the reseat code, if wanted.
- One sentence refuses `open` for every cause, and one refuses `claim`; a bad key on `desk` or `host` has its own, since there is no table to say anything about. A refusal and a held address cost the same frame whether or not a code exists.
- Budgets (per address, failures only, 10 minutes): `desk` (also `host` with a key) 10, `open` 10, `claim` 10, `resume` 20; `LIMIT_*_FAILURES` in the README. A held address is refused even with a right key, and without `expired`. No per-desk lockout yet (step 4, with pairing).
- `resume` compares the token with every member's by SHA-256 and `timingSafeEqual`, with no early exit.
- `host` writes the desk before the table, so a desk that cannot be saved leaves no table. Without `desks` wired, `host` is as it was.
- The twin is in `twin-worlds.test.js` ("desks:"); it fails if `owner` is put into the lobby message.

### Build notes, step 4 (devices and getting back in, server)

- Messages `pair`, `pairUse`, `devices`, `signOut`, `rescue` (README protocol; `pair`, `devices` and `signOut` work seated or not, so the DM's own table connection can use them). A pairing code is nine digits: a three-digit desk part and six secret digits from `crypto.randomInt`, the secret held in memory as a salted SHA-256 with its expiry (a restart voids it), one live code per desk. `pairUse` picks the live codes carrying the typed desk part (one, or a dummy when none) and compares the secret with `timingSafeEqual` and no early exit.
- The desk's own key is listed as "First device". Only the asker's own pairing result carries a key: `paired`, the desk-key holder's `signedOut`, and the host's `welcome`.
- **Budgets.** `pairUse` and `rescue` failures per address; a bad guess is also charged to the desk its first three digits name (none, if no live code carries them), and at five the desk is locked: its codes stop matching and `pair` and `rescue` make no new one until the window ends. That is the spec's per-desk lockout; since #1288 a guess cannot lock a desk it does not name, so the old reach of one address over every DM's pairing is gone. Raising `LIMIT_PAIR_DESK_FAILURES` trades the other way.
- **Rescue as built, both ways.** (1) `rescueAllowed(req, env)` in `desks.js`, evaluated once in `index.js` at the upgrade and handed to `tables.connect` as `rescue: true`; `tables.js` trusts that flag and nothing in a frame. (2) `scripts/desk-rescue.mjs` writes `desk-rescue-<hex>.json` (mode 600; a salted hash, never the code) beside the store; the running server reads the folder on each typed code, deletes the file before the device is made, and sweeps stale ones. A `TRUST_PROXY` or `CLIENT_IP_HEADER` of any value, even `0`, turns the localhost path off.
- "Sign out other devices" ends keys only. A socket another device already has seated stays seated until it closes, and the table's DM seat token it holds keeps working. That is intended until step 5, whose reseat code rotates the token; the sockets are not closed here because the seat token would let that device back in at once anyway.
- Known gap (closed by step 5, below): "Sign out other devices" ended the keys, not seat tokens already issued by `open`.
- Client (start screen, My tables): "Add a device" shows the code (three groups of three digits, a five-minute countdown from when it arrived) on the screen that asked; "Devices" lists the devices (added, last seen, "this device") with "Sign out other devices" (two taps); "Use a code" appears only where no key is held. The transport keeps every key that comes back (`paired`, `signedOut`); the page never reads one. A key the server no longer knows is forgotten and "Use a code" returns.

### Build notes, step 5 (reseat and migration, server)

- **Reseat.** `reseatCode` (the DM, seated) and `reseat` (a player, not seated); README protocol. The code is 8 characters of the table-code alphabet from `crypto.randomInt` (since #1296, with a 2-character member part in front; see the #1296 note), kept on the member record as `reseat: {part, salt, hash, expires}` (a salted SHA-256, saved with the table so 24 hours survives a restart; a record that is out of date or not that shape is dropped at load). One live code per member; a new one replaces it; success deletes it. Only approved players get one: a DM seat is never reseated by code (the DM has the desk key and `open`).
- **What a reseat does.** The member's token is replaced, each old socket is sent "Your seat was moved to another device." with `expired` and closed through a `close()` the transport hands `connect`, and is dropped from the table's live set at once and ignored if it sends anything before it is really shut. The new socket is seated by the ordinary `sit`, so it passes through `scoped`. The others at the table are sent what a move to a new device sends (a lobby frame); the twin compares that against a plain move by `resume`, and it fails if the notice is told to the table.
- **Refusal and budgets.** One sentence for every cause. Per address, `reseat` failures (10); per table, a lockout after 5 bad codes in the window, during which even the right code is refused in the same sentence (so, as with pairing, an address can hold a table's seat codes for ten minutes by guessing; it stops no one who is already seated). Only a table that exists is charged, so the table map cannot be grown by guessing codes. A held address is answered "Too many requests" without looking at the code. (Since #1296 the lockout is per member, not per table; see below.)
- **Sign-out closes sockets.** The spec's design allows it, so `signOut` now also gives every DM member of every table the desk owns a new seat token and closes that member's other sockets; the asker's own connection stays and is sent a fresh `welcome` with its new token. A DM's other windows must come back through `open` (they hold no valid token). An archived table is not restored for it (#1296, below).
- **`scripts/own.mjs`.** `node scripts/own.mjs <code> <deskId> [--force]` on the host with the server stopped (a running server holds the table in memory and would write its own copy back). The desk is written before the table, so a stop in between leaves a listed table with no owner, which `open` mends.
- **Client.** The DM tools' table box lists each player with "Give a new seat" (then "Make another code"); the code is shown there, to this DM alone, in groups of 2, 4 and 4 with its time left, kept in memory only and cleared when the table changes (`app.js`, `transport.js` `reseatCode`). The join screen has "I have a seat code": the table code above and the seat code, sent as `reseat` (`startflow.js` has the words); a refusal is said under the box. A window whose seat was moved or signed out is sent to the start screen with the server's sentence. Checked at 1280x800 and 390x844 (`scripts/smoke/desks.mjs`).

### Build notes, #1293 (remove one device, the rescue panel)

- **Remove.** `{t:"removeDevice",key,device}` answers `{t:"deviceRemoved"}`; the Devices list gets a **Remove** on each device but this one and the first, with two taps as sign-out has. `device` is the id the list already sent: 12 random bytes made when the device was added (`makeId`), as opaque as a desk id and never a key, a hash or anything made from one. A test checks that no list carries a key and that no id has the shape of a hash. One sentence refuses an unknown id, another desk's id, the asker's own id and `"desk"`; a bad key gets the desk-key sentence; each refusal is charged to the `desk` failure budget, and a held address is refused first.
- **What removal does not do.** It ends that device's key only and closes no seat: a socket the device already holds seated stays seated, and a DM seat token it was given by `open` keeps working (a test pins this). The page says so, and says to use **Sign out other devices** when a device is lost, since sign-out rotates every DM seat token and closes the sockets. No new seat rotation was built.
- **The first device** (the desk key itself) cannot be removed from another device: it has no id of its own in the list (`"desk"`), the server refuses that id, and the page shows no button. Replacing the desk key is what sign-out does, and it is the only way to end it, so there is one way and it also ends the seats.
- **A device removing itself** is refused with the same sentence (the page offers no button for it). Sign-out is the way for a device to leave while the rest stay.
- **Rescue panel.** The page learns whether to show it by asking `{t:"rescue",ask:true}`, which answers `{t:"rescue",open}` and nothing else: `open` is true only on a connection `index.js` marked as local (the same `conn.rescue` flag `rescue` trusts, never a frame's word). The reply goes to the asker alone, costs no budget, and is the same two-field frame on every other connection; it enters no table frame, view, patch or lobby message, so a player is sent nothing new (the message is refused for a seated member as any unseated message is). The page asks only where no key is held. The panel lists each desk by its tables (a desk has no name), and choosing one asks `rescue` for that desk's pairing code and types it in at once (`pairUse`), so this device is given a key of its own. Codes printed by `scripts/desk-rescue.mjs` are typed under **Use a code**, as before: the panel does not take a typed code, because `rescue` takes a desk and never a code.
- Checked at 1280x800 and 390x844 (`scripts/smoke/desks.mjs`, which starts a second server with `DESK_LOCALHOST_RESCUE=1` for the panel).

### Build notes, #1296 (T168 (1) and (2): the seat code's member part, sign-out by generation)

- **Seat code shape.** Ten characters of the table-code alphabet, typed and read as `AB CDEF GHJK`: a *member part* (the first two) and a *secret* (the other eight, `crypto.randomInt`, held only as a salted SHA-256, as before). The part is random, and different from every other live code's part at that table (the ask is refused if 50 draws all clash, which a table of players never reaches: 961 parts). It is not a secret and adds nothing against guessing; it exists so the server knows which member a guess is for and charges only that member's lockout (`reseatMember`, 5 in the window, keyed by table code and member id), so one address can no longer lock the table's other seat codes. It follows the pairing pattern of #1288: a part no live code at the table carries is hashed once against a dummy, refused with the same sentence and charged to the address only; a wrong secret under a real part is charged to the address and to that member. Both cost one hash and give the same single frame, and a locked member answers the right code in the same sentence. Only a table that exists is charged, and a member exists whenever a charge is made, so neither map can be grown by guessing. A real part is one of 961, so a blind guesser can still lock one member's code for ten minutes by hitting its part, and learns nothing from the reply. A code typed without a part (eight characters, or the older codes already given out) is malformed and refused the same way; a saved code with no part is dropped at load, and the DM makes another.
- **Sign-out by generation.** Each desk keeps `gen`, a count of its sign-outs (`desks.generation(id)`, saved with the desk, 0 for one that never signed out). Each table keeps `gen`, the generation its DM tokens were last made under (stamped when the table is hosted, claimed or owned by `setOwner`, and by sign-out). `signOut` rotates the tokens and closes the sockets of the tables that are loaded or on disk, as before, and no longer restores archived tables at all: it stamps what it changed with the new number and then `signOutOthers` counts it. When an archived table later comes back, `adopt` sees a table `gen` below its owner's and gives every DM member a new token and stamps the table, before any message can compare a token with it; the table is saved at once. So an old DM token meets the table only after it has been replaced, which is what restoring it at sign-out gave, and the DM comes back through `open` as before. Nothing slower than a counter is done inside the message.
- **Why it is as safe as before.** A token is only ever compared against a table that is in memory, and every table gets into memory through `adopt`, which does the check; there is no other way in. A table at the current generation is never rotated twice (the stamp), so a DM who came back after the sign-out is not locked out by a later eviction and reload. A sign-out whose key change fails to save counts nothing, as before: the tables it stamped hold a number the desk has not reached, but they were rotated in that same pass and are rotated again by the retry. A table with no `gen` counts as 0, so a table that was never stamped is rotated by the desk's first sign-out. A table put under a desk by `scripts/own.mjs` with no stamp is rotated once if the desk has signed out before; its DM comes back through `open`.
