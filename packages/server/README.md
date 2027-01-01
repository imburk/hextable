# Table server

Serves the game and runs multiplayer tables. One process, no dependencies.

```
npm start        # from the repo root: builds the site, then serves it on http://localhost:8080
```

| Setting | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port to listen on (`0`: any free port, printed at start) |
| `DATA_DIR` | `./data` | Where tables are saved, one JSON file each |
| `JOURNAL` / `JOURNAL_FILE_BYTES` / `JOURNAL_FILES` / `JOURNAL_TOTAL_BYTES` | on / `5242880` / `5` / `524288000` | The action journal (below): `JOURNAL=off` turns it off; a file (its snapshot counted in) is closed at this many bytes; this many files are kept per table; the cap on all journals on the server (500 MB) |
| `DM_AWAY_MS` | `5000` | How long a table's DM must have no connection before the players are told the DM is away (see Connection quality) |
| `DM_SILENT_MS` | `30000` | A DM connection from which nothing at all has arrived for this long no longer counts as here; it is sent a WebSocket ping frame at two thirds of it (see Connection quality) |
| `SAVE_RETRY_MS` | `1000` | A table save that fails (a full disk, a permission problem) is tried again up to five more times, `SAVE_RETRY_MS`, twice that, four times that... apart (1, 2, 4, 8 and 16 s). The failure is logged once when it happens (`Could not save table ...`) and once more if the tries run out; the table stays unsaved-but-in-memory and is saved by its next change or at shutdown. The timers never keep a stopping server alive |
| `IDLE_EVICT_MINUTES` | `30` | A table with nobody connected for this long is saved and dropped from memory; the next join or resume loads it from its save. `0`: never |
| `ARCHIVE_DAYS` | `90` | A table untouched for this long moves, with its journals and files, to `DATA_DIR/archive/<code>/`; joining its code brings it back. `0`: never |
| `BACKUP_DIR` | none | Where the nightly backup goes. Unset: no backups (see "Backups") |
| `BACKUP_KEEP` / `BACKUP_HOUR` / `BACKUP_ARCHIVE` / `BACKUP_ARCHIVE_MAX_MB` | `7` / `3` / `auto` / `500` | Backups kept; the hour (UTC) after which tonight's is made; whether `archive/` is copied (`yes`, `no`, or `auto`: only if it is under the size given) |
| `TIMELINE_CAP` | `5000` | Timeline entries a table keeps besides chronicle entries (see below) |
| `TRUST_PROXY` | `0` | Proxies in front of the server that append to `x-forwarded-for`. `0`: use the socket's address and ignore the header (see Address below) |
| `CLIENT_IP_HEADER` | none | A header the platform sets itself and overwrites, such as `x-real-ip`; read instead of `x-forwarded-for` when `TRUST_PROXY` is above 0 |
| `LIMIT_CONNECTIONS` | `20` | Open WebSocket connections per address (an IPv6 address counts as its /64) |
| `LIMIT_HOSTS` / `LIMIT_HOST_WINDOW_MS` | `5` / `3600000` | `host` messages per address per window |
| `LIMIT_JOINS` / `LIMIT_JOIN_WINDOW_MS` | `20` / `600000` | `join` messages per address per window |
| `LIMIT_DESK_FAILURES` / `LIMIT_OPEN_FAILURES` / `LIMIT_CLAIM_FAILURES` / `LIMIT_RESUME_FAILURES` | `10` / `10` / `10` / `20` | Refused `desk` (and `host` with a key), `open`, `claim` and `resume` messages per address per `LIMIT_FAILURE_WINDOW_MS` (`600000`). Only refusals count, so a DM who gets it right is never held back; the budgets are per address, so many players behind one NAT or proxy share one `resume` budget (raise `LIMIT_RESUME_FAILURES` for a big venue or a school network); an address over its budget is answered "Too many requests" until the window passes, even with a right key |
| `LIMIT_RESEAT_FAILURES` / `LIMIT_RESEAT_MEMBER_FAILURES` | `10` / `5` | Refused `reseat` messages per address, and per member (keyed by table code and member id, counted only for a table that exists, and only when the code's two-character member part names a member with a live code). A member at its budget refuses that member's seat code until the window passes. Only refusals count. `LIMIT_RESEAT_TABLE_FAILURES` (the older per-table name) is still read when the new one is not set |
| `LIMIT_PAIR_FAILURES` / `LIMIT_RESCUE_FAILURES` / `LIMIT_PAIR_DESK_FAILURES` | `10` / `10` / `5` | Refused `pairUse` messages and refused `rescue` messages per address, and the bad pairing codes that name a desk (their first three digits) it is charged per `LIMIT_FAILURE_WINDOW_MS`. A desk at its budget has every live code voided and is given no new one until the window passes. Only refusals count |
| `DESK_LOCALHOST_RESCUE` | unset | `1` opts in to the localhost last resort for DM desks (protocol section). Off whenever `TRUST_PROXY` or `CLIENT_IP_HEADER` is set, whatever its value. **Keep it off behind any proxy, a same-host one included:** a proxy on the same machine reaches the server from loopback and can send `Host: 127.0.0.1` with no forwarded header, and a client that is not a browser sends no `Origin`, so every condition can hold for a stranger. On a hosted server use `node scripts/desk-rescue.mjs` instead |
| `LIMIT_BURST` / `LIMIT_RATE` | `20` / `5` | Messages a connection may send at once, and per second sustained |
| `LIMIT_UPLOADS` / `LIMIT_UPLOAD_WINDOW_MS` | `30` / `600000` | File uploads and deletions per address per window |
| `LIMIT_ASSET_BYTES` | `5242880` | Largest file a DM may upload (5 MB) |
| `LIMIT_TABLE_ASSET_BYTES` / `LIMIT_TABLE_ASSETS` | `52428800` / `200` | All the files of one table: bytes (50 MB) and count |
| `LIMIT_ASSETS_TOTAL_BYTES` | `2147483648` | All the files of every table on the server (2 GiB) |
| `LIMIT_UPLOADS_AT_ONCE` / `LIMIT_ADDRESS_UPLOADS_AT_ONCE` / `LIMIT_TABLE_UPLOADS_AT_ONCE` | `8` / `2` / `2` | Upload bodies read at the same time: on the whole server, from one address, to one table |
| `LIMIT_UPLOAD_BODY_MS` / `LIMIT_UPLOAD_GRACE_MS` / `LIMIT_UPLOAD_MIN_RATE` | `180000` / `10000` / `32768` | An upload body must arrive within the deadline and, after the grace period, average at least this many bytes a second |
| `LIMIT_ASSET_READ_BURST` / `LIMIT_ASSET_READ_RATE` | `120` / `10` | `GET` and `HEAD` requests under `/assets` per address: at once, and per second sustained |
| `LIMIT_MODEL_BYTES` / `LIMIT_TABLE_MODEL_BYTES` / `LIMIT_TABLE_MODELS` | `4194304` / `134217728` / `450` | A DM's model files: the largest one (4 MB), all of one table's (128 MB) and how many a table may have |
| `LIMIT_MODELS_TOTAL_BYTES` | `1073741824` | All the model files of every table on the server (1 GiB), apart from the pictures' 2 GiB |
| `LIMIT_MODEL_UPLOADS` / `LIMIT_MODEL_UPLOAD_WINDOW_MS` | `300` / `3600000` | Model files, lists and deletions per address per window (a model upload also takes one of the slots of `LIMIT_UPLOADS_AT_ONCE` and the deadline and pace of `LIMIT_UPLOAD_BODY_MS` and `LIMIT_UPLOAD_MIN_RATE`; reads count against `LIMIT_ASSET_READ_*`) |
| `LIMIT_MODULE_BYTES` | `104857600` | Largest adventure module zip a DM may send (100 MB; `POST /adventure/<code>`) |
| `LIMIT_MODULES_AT_ONCE` / `LIMIT_TABLE_MODULES_AT_ONCE` | `2` / `1` | Module uploads read and unpacked at the same time: on the whole server, and to one table (each is held whole in memory) |
| `LIMIT_MODULE_BODY_MS` | `900000` | A module's body must arrive within this (15 minutes) and, after `LIMIT_UPLOAD_GRACE_MS`, average `LIMIT_UPLOAD_MIN_RATE` |
| `LIMIT_TABLE_MODULE_BYTES` / `LIMIT_TABLE_MODULE_FILES` | `419430400` / `1200` | The pictures of every adventure module of one table (400 MB, 1,200 files), counted apart from its files for play and inside `LIMIT_ASSETS_TOTAL_BYTES` |
| `LIMIT_IMPORT_BYTES` / `LIMIT_IMPORT_STATE_BYTES` | `67108864` / `6291456` | Largest saved-table file `POST /table-import` takes (64 MB) and the game inside it as JSON (6 MB: 500 creatures, two maps of 20,000 tiles and a full timeline come to about 4 MB) |
| `LIMIT_IMPORTS_AT_ONCE` / `LIMIT_ADDRESS_IMPORTS_AT_ONCE` | `2` / `1` | Saved-table files read and opened at the same time: on the whole server, and from one address (each is held whole in memory) |
| `LIMIT_IMPORT_BODY_MS` | `600000` | A saved table's body must arrive within this (10 minutes) and, after `LIMIT_UPLOAD_GRACE_MS`, average `LIMIT_UPLOAD_MIN_RATE` |

## How a table works

1. The DM clicks **Host a table** and gets a six-character code.
2. Players enter the code. Each waits until the DM lets them in.
3. A player picks one unclaimed character. The DM controls everything else,
   and can hand any character to any player from the DM panel.
4. A player who leaves the table frees their character for someone else. Their other open connections (another tab, another device) are told "You left the table." (`expired`) and closed; a message a connection sends after its member has left is refused (#1379). The release goes through `apply()` as the DM's `release`. If the hero's own action waits for an answer, `release` refuses (the answer would run the action again as the seat that left), so the hero stays that seat's: the server sends `release` with `gone: true`, and the engine then gives the DM a note instead (a `manual` event with `partial`, which players are never sent: it is a to-do card and a timeline entry, so a DM who reconnects later sees it), and the server releases the hero, as the DM, when nothing waits on it any more: after the action that answers the question, and after an undo, redo or rewind. Nothing is stored for this: a hero is owed a release when its owner is no seat at the table, so a table read in again from its save releases any such hero on which no question waits (#1592).
5. Every action goes to the server, which runs it through the rules engine and
   sends the result to everyone at the table.
6. Tables are saved a second after each change and reloaded on restart.
   Players who reload or lose their connection rejoin automatically.

**What a save holds of a seat (#1392).** `DATA_DIR/<code>.json` holds each member as `{ id, name, role, approved, tokenHashes }`: the
SHA-256 of each seat token that seats the member, never a token, so a copy of the data folder (a backup) seats nobody. `resume`, `claim`
and the file routes hash the token they are shown and compare hashes in constant time. While it runs the server remembers the token it
last made for a member or was last shown, to put in a `welcome`; it is in memory only. A save written before this change holds
`token` itself: when the table is next read its tokens are hashed, the members resume with the tokens they have, and the save is
written again without them within a second. A table that is never read again (and any backup made before) keeps the old form. To hash every old save at once, stop the server and run `node scripts/hash-seat-tokens.mjs [DATA_DIR]` (the folder as the argument, else `DATA_DIR`, else `./data`): it lists the saves, archived ones included, that still hold a token and changes nothing; the same with `--write` rewrites them (temporary file and rename, the file's time kept; the seats resume with the tokens they have). It leaves backups alone: they age out with `BACKUP_KEEP`.
`open` seats a DM without being shown a token. If the server holds none then (the table was read from its save and no DM has resumed
since), that device is given a token of its own and the ones other devices hold keep working: a DM seat has at most 8, and the one
unused longest goes first. A sign-out replaces them all, as before.

When the game is opened from a host with no table server (such as GitHub
Pages), `/api/ping` fails and the game runs solo in the browser instead.

## Files

- `src/tables.js` — who is at which table and what each person is told. No
  network code, so the tests drive it directly. The players' view is built once per change of
  the table and shared by every player (each copy adds only their own handouts and their own
  creatures' standing instructions for reactions, `reactions`, and a reaction question, `prompt`): the party sees as
  one (`docs/specs/sight.md`). Under the `sight` table rules `los` and `light` a player's view also
  carries `sight: { rule, now, light? }`, the tiles the party sees now and the light on them.
- `src/journal.js` — the per-table action journal (see "The action journal" below). Async, guarded, no dependencies; `scripts/replay.mjs` replays it.
- `src/store.js` — the table saves as files: the index read at start (names and timestamps only), reading one save, and moving a table to `archive/` and back. No deletes.
- `src/desks.js` — DM desks (`docs/specs/dm-desks.md`): `DATA_DIR/desks.json` holds each desk's id, the SHA-256 of its key (never the key), its devices and its table codes, written whole and renamed; a table's save carries `owner: <desk id>`. `tables.js` answers `desk`, `open`, `claim`, the device messages and `rescue` (protocol section) and `host` uses it. Pairing codes asked for by a signed-in desk are held in memory as salted hashes; `scripts/desk-rescue.mjs` writes a one-use `desk-rescue-<id>.json` beside the store (a salted hash, the desk id and an expiry; never the code), which the server reads when a code is typed and deletes when it is spent.
- `src/backup.js` — the dated folder copy of `DATA_DIR` and its rotation; `scripts/backup.mjs` runs it by hand.
- `src/identity.js` and `src/chars.js` — the server's signing key and the histories of characters (see "Character histories" below).
- `src/limits.js` — the per-address and per-connection limits, with an injectable clock.
- `src/ws.js` — a minimal WebSocket implementation on Node's `http` and `crypto`.
- `src/assets.js` — the store of table files on disk: type sniffing, ids, limits. No network code.
- `src/assets-http.js` — the `/assets` routes: who may upload, fetch and delete.
- `src/modelfiles.js` and `src/modelpack-http.js` — a DM's own 3D model files beside a table (`DATA_DIR/<code>.models/`) and the `/modelpack` routes (see "Model packs" below).
- `src/index.js` — HTTP, static files (html, js, css, json and svg gzipped with Node's `zlib` when the client accepts it, compressed once per file and kept until the file changes; uploads are never compressed; every file carries a strong ETag, a hash of its bytes taken when the file is read (the server stats each file per request, so a changed file has a new tag at once, no restart), and `Cache-Control: no-cache`, and an `If-None-Match` that matches is answered `304` with no body; the gzipped form has its own tag ending `-gzip`; `/build.json` and `/api/*` stay `no-store`; #646), `/api/ping`, `/api/health`, `/api/server`, `/assets`, `/ws`, and saving to disk.

## Character histories (#2234)

What a table records of its characters (`docs/specs/portable-characters.md`, Decisions 3 and 4). The record itself is sent to nobody.

- **Servers trusted by the operator.** `DATA_DIR/TRUSTED_KEYS` lists other servers' key ids, trusted at every table: one `<key id> <name>` a line (the id is the
  16 hex digits a server prints at start-up; the name is optional, 40 letters at most, and yours: a character file names no server), `#` starts a comment line.
  Key ids and names only, at most 200 keys and 64 KB. It is read at start-up, so restart after a change. A file with any other line, or that cannot be read, is
  ignored whole and one line is logged. Trust makes a history read *signed by a server you trust*, never *official*.

- **The server's key.** At first start the server makes an Ed25519 key pair and writes it to `DATA_DIR/server-key.json`, readable by its owner only (a file
  others could read is closed to them at start, or not used). The start-up line prints the key id (`server key 0123456789abcdef`): if it changes, older histories
  read as signed by an unknown server. `GET /api/server` answers `{ keyId, publicKey, v: 1 }`, both `null` when there is no key.
  If the key cannot be written or read, or the file is damaged (it is never written over), the server says so once, signs nothing and runs as usual.
- **Keeping it.** Nightly backups and `scripts/backup.mjs` leave the key out, so no copy of it leaves `DATA_DIR`. To keep the server's identity through the loss of
  the disk, copy `server-key.json` yourself to somewhere only you can read, and put it back before the first start on the new disk. A leaked key lets
  anyone sign histories as this server: delete the file, and the next start makes a new one. A table's character whose history was signed with the old key
  cannot have those blocks taken back by the new one; no file is made from such a record once it needs to.
- **A character who arrives in a file** keeps its id, its blocks and their keys, and this server signs the blocks that follow; blocks it came with are never
  changed or taken back. While a player already plays that id at the table, the arrival gets a new id and a chain of its own.
- **The record.** `chars` in a table's save, beside the game (never in the game state, so in no view, export, undo file or journal): for each character the
  entries of what happened (levels, XP, items by pack id, joining and leaving; never a typed word, a member's name or the join code) and signed blocks of them.
  Blocks are sealed when a character is admitted, gains a level, gets XP or items from a published conclusion, or is removed or leaves with its player.
  An undo, redo or rewind that takes back something sealed appends a `revoked` block; a block is never changed or removed. A file holds at most 100 blocks and
  400 entries: items stop being written first, so that levels still fit, and a record close to the limit takes no more. A table keeps at most 48 records.
  Undo and rewind are followed by position: the undo file holds where each record stood at each step (`ref`), and no entry, key or signature.
- **`DATA_DIR/char-heads.json`** holds the newest block signed for each character id (at most 20,000), to tell an older copy of a file from the latest.
- There is no way to delete one character's record: it stays with the table's file.

## The action journal (#659)

Beside each table's save the server keeps a journal of the actions the table accepted, so that a game can be replayed through
`apply()` and a feedback report reproduced (`docs/specs/feedback.md`). It is in `src/journal.js`; the rules package knows nothing of it.

**Files**, in `DATA_DIR` (the Docker image's `/data`, so a volume that keeps the tables keeps these; nothing else in the image changes):
`ABC123.journal.000007.snapshot.json` (the state the file begins from: `{journal, table, at, stateVersion, hash, state, packs, members}`) and
`ABC123.journal.000007.jsonl`, one JSON object a line. A file starts with `{"k":"open", file, at, sv, d, h, cap, why?, snapshot}` (`cap` is the table's timeline cap, handed to the journal by `createTables`, the one place that owns it, and written in every header whichever path opens the file; replay applies after each action that can be undone, as the server does; `why` says what made this a new file: `undo`, `redo`, `rewind`, `packs`, `world`, `approve`, or `lost`); then one `{"k":"act", n, at, role, uid, action, d0, d1, sv, h}`
for each accepted action: the action as the server applied it, the sender's role, the sender's opaque member id (random, made when they sat
down: not a name, an address or the join token), the dice counter before and after (`d0`, `d1`), the state version (`sv`), the line's
number (`n`) and a hash of the state after it (`h`: everything but the timeline in full, and of the timeline its length, its first entry and its last 20 entries, so a long timeline does not cost the whole of it on every action; what it does not see is a change in the middle of a long timeline that leaves those alone, and the engine only appends to it). The line is written after the timeline is cut to its cap, so `h` is the state the table then held. Refused actions are not journalled, nor is a ping that changed nothing. Undo,
redo and rewind are not actions the engine can run again: each writes a `{"k":"undo"|"redo"|"rewind", ...}` line and closes the file.
A pack or world loaded, or a player being let in (not a request waiting), writes a `{"k":"break"}` line and closes it too. The next action opens a new file whose
snapshot is the state as it then is, so every file replays from its own start.

**What is kept.** (Privacy, plainly: the snapshot is a copy of the table's save. It holds the dice key, the DM's notes and hidden information, any homebrew packs and the players' names, so the files are as private as the table saves, and a journal or snapshot is never to be attached to a public issue or sent to anyone but the owner. `scripts/replay.mjs` says so each time it runs.) The action and nothing added to it: no chat or text a player typed beyond what the action itself carries (a spoken line is
an action, so its text is in it, as it is in the table's save). An action's `userName` (a claim, a spoken line, a ping) is replaced by
`{"$member": id}`; the names are in the snapshot's `members`, which is a file of the same kind as the table's save. **The snapshot holds the whole
state, the dice key and the DM's secrets included: keep the files as private as the table saves; never attach one to a public issue.**
A feedback report is matched to a journal by the build, the time and the table's owner asking: the report carries no table code.

**Rotation and retention.** A file is closed when it, its snapshot counted in, passes 5 MB (`JOURNAL_FILE_BYTES`; sizes are bytes; a state bigger than 2.5 MB gets room for as many lines as it is big, or every line would be a new file) and a new one starts at the next action; a new file also
starts at the first action after the server starts (a table nobody touches writes nothing). The last 5 files of a table are kept
(`JOURNAL_FILES`), each with its snapshot; older ones are deleted when a new file opens. All journals together are held to `JOURNAL_TOTAL_BYTES` (500 MB): when a new file opens and the total is over, the oldest closed files of any table go first (a file being written never does). There is no time limit; a table's journal stays until its files rotate out. At start the server removes the journals of tables whose save file no longer exists (a save that is there but cannot be read keeps its journal: that is the best evidence), a leftover `.snapshot.json.tmp` counts with its pair and goes with it, as it does their uploaded files.

**A write never fails or slows an action.** Lines go to an in-memory queue that one worker writes in order with asynchronous file calls; the
action does not wait for the disk (a synchronous append on a network volume could stall every table on the process). The two costs on the
action's path are the hash of the state and, once a file, the snapshot's `JSON.stringify`, which the table's own save does as often. Measured here on a synthetic 1.56 MB state (a 5000-entry timeline of 1.08 MB, 12 parked places, and the 0.48 MB of everything else): hashing the whole state took 7.8 ms, this hash 2.9 ms, nearly all of it the 0.48 MB that is not the timeline; the starter valley (37 KB) takes 0.25 ms. A real table's number depends on how much else it holds; the write itself is off the action's path. Every error is caught: it is logged as one JSON line to stderr, `{"event":"journal-error","at","table","op","error"}`
(at most one a minute a table), and the file is given up; nothing is tried again for 30 seconds, then a new file with a new snapshot is opened (its header says `why: "lost"`, which replay tells from an undo; the marker is kept in memory only, so a restart before the next file forgets it),
so a full or missing disk costs one log line a minute and nothing else. A queue over 32 MB gives the file up the same way. On SIGTERM the write in flight is done again and the lines
still queued are written synchronously before the process exits (a line that had landed is then written twice with the same `n`, which replay skips); a crash can lose the last lines or leave the last one cut short, which replay reports as a note and not a failure. A snapshot is written to a temporary name and renamed.

**Replay.** `node scripts/replay.mjs <snapshot.json> <journal.jsonl> [<journal.jsonl> ...]` applies the lines through `apply()` (under the
snapshot's homebrew packs) and checks the dice counter and the state hash after each. It prints `ok: N actions replayed` and exits 0, or
names the first file and line that differs (a different state, different dice, or an action the engine now refuses) and exits 1. `--strict` also exits 1 when a file restarts from its own snapshot because lines were lost (`why: "lost"`). Given
several files in order, it starts again from a file's own snapshot (found beside it) where that file follows an undo, a pack or a join.

## Engine crashes and `/api/health`

When the engine throws on an action (a malformed message, or a bug) the player still gets "The table couldn't make sense of that
action." and the game is put back as it was. The server now also writes one JSON line to stderr (the container log) for each:
`{"event":"engine-crash","at","table","action","role","stack"}`. `table` is the table code, never the join token; `action` is the
action type (a name that is not plain letters and digits is logged as `?`); `role` is `dm` or `player`. The action's payload, chat
text, names and anything else a player typed are never logged. The same applies to a throw while applying a pack list
(`action: "setPacks"`) or a world pack (`"worldIndex"`).

Per process, the server counts crashes and refusals in total and by action type (at most 200 types, then `other`).

**Crash bundles, crash issues and browser errors (#689, `src/crashes.js`).** Each engine crash also writes a repro bundle,
`DATA_DIR/crashes/<time>-<table code>.json`, and the `engine-crash` line names it (`bundle`). A bundle holds the action as the server applied it
(player-typed text over 200 characters cut, the paths of the cuts listed in `cut`, a name an action carries as a member id), the sender's role and member id,
the state version and the state's hash, the journal's position (`journal: { file, snapshot, line }`: the file the table's journal was writing, its
snapshot, and the number of its last line queued (it may not have reached the disk when the server stopped; replay says so); the state between actions is the state after that line, and a crashed action is never journalled), the build,
and the stack. The last 100 are kept; a crash that repeats (same action type, function and file of the top stack frame; the line is not part of it, so a deploy does not make a new kind) is written at most 5 times an hour, 200 in all.
The folder is in the data directory, which the server never serves (it serves `dist/` only) and no route reads: a bundle holds a table's code and
actions, so treat it like the table's save. To reproduce, copy the bundle and the journal files it names into one folder and run
`node scripts/replay.mjs --crash <bundle> [--data <folder>]`: it replays the journal to the bundle's line, runs the action, and says whether it
still throws (exit 1) or no longer does (exit 0); 3 means the point cannot be reached (the journal keeps five files a table, so an old bundle's may be gone).

With `FEEDBACK_GITHUB_REPO` and `FEEDBACK_GITHUB_TOKEN` set (the feedback settings), the first time a kind of crash is seen one issue labelled `crash` is
filed: the action type, the build, the error class, the stack frames and the bundle's time. Nothing a player typed, no table code, no name, no member id:
the error's message is left out unless it is one of a few fixed shapes with the value removed, the action type is shown only if the engine knows it, and
the table code in the bundle's file name is left out. Stack frames are read only after the error's message and only from the game's own code and Node's, so a message a player shaped to look like frames changes nothing. Repeats add a count comment on that issue at most once an hour; at most 10 issues are filed a
UTC day (the rest are kept as bundles). Which kinds have an issue is kept in `DATA_DIR/crash-issues.json`, so a restart does not file them again.
With no token nothing is filed and the log says so once.

The browser reports its own errors (`window` `error` and `unhandledrejection`): `{ v, kind, message, stack, build, mode, screen, actions }`, with names already
replaced as in feedback, the stack's addresses cut to file names, and the types (only) of the last five actions. Over the socket as `{"t":"clientError","report"}`
(any connection, before or after joining; nothing is ever sent back, and the table is not touched), or, in a solo game with no socket, `POST /client-error`
(JSON, at most 8 KB, CORS open like `/feedback`; answers 204, or 400/413/415/429). At most 5 a minute for a connection and 50 a day for a table; a report that
fails the allow-list or the throttle is dropped. Each accepted one is logged as `{"event":"client-error",...}` and counted by kind (`error`, `rejection`).

`GET /api/health` answers, with `cache-control: no-store`:

```json
{"ok":true,"uptime":3600,"tables":{"loaded":2,"saved":12,"archived":40,"active":3},"connections":5,"crashes":0,"crashesByType":{},"clientErrors":0,"clientErrorsByType":{},"build":"c1d5069",
 "proxy":{"trustProxy":true,"hops":1,"clientIpHeader":null,"address":"203.0.113.9","socketAddress":"100.64.0.2","sawForwardedFor":true,"note":"TRUST_PROXY is on and the address below was read from the proxy's header. If it is your own public address, it is set right."}}
```

`uptime` is seconds since the process started; `tables` are the tables held in memory (`loaded`), all saved ones (`saved`, loaded or not),
those in `archive/` and those active in the last 30 days;
`proxy` is about the one request that asked (#662): `address` is the visitor address the server uses for this caller's limits, `socketAddress`
the address of whatever connected to it (the proxy, behind one), `trustProxy` whether `TRUST_PROXY` is above 0, `sawForwardedFor` whether the request
carried an `x-forwarded-for` header (its value is not shown), and `note` says in one sentence what it means. Nothing about any other caller;
`connections` are open WebSockets; `crashesByType` is the ten most frequent action types; `clientErrors` are the browser reports accepted (by kind in `clientErrorsByType`); `build` is the commit of `/build.json`
(or `null`). There is nothing per table or per person in it. It is limited to 30 reads a minute per address
(`LIMIT_HEALTH_MINUTE`); over that it answers 429.

## Idle tables, lazy loading and the archive (#662)

- **Lazy load.** At start the server does not read the saves. It lists them (code and the file's time) and keeps only that. A table is read the
  first time its code is used: a join, a resume, or a request for one of its files. Joining a code the server does not hold, or whose save
  cannot be read, answers "No table has that code" and leaves the file alone. `MAX_TABLES` counts the index as well as the tables in memory.
- **Eviction.** Once a minute a sweep looks at the tables in memory. One with no connection at all (a player waiting to be let in counts as
  connected) and nothing done for `IDLE_EVICT_MINUTES` is saved, its undo history is written, its journal file is ended with a `break` line
  (`why: "evict"`), and it is dropped. If the save cannot be written the table stays in memory and is tried again next minute; with no way to
  write it nothing is evicted. The game is single-threaded and none of this waits, so no message is handled between the save and the drop:
  a join that arrives after reads the file just written, and a loaded table is counted as used, so it is not evicted again before anyone has sat down.
  The journal then opens a new file from a snapshot of the reloaded state.
- **Archive.** A table that is not in memory and whose save is `ARCHIVE_DAYS` old is moved by renaming: its save, undo history, journal files
  and the folder of its files go to `DATA_DIR/archive/<code>/`, the save last. Joining or resuming that code moves it all back. A code in the
  archive is never given to a new table. At most five are moved per sweep. If a move fails it is put back; if the server stopped in the middle,
  the next start finishes putting it back. Nothing is deleted, and where a name is already taken at the other end the file is left where it is.
  The age is the save's file time, which the server rewrites whenever a table is evicted or changes, so a copied or restored data folder starts the count again.

## Backups (#662)

Set `BACKUP_DIR` and the server makes a dated copy of `DATA_DIR` once a night, in a folder named `hextable-backup-YYYYMMDD-HHMMSS` (UTC),
and keeps the newest `BACKUP_KEEP` (7). Once an hour-of-day (`BACKUP_HOUR`, default 3 UTC) has passed and there is no backup for today yet, the next
check (every ten minutes) makes one, so a server that was down at night makes it up when it is back. It copies file by file without
waiting for anything and never blocks a table. Each file in a copy is whole (saves are written whole); the copy is not one instant, which the server
tolerates. It is a folder copy, not a tar.gz: a tar needs a program or a dependency the image does not have. Temporary files are left out. `archive/` is
copied unless `BACKUP_ARCHIVE=no`, or `auto` (the default) and it is over `BACKUP_ARCHIVE_MAX_MB`. A backup is written under a name ending
`.partial` and renamed when whole; the only things ever removed are older backups past the kept number, and only folders named like ours. `BACKUP_DIR`
must not be `DATA_DIR` or a folder that holds it; if it is inside `DATA_DIR` it is left out of the copy.

A backup is refused (and says why in the log) when the source is missing or empty, when `BACKUP_DIR` (compared by real path, so a symlink does not hide it) is
`DATA_DIR` or holds it, or when the disk has less than the copy's size plus a fifth free. Rotation never removes an old backup if that would leave fewer
than `BACKUP_KEEP` non-empty ones. After a failed night the server waits one hour, then two, four, up to six, before trying again, and does not retry every ten minutes. Stray
`.partial` folders over an hour old are cleaned up. While a backup runs, no table is moved to the archive (a restore still can be: the copy skips what vanishes).
A `BACKUP_DIR` on the same disk as `DATA_DIR` is allowed and the log says at start that it does not protect against losing the disk.

By hand: `node scripts/backup.mjs --to /backups` (defaults `DATA_DIR`, `BACKUP_DIR`, `BACKUP_KEEP`, `BACKUP_ARCHIVE`; flags `--data`, `--to`, `--keep`, `--archive yes|no|auto`).
It is in the image. A scheduler outside the server (a Railway cron service) can run the same command instead of the built-in nightly one.

## Protocol

JSON messages over the WebSocket at `/ws`.

**Message ids** (#2278, `docs/specs/popout-windows.md` row 0). An `act` frame may carry `id` beside the action,
`{t:"act", id, action}`: a string of 1 to 64 characters or a whole number from 0. The connection that sent it, and no other,
is then answered `{t:"ack", re: id}` after the update the action made, or the refusal as `{t:"error", error, re: id, code}`:
`refused` (the table or the rules said no), `invalid` (not an action), `too-large`, `not-seated` or `failed` (the server
could not make sense of it). A frame with any other `id` is answered `{t:"error", error, code:"bad-id"}` and nothing is
done. With no `id` there is no `ack`, and a refusal is `{t:"error", error}` as before. The id never reaches the rules, the
save, the journal or another member. The message limit (below) is not answered with a `re`.

Notes to one player and handouts are ordinary actions (`note`, `handout`, `showHandout`,
`hideHandout`, `removeHandout`). Before a DM's `note` reaches the engine the server checks that its
`to` is a player let in at this table.

**Characters people bring** (`docs/specs/portable-characters.md`, P5). A player, seated or still waiting, sends
`{t:"offer",character}` (the character file, or its text; at most 192 KB). While the table setting `characters` is not `new`
(and only then) a player's frame limit is that plus 4 KB. Refused: from the DM, at a `new` table, from a player who has a
character, within ten seconds of the last offer from that address (or member), a file that does not parse, a sheet with lists longer
than a character has (`SHEET_SHAPE`), or a fourth unanswered offer at the table. A player's larger frame is taken for
`offer` only; any other large one closes the socket.
The server parses the file, verifies its history and keeps it on the member. The offerer is answered
`{t:"offerResult",status:"waiting",report}` (again on `resume`): only things from their own file, weighed against the SRD
alone, so nothing in it tells what the table's homebrew holds. The DM's `lobby` carries
`offers: [{userId,player,file,name,level,classes,verdict,differences,customs,report,sheet,meter?,same?}]` while there are any (`file` is the offered file's hash, `classes` are class ids, `sheet` the file's sheet,
`meter` what the DM's level meter is drawn from: `{born}` for a file with no signed record, else `{result,blocks}`, the server's own verdict and how each block's levels were earned; `same` is `[{name,player}]`, the table's heroes of that name and who plays each, `null` for nobody; a report row of
`kind` `standin` with `offer: {id,name}` takes the choice `use` or `accept`; the table's piece is used only when `use` is sent. The offers are sent again when the
packs in use change, and after an answer whose choices no longer fit). The DM answers with
`{t:"offerResult",userId,file,ok,choices?,coins?,hold?,ack?,allow?,note?}` (with `ok:true`, `allow` is exactly what is let in: without it, nothing). `file` is the hash of the offer the DM saw: an answer that names
an older offer (or none) is refused in words, nothing changes and the DM is sent the offers again. Without `ok`, only `allow` (the carried pieces
allowed, by report key; the rest are denied) is kept; `ok:false` declines; `ok:true` sends the engine `admit`, lets a waiting
member in and gives them the character. `choices`, `coins` (copper) and `hold` are `compat.js` `playingCopy`'s. The offerer
is sent `status` `accepted`, `changed` or `refused` (where the table's own subclass or species took a stand-in's place, that row of their report now says so), with `note` (80 letters) and, when something of their file was not brought in,
`parked: [{kind,name} | {kind:"coins",coins}]`. An owner who is away is sent the answer when they next sit down.
Every `offerResult` to its owner carries `name`, the name in the offer it answers. An offer whose owner gets a hero another way (a claim, the DM's gift, an undo)
is let go: `status: "dropped"`, and its place is free.
**Trust and copies** (P10). A summary also carries `continued: true` when this server signed this character further than the file goes, or along another way
("continued here by another copy"), and `signers: [{key, table, operator?, name?}]`, the other servers that signed it. The DM sends
`{t:"offerResult",userId,file,trust:{key,on}}` to trust one of them for this table, or to stop: the list is `trusted` in the table's save, beside the game,
the offers are judged again and only the DM is told. Neither is ever sent to a player, and what a player is sent, and the `joined` entry of the history, read the
same whether a server is trusted or not. A player with an older engine `offer` (a saved game) has it declined by the server when this offer is kept;
nobody is sent that `declined`, live or in `history`. No other player is sent anything of an offer.
**Allow** (B8): with `ok:true`, the allowed rows' pieces are judged again from the offered file and added to the table's guest store before the character is
admitted; a refusal takes them out again. A piece that needs one not allowed is not let in.

Scenes are ordinary actions too (`scene`, `endScene`, `sceneNpc`, `say`, `askCheck`,
`sceneChronicle`; their shapes are below). For a `say`, the server overwrites `userName` with the
name the player joined by (and drops it from the DM's), and refuses a member's line beyond
`MAX_SAYS_PER_MINUTE` (30) in a rolling minute, counting refused lines; the DM is counted apart
from each player. Everything else, including who may speak as whom, is the engine's.

### Homebrew packs (#391)

A table can hold up to four homebrew packs (`docs/specs/homebrew.md`, Decisions 3 and 5). They are kept in the
table's record beside `state` (`table.packs = [{id, version, hash, data}]`, in the table's file) and the game names
them in `state.packs` (`[{id, version, hash}]`, set through the engine's `setPacks`). The DM cannot send `setPacks`
as an action: it is refused, and the server keeps `state.packs` in step with the record (at load, and after undo, redo and rewind).

- `{t:"pack", op:"add"|"update", pack}` from the DM; `pack` is the pack document or its JSON text. `{t:"pack", op:"remove", id}`.
  Anyone else, and anyone not let in, is answered `Only the DM can change the table's packs.`
- Sizes. A seated DM's frame is bounded before it is parsed at 4 MB plus 64 KB (what a world pack needs; everyone else's at 16 KB). That
  holds a 256 KB pack in text form even when every character needs escaping (at most twice its size). A pack sent as text is read
  only up to 512 KB (twice the pack limit); the rules' budget then holds the pack to 256 KB of canonical JSON, whatever form it came in.
  Nothing reads the start of the frame.
- The checks, in order: who; the operation; the table's pack budget; the size; the registry's `loadPack` (budget, then strict lint); a
  `add` needs a new id and `update` the same id and a higher version; an update may add and change entries but not drop one the
  earlier version had (remove the pack, when nothing uses it, and add it again); the set the table would have goes through `overlayOf`
  (at most four packs, no id in two packs, no SRD id); a removal is refused while anything in the game uses the pack; the hash
  (`hashOf`); `setPacks` through `apply`; and only then the record changes and the table is told. A refusal changes nothing and tells no one but the sender.
- A homebrew spell may summon a homebrew creature of the table's packs, and a homebrew creature may be a familiar's form or a Wild Shape form
  (#457). The creature's block is sent only to the player who runs it (its player, or its master's): the shared player view is built once per
  change, and each player's copy then has every other player's homebrew summon or familiar as the record of a foe they can see (name, size,
  place, a word for its health; its `side` kept), a character in a homebrew form as the character itself without the form, no entry of it in its
  master's pocket dimension, and no initiative, Dexterity or turn budget of it in the fight. A player's patch is computed against what that
  player was sent. Every event that names such a creature carries a stamp of who ran it when it happened (`hb`, never sent), and the record
  (`history`, the recent log, a fight's history) is told from the stamps: a creature that has since gone, or ended its form, stays its runner's.
  The monster entries are still not in a player's copy of a pack. The DM is sent everything.
- A refusal is `{t:"error", error, problems?, blockers?}`: `problems` are the linter's sentences (at most 20), `blockers` say where a
  pack is in use (`entities.m3 (Name): hb-ember-folk-quillwraith`). Removing a pack clears the DM's undo history, since an undo step could bring back a creature made from it.
- What members are sent. `{t:"packs", packs:[{id, name, version, hash}]}` is only the list (the DM's `hash` is the pack's own; everyone else's is the hash of the filtered data they are sent, so no one holds a fingerprint of what they are not sent): it is sent to every member let in after a change, and
  before the first `update` on sitting down, being let in, or `sync` (when the table has packs; a table with none sends none).
  On a change the DM's copy also has `changed: {op, id, version?}`. The data of a pack is `{t:"packData", id, version, hash, data}`: sent once
  to every member let in when a pack is added or updated, and otherwise only to a member who asks with `{t:"packData", id}` (a client keeps
  packs by hash and asks only for what it lacks; rate limited per member, `LIMIT_PACK_DATA` per `LIMIT_PACK_DATA_WINDOW_MS`, 30 per minute; refused
  for a pending member, who is sent nothing of any pack). The DM's `data` is the whole pack; everyone else's is
  `{id, name, version, spells, items, feats, weapons, armour, objects}`, and `subclasses` when the pack has any (a pack without them is sent exactly as before): no monsters, no `dmNotes`.
- Every call of the engine and the views for a table runs inside that table's overlay (`using(overlayOf(...))`) through one wrapper in
  `tables.js`; the overlay is built once and rebuilt only when the packs change.
- Saved tables. At start-up (and for any table brought in from a file) a table's `packs` is checked as if uploaded: it must be a list of
  exactly `{id, version, hash, data}` records whose data passes `loadPack`, whose hash matches, that summon nothing homebrew, and that the registry accepts together.
  Whatever fails is dropped, never sent to anyone, written to the server log, and listed to the DM as `dropped: [{id, reason}]` on the `packs` message at
  sitting down until the DM next changes a pack; the table plays without them and `state.packs` is set to what is installed. One table's bad file does not
  stop the server or another table.
- A handler that throws costs that message an error frame (`The server could not handle that message.`) and a log line with the stack; the socket and the process carry on.
- **The guest store** (#2258; `docs/specs/homebrew.md`, Decision 4). `table.packs` also holds the homebrew the DM allowed from characters, each record marked
  `guest: {from, companions}`; such a record may have the id of one of the table's own, does not count among the four and is not named in `state.packs`. In
  `packs` and `packData` it has `guest: true` (the DM's `packs` also `from`); `packData`, `remove` and `switch` take `guest: true` to mean it. Players are sent
  it as any pack (never its monsters). An action that would make one of its monsters for anyone but the character it came with is refused and changes nothing.
- `export` carries `packs` (`[{id, version, hash, data}]`, a guest's with `guest`) beside `state`; a switched-off pack has `enabled: false`, and a table whose
  Homebrew setting is off has `homebrew: false` beside them. A saved table opened as a new one keeps both.
- **Switches (#2206, B15).** `{t:"pack", op:"switch", id, on}` switches one pack; `{t:"pack", op:"homebrew", on}` the table's Homebrew
  setting, over all packs (off with none; on when the first pack is added). The DM only; `on` is `true` or `false`. A pack that is off, and
  every pack while the setting is off, is absent to the engine: not in the overlay or `state.packs`, not sent to a player (nor its
  `packData`). Switching off is refused, with `blockers`, while anything in the game uses what would go, as a removal is; doing it clears the
  undo history. The DM's `packs` lists every pack, marked `enabled: false`, with `homebrew: false` when the setting is off. A module that
  carries homebrew is refused while what it needs is off. A save without the flags reads as on.
- **Someone waiting to be let in** is told the number of packs in use and nothing else of them: `packCount` on their `welcome` (none when it
  is 0) and `{t:"packCount", packs}` when it changes.
- **Take-down requests.** `HEXTABLE_CONTACT` is the address About shows, as text (`GET /api/about` → `{contact}`; unset, About says there is
  none). To delete a table's packs see "Deleting a table's homebrew" under Hosting.
- Limits. `LIMIT_PACKS` pack messages per table per `LIMIT_PACK_WINDOW_MS` (20 per 10 minutes), spent only by the table's seated DM (a message with no
  valid operation, and anything from a player or an unseated socket, spends none; those meet the ordinary per-connection limits).

### World packs (travel W3, #595)

A table can hold one **world pack**: the DM's atlas of places, battle maps, routes and encounter tables
(`docs/specs/travel.md`, Decision 2). It is kept in the table's record beside `state`, as the packs are:
`table.world = {id, version, hash, data, assets}`, where `data` is the pack with its pictures' bytes taken out
(they are in the table's file store, below) and every reference to a picture rewritten to the store's id, and
`assets` is `{[pack picture key]: {id, hash}}`. The game keeps only the index (`state.world`: places, pins,
entries, routes, tables; no maps, no pictures), recorded by the engine action `worldIndex`.

- `{t:"world", pack}` from the DM; `pack` is the world pack document (or its JSON text). Anyone else is answered
  `Only the DM can load a world.`; anyone not seated, `Join a table first.`
- The checks, in order: who; the table's pack budget (`LIMIT_PACKS`, shared with `pack`); the size; the rules'
  `loadWorld` (an iterative budget on the document as sent: at most 4 MB of JSON pictures included, no
  `__proto__`, `constructor` or `prototype` key, no control character, nothing that is not plain data; then the
  linter: every map through `lintMap`, every monster of an encounter table one of the SRD's or of the table's
  homebrew packs, at most 300 places nested 8 deep, 60 maps, 100 pins a place, 500 routes, 50 tables of 100 rows,
  50 pictures each a PNG, JPEG or WebP by its bytes; `WORLD_LIMITS` in `rules/src/worldpack.js`); the engine's own
  refusals, tried on a copy of the game (in a fight, on a journey, an older version of the same world, a place
  kept at the table that the pack would turn from a battle map into another kind, a pack place with the id of one
  made at the table); then the pictures go into the store (by their bytes, under the store's limits; one the
  table's last world had, byte for byte, is used again); then `worldIndex` through `apply`; and only then the
  record changes. A refusal at any step changes nothing (a picture stored before it is removed again) and is
  `{t:"error", world: true, error, problems}`, the linter's plain sentences, at most 20.
- On success the DM's undo history is cleared (an undo step cannot cross into another world), the last world's
  pictures that nothing shown any more names (the map in play, a parked place's map or scene, a handout, a place
  of the index) are deleted, and every seated DM is sent `{t:"world", world: {id, name, version, hash, nodes, maps,
  routes, tables}}`; a DM sitting down is sent it too. A table file whose world record is not that shape loads
  without it, and the DM is sent `{t:"world", world: null, dropped: true}`.
- Players are sent nothing of the world: no message, no `worldLoaded` event (it is not in the players' allow
  list), nothing in their view (which has no `world`), and so no right to fetch its pictures (a player may fetch
  only files their own view names). What players learn of places is W4's (`docs/specs/travel.md`, Decision 12).
- `worldIndex` cannot be sent as an action, by the DM or anyone: `A table's world is loaded with the world message.`
- **The fill.** An action that may enter a battle place for the first time, or put one back as prepared
  (`enter`, `leave`, `loadMap {node}`, `goTo {stale: "reset"}`, `resetPlace`), has any `map` the client put in it
  dropped, and the world pack's map of that place put in instead when the place is not in play or kept. A place
  made at the table (`nodeAdd`, `added`) is not the pack's, and the DM's own map stays. The size of an action is
  checked on what the client sent, before the fill; the action applied, recorded and undone is the filled one.
- `export` carries `world` (the record as the table keeps it, or null) beside `state` and `packs`; the pictures are among `assets`,
  taken before any other file (what the game shows and every picture the world uses, its unvisited maps' backgrounds included).
- `DELETE /assets/<code>/<id>` of a picture the world uses is refused with `409` and
  `That picture belongs to the table's world (a place or one of its maps shows it). Load a world without it first.`
- A DM's socket that leaves (`{t:"leave"}`), or is welcomed as anything but the DM, is held to the small frame again.
- The solo game does the same in the browser: the record in IndexedDB (`hextable-world`), the pictures among the
  tab's files, and the same fill (`packages/client/transport.js`).
- `npm run world -- <world.json> [--pack <homebrew.json> ...]` checks a file with these checks before import.

### Adventure modules (#1525, `docs/specs/adventure-module.md` stage A3)

A DM adds an adventure module (a zip made by `npm run adventure -- build`, `docs/adventures.md`) to a table in play. Adding keeps
the party, the map in play, the clock, the settings and the undo history; the game becomes a campaign (`s.campaign`, a small record per
module). The module's text, maps and pictures are kept beside the table, never in its state, and never sent to a player.

- `POST /adventure/<code>[?alias=<kebab>&accept=drop]`, body = the zip itself, `Content-Type: application/zip`, the session token in
  `X-Hextable-Token` (as for files). The DM only, with the table open (a live connection on that seat); anyone else `403`. The size is
  checked from `Content-Length` before the body is read (`413` past `LIMIT_MODULE_BYTES`), then as it arrives; `408` too slow; `415`
  not `application/zip`; `429` over the upload budget, or another module already being added to the table (one at a time per table,
  `LIMIT_MODULES_AT_ONCE` on the server); `400` an alias that is not kebab of at most 40 letters.
- **The checks**, all before anything is kept (`adventure-http.js`, `tables.js` `prepareModule` and `addModule`): the zip wrapper
  (`packages/client/modulezip.js` as the build copies it to `dist/`: every check of pass 1, inflated output counted and stopped at its
  cap, 200 times its packed size, its declared size or the total, and the whole unpack stopped at 5 seconds); the manifest's budget
  before anything else is inflated; `adventure.json` against the size and SHA-256 `module.json` gives it; the budget and the linter
  (`lintAdventure`, strict); the hash (SHA-256 of `canonical`). A refusal is `422 {error, problems}`, the linter's sentences, the first
  ten and "and N more.". A server started without a build answers `503`.
- **Against the campaign** (pass 5), with `alias` the module's id unless one is given: an id new to the campaign is added (`201`, `op:
  "added"`); the alias of another module is `409 {error, alias}` with a free alias proposed; the same id and hash is `409` ("already in this
  campaign"), unless the table had lost its file (below), which is then taken back (`200`, `op: "found"`); a higher edition under the
  alias is an **edition update**: each entry of the module's delta (`delta.maps`, `delta.prep`) is rebased three ways against the edition
  the table held (two ways if its file is lost), and if any cannot be kept the answer is `409 {error, conflicts: [{path, sentence}], gone}`
  with nothing kept; sent again with `accept=drop`, the update is made and those entries dropped (`201`, `op: "updated"`, `dropped`).
  The same edition with another hash, or a lower one, is `409` ("an older edition cannot replace it"), with a free alias proposed: under
  that alias it is another module beside it.
- **A module the table lacks the file of** (a saved table opened as a new one, or a lost file) is taken back under its own alias, found by
  id and hash when no alias is given. Another file of the same edition, or an older one, is `409` with what was played (edition, file) and no
  alias proposed. A newer edition is `409 {error, conflicts, gone, without}` even with nothing to drop; `accept=drop` rebases it two ways.
  The notes of an opened table name each missing module's edition and file (the first eight letters of its hash).
- **What is kept.** Each picture the zip holds and some section names goes into the table's file store in its **module room**
  (`LIMIT_TABLE_MODULE_BYTES`, `LIMIT_TABLE_MODULE_FILES`, inside the server's total; refused with the room left if the new pictures do not
  fit): a file the table already has with the same SHA-256 is used again (this table's files only), so an edition keeps only the pictures that
  changed, and a lean copy's missing picture is matched the same way. A picture no section names is reported (`unused`) and not kept. The
  module's data, its picture ids rewritten to the store's, is written to `DATA_DIR/<code>.modules/<alias>.json` as `{alias, hash, manifest,
  data}`; then `campaign {add | update | missing: false}` goes through `apply()` with the table's own context (`ctx.server`), outside the undo
  set. A refusal after a picture was stored removes it again and puts the module file back. An update deletes the old edition's pictures
  that no module, world or anything in the game still names. The answer is `{module: {alias, id, title, version, op}, missing, unused,
  unsupported, dropped, gone, settings, kept, reused}`; `settings` are the module's, for the client to send as ordinary `setting` actions
  when the DM ticks **Use this module's settings** (the server applies none).
- **The DM is told**: `{t:"module", alias, module: {alias, hash, manifest, data}}` to every seated DM on a change, and
  `{t:"modules", modules: [...], missing: [alias...]}` on sitting down at a table whose campaign holds a module (one frame). A player is
  sent only the campaign's credits in their view (`campaign: [{title, by, licence}]`, Decision 8), no module message, event or picture:
  a player's request for a module picture is the one `404` until their own view names it (a handout shown to them, a level they see).
  `packages/server/test/twin-adventure.test.js` holds that.
- **`stage`** (the DM's) is filled from the table's copy (`fillStage`): an encounter's creatures and map, and for `begin` the map document
  with its delta, the start light, scene and encounters, and how the map in play is left. What the client put in those fields is replaced.
  A module whose file the table lacks is the filler's sentence ("... is not on this table; add it again.").
- **A hero from the stable** (`{type:"addCharacter", stable:"alias/id", user?, userName?}`, the DM's): the sheet is filled from the table's
  copy of that module's `pregens`, whatever the client put there. A retired or missing module has none to add.
  `packages/server/test/twin-stable.test.js` holds that a player is sent nothing of a hero not offered or given.
- **A restart** (or a table read in again) reads each module's file. One that is gone, unreadable, or of another hash leaves the table
  playing with the module marked `missing` (`campaign {missing: true}`); `stage` into it is refused. The same zip sent again takes it back.
- **Export** of a table with modules: `state` has the delta of the map in play put in its module's record (as leaving it would), and
  `integrity: {modules: [{alias, id, version, hash, pictures: [sha256...]}], state: <SHA-256 of the exported state as JSON>}`; module
  pictures are not among `assets` (they are named by SHA-256). A table with no module is exported as before.
  `integrity.shown: [{id, sha256}]` names each module picture the game refers to. A table opened from the file keeps those names, sends none
  of them to anyone, and tells the DM which wait; adding the zip stores each picture under its name, only if the bytes have that hash
  (`<assets>/<code>/awaited.json`).
- `DELETE /assets/<code>/<id>` of a module's picture is refused with `409` (`That picture belongs to an adventure module of this table.`).
  `GET /assets/<code>` lists the files for play only.
- Measured (#1525): an 88 MB module of 300 stored pictures unpacks and lints in about half a second in Node 22, the event loop never held
  for more than about 20 ms, so the unpack runs on the main thread.

### Connection quality (#246)

Two small messages for the connection dot. Neither reaches the rules engine: they change no game state, add nothing to the
undo history or the record, make no save, and are not actions.

| Message | Who | Answer |
|---|---|---|
| `{t:"ping", n}` | any connection, seated or not | `{t:"pong", n}` at once; `n` is echoed if it is a whole number, else `0`. The client times the round trip itself. |
| `{t:"link", state, rtt?}` | a member let in: `state` is `good`, `shaky` or `lost`, `rtt` the client's average reply time in milliseconds (0 to 60000, else left out) | no reply. Relayed as `{t:"link", from: userId, state, rtt?}` |

Who is sent what: a player's report goes to the DM and back to that player; the DM's goes to every player let in and back to the
DM. A player is never sent another player's, and someone waiting to be let in sends and is sent nothing. A connection that is
let in is sent what the other side last reported (the DM: each player's; a player: the DM's). Reports are kept in memory only.

**The DM is away.** When the last connection of a table's DM closes, the server waits `DM_AWAY_MS` (5000; a reload or a phone that
locks for a moment says nothing) and then sends each player let in `{t:"link", from, state:"away"}`: the DM's screen plays the
monsters, so their turns stand. A player let in meanwhile is sent it too, and when the DM has a connection again those told are sent
`{t:"link", from, state:"good"}`. `from` is the DM's id, or `"dm"` on a server that has not seen this table's DM since it started
(there it counts from the first player let in). A DM with a second connection open is not away. The state is the server's own: a
client cannot send it, and it carries nothing of the game.

**A DM who says nothing (#2422).** A phone that is locked, or loses its network, often closes nothing. A DM connection from which
nothing at all has arrived (a message, any part of one, a ping, a pong) for `DM_SILENT_MS` (30000) no longer counts as here: with none
left that counts, the players are told `away` at once. The first thing to arrive from it makes the DM here again. The server does not
close it, and the DM's seat, role and powers do not change. A hidden browser tab may run its timers only once a minute, so at two thirds
of the time the server sends a quiet DM connection a WebSocket ping frame, which the browser answers by itself, and gives it the last
third to answer. One timer for the whole server does this; a table with no player waiting is sent nothing, and a player who sits down
there is told only after the DM has had that time to answer. A device whose network still answers pings while its page is suspended
counts as here.

Limits: a `ping` and a `link` each take a token from the connection's message bucket like any message, so a flood of pings is
refused and closes the connection exactly as any other flood does (a free message type would be a free way to keep a connection
busy; a client that pings every few seconds never notices the cost). A `link` closer than 2 seconds to the connection's last one
is dropped without an answer. The client sends one at most every 3 seconds when the state changes and every 15 seconds
otherwise; the DM's screen counts a player not heard from for 40 seconds as lost.

### Reactions

Standing instructions for a creature's reactions are an ordinary action (rules
`reactions.js`; design `docs/specs/rules-expansion.md`, Decision 4 build notes):

| Action | Who | Events (as the DM gets them) |
|---|---|---|
| `{type:"reactions", actor, set:{[reactionId]: "always"\|"never"\|"miss"\|"ask"}}` | the creature's controller or the DM, at any time but while a question waits | `reactionsSet {id,set}` (never sent to a player) |
| `{type:"react", prompt:n, take: reactionId\|null, slot?}` | the asked creature's controller, or the DM (overrides) | `reactionAnswered {id,n,take,by}` (DM only), then the waiting action's own events |

Which values a reaction takes depends on it (`miss` only for one that adds to AC). A player's view
carries `reactions: { [creatureId]: { [reactionId]: when } }` for their own creatures only, with
only what differs from the default; the shared part of the view never has a creature's
`reactions`. A reaction taken sends `reaction {id,reaction,name,trigger,against?}` to everyone who
could see it (`trigger`: `leave`, `hit`, `targeted`, `cast`, `damaged`, `saveFailed`: Countercharm,
`always` or `never` only).

**Taking a character home** (`docs/specs/portable-characters.md`, P9). A player who plays a character sends `{t:"take",actor?}` and is answered
`{t:"takeResult",status,name,wait,take,seen}`: `take` is what would leave ({level, from, reached, xp, coins, takes, stays, stayCoins?, spells?, byDm}, names only; `spells`: those the leaving copy holds that the hero did not arrive with), `status` `waiting`
for `wait` seconds or `ready`. The DM's `lobby` gains `takes`: for each, what was gained here (level, coins, items with a key), a `seen` of all of it and the ticks
as the table setting `takeaway` sets them, `wait` (seconds left to answer, 0 once answered) and `spells` (as the preview's, with the level kept). The DM may send `{t:"takeResult",userId,seen,level,coins,items:[keys]}`, naming the row's `seen`; when what was gained
changes, an earlier answer is void and the wait starts over. With no answer in 60 seconds, or with no DM connected, the rule stands. The player's
`{t:"take",ok:true,seen}` then makes the file on the server, seals a `left` block, takes the hero out of the game, writes the table (a failed write is an
error and nothing is changed), clears the DM's undo history and answers `status:"taken"` with `file` (its text); the DM's update carries a `manual` event with `sentHome`.
A `seen` of an older answer is answered again with `changed:true` and nothing is made. Where the hero cannot be removed (a fight, a question waiting, a
companion in its pocket dimension, away from the map in play) it is an error and nothing is signed. `{t:"take",ok:false}` closes a send-off not yet taken.
The seat holds the file, and sends it again whenever the player sits down, a restart included, until the client has it and says so: `{t:"leave",kept:true}`,
or `{t:"take",close:true}` for a player who stays (`{t:"take",kept:true}` sends home another hero given to them meanwhile). A `leave` without `kept` only drops
that connection. The DM's `lobby` lists seats still holding a file as `unkept` ([{userId,player,name}]), and `{t:"takeResult",userId,remove:true}` removes
such a seat, file and all. `status:"dropped"`: the character is no longer
theirs. Nobody else is told of any of it.

**Class features (#154).** More fields on actions the engine already takes, all checked there:
`feature` takes `mode` (Divine Spark: `heal`, `radiant`, `necrotic`), `form` (Wild Shape: a pack
Beast's id; none leaves the form), `make` or `spend` (Font of Magic: a slot level), and `cure`
(Lay On Hands: a list of conditions, with `amount` 0 or more). `cast` takes `via` (a feature that
casts without a slot: Divine Intervention), `metamagic` (a list of option ids) with `careful` (ids),
`heightened` (an id) and `transmute` (a damage type). `shortRest` takes `restore` (ids: Sorcerous
Restoration). New event `form {id, form, name}` (sent where the creature is known; `form` null when
it ends); `save` and `attack` events may carry `rescued {name, dice, add}` (a Bardic Inspiration
die or Peerless Skill) and a `save` may carry `careful` or `reroll`. State version 17.
Since #169: a creature not of the party in a form is seen by players only as the Beast (its
`name`, `tpl` and `size` are the Beast's, `kind` is `npc`, and no `look` or `form` is sent);
`careful` may not name the caster; `restore` names each creature once; a feature that casts
(Divine Intervention) is refused through `feature` (use `cast` with `via`); a second Bardic
Inspiration die is refused for a creature that holds one.

**Multiclassing (#175). State version 18.** A sheet for `setSheet` and `levelUp` may list
`classes: [{ class, level, subclass?, spells? }, ...]` (the first class taken first) in place of
`class`, `level`, `subclass` and `spells`; a sheet with one class is unchanged. `levelUp` takes one
more level in a class the character has, or level 1 in a new class at the end of the list; the
new class's prerequisites are checked by `validate`. The record of such a character carries
`classes [{ id, level, subclass? }]`, `hitDice` (a count by die size, when there are several sizes)
and `spellAbil` (spell id to ability, for spells of a class whose ability is not `castAbil`); the
creature carries `hdBy` (Hit Dice left by size) beside `hd`. `shortRest` `spend` spends the largest
dice first. A feature both classes have is played under the later class's id in front
(`bard-spellcasting`, `paladin-channel-divinity`), with its own uses and `choices` key.
`shortRest` with `open: true` keeps the rest open (`restOpen: { ids }` is sent to players, hidden creatures left out): `spendHitDie { id }` (the DM or that creature's player) spends one die, `closeRest` (DM) closes it; a fight, a Long Rest or time passing closes it too.

**Feats (#189).** No new action and no state change. A sheet for `setSheet` and `levelUp` may list
`feats: [{ id, at, abilities?, skills?, tools?, list?, ability?, spells? }]`: `id` a feat of the pack
(`CONTENT.feats`), `at` the place it is taken (`background`, `species`, or a class feature with
`feat`: `ability-score-improvement-4`, `epic-boon`, `bard-ability-score-improvement-8`), and the feat's
own choices. A sheet's `abilities` are its scores before the feats it lists; a choice left out adds
nothing. `validate` checks the place, the category, the prerequisite, repeats and each choice. The
record gains a feature for each feat (`feat-<id>`, `feat-<id>-2` for a repeat) with its modifiers,
senses and uses; Magic Initiate's spells join `spells` (with `spellAbil`) and its level 1 spell is
cast once per Long Rest with `cast` and `via: "feat-magic-initiate"`. A feature with `freeCast.spells`
now casts at the spell's own casting time (it was always the Magic action, which only Divine
Intervention's `freeCast.list` keeps). `featChoices(sheet)` and `featSlots(sheet)` in `derive.js` say
what a screen should offer.

**Magic items (#189). State version 20.** A sheet may hold `items: [{ id, item, base?, type?, spell?,
equipped?, attuned?, charges? }]` (`item` a magic item of the pack, `CONTENT.items`) and `attuning: { item, end? }`.
New actions, by the controller or the DM, outside a fight:
- `equip { actor, item: key, on?: true | false }`: put on or take off (a ring, a cloak, armour, a Shield, a weapon in hand).
  Event `equip { id, key, item, on }`.
- `attune { actor, item: key | null, end?: true }`: choose the item to attune to (or stop attuning to) at the next Short
  Rest; `null` clears the choice. Event `attuning { id, key?, item?, end?, cleared? }`. The DM's `shortRest` makes it:
  event `attuned { id, key, item, end?, failed? }`.
`give` also takes a pack item id with `base`, `damageType` or `spell` (built character: onto the sheet, event `gear`
with `key` and `pack`; typed in by hand: its name into `gear`, `nameOnly`), and `{ item: key, take: true }` takes one
back. A `conclusion` loot line may say `item` (and `base`, `type`, `spell`); its `name` defaults to the item's. Players
are sent these events only for the party's creatures. The migration to 20 converts nothing.

**Map format 2 (#249). State version 21.** A map document (`loadMap`, `mapEdit`, `state.map`, and
the map in every view) is `{ format: 2, id, name, grid, cellFeet, levels, walls, objects, regions,
starts }`: `grid` is `"hex"` or `"square"` and `cellFeet` (format 1's `hexFeet`) is 5. Players are
sent `grid` and `cellFeet` with the rest of the map header; nothing about the grid is secret. A
square map is refused for now ("Square maps come in a later version.", docs/specs/square-grid.md
task S6). `loadMap` takes format 2 only: a format 1 document is refused with "Its format is 1; this
game reads format 2." and changes nothing; `migrateMap` in `rules/src/map.js` brings one up (the
editor runs it on every map file it opens). A build that reads format 1 refuses a format 2 map
rather than playing it on the wrong grid. Saved tables and exports migrate when they are loaded: the
map gains `grid: "hex"` and `cellFeet: 5` and loses `hexFeet`, nothing else changes, and, as with
every version change, a saved undo history is dropped once.

**Map format 3 (#836, swimming).** A water tile of a map has a `depth`, the feet from its surface to the bed (a multiple of 5, from 5 to 200), and the map's `format` is 3.
`loadMap` still migrates the document it is sent (`migrateMap`): a format 1 or 2 map comes up to 3 with 10 feet on every water tile, and so does every saved table and
export when it is loaded (no new state version: the map is migrated on every load). The players are sent the depth with the tile, as they are sent its terrain.

**Spell vocabulary (#165).** No new action. `cast` of a spell with a teleport step (Misty Step,
Dimension Door) takes the destination in `hex` (`{ q, r, z? }`), as an area spell is aimed; a
player may name only a place the party has been shown; with no `hex` the DM moves the caster.
`choice` may be a condition (Lesser Restoration). A teleport arrives as a `moved` event with a
one-hex `path` and `teleport: true`. New event `remains {id, remains}` (`frozen-statue` or `dust`,
sent where the creature is known); a creature seen by players carries `remains` when it has some.
A repeat save made on taking damage is a `save` event with `against`. State version 17, unchanged.

**Asking in the moment** (Decision 4 build notes, part 2). Where a player's creature has `ask`, the
action that reaches it stops and nothing it did is kept; the state's `pending` holds it (the DM's
view has it whole). Each player's view carries `prompt`:

- `null`: nothing waits.
- for the player who controls the creature asked:
  `{ n, reactor, trigger, options: [{ reaction, name, slots?, ac? }], by?, attack?, total?, ac?, crit?, spell? }`.
  `slots` are the spell slot levels it may use (the lowest is used if `slot` is not sent); `ac` is
  what an option adds to Armor Class; `total` and `ac` (top level) are the attack roll and the Armor
  Class it beat, for `hit`. `by` only where the party knows of that creature. A `cast` question
  never names the spell.
- for every other player: `{ waiting: true }`, nothing more, when the party can perceive what set the
  question off (the creature that did and the creature whose action waits are known to the party);
  otherwise `null`, as if nothing waited.

The player asked also gets `reactionAsked {id,n,ask}` (live and in `history`); nobody else does.
Legendary Resistance (table setting `legendaryResistance`) is asked the same way, of the creature's controller (the DM for a monster): `ask` `{trigger:"save", total, left, dc?, options:[{reaction:"legendary-resistance"}]}`,
answered with `{type:"react", prompt:n, take:"legendary-resistance"}` (the creature succeeds) or `take:null` (the failure applies). A player who does not run the creature is sent `{ waiting: true }` only where the party
knows of it, otherwise `null`; a resisted save is sent as any save of a foe, never with the words.
Until it is answered every action but `react`, `say`, `note`, `claim`, `release`, `askCheck` and
the handout actions is refused with "The table is waiting for a reaction to be answered." The
answer re-runs the waiting action, which may ask again (a new `n`). There is no time limit in the
engine or the server; the DM answers for a player who does not. A spell lost to Counterspell
sends `countered {id,by?}` to players, with `spell` and `name` only if it was theirs. The DM's
undo of an answer puts the question back; if the hero it waits on has been released since (a seat that left: a release is never undone), the DM's answer runs the action again as the player who sent it, with the ownership check let by for that hero (a player's answer is refused, as it was; #1600).

### Outside dice (#2233, #2238)

Design: `docs/specs/outside-dice.md` (Decisions 1 and 4; its build notes). A table's rules are the DM's `setting`: `outsideDice`
(`off`, `players`, `everyone`), `outsideWait` (60, 30, 120, 0 seconds), `outsideLapse` (`game`, `dm`), `outsideCheck` (`none`, `dm`).

| Action | Who | Events (as the DM gets them) |
|---|---|---|
| `{type:"diceFrom", actor, kinds: [...]\|null}` | the creature's controller or the DM, not while a question waits | `diceFrom {id,kinds}` |
| `{type:"roll", prompt:n, faces:[...], from}` | the roller's controller, or the DM (`from: "dm"`) | `diceAnswered {id,n,from,by}`, then the waiting action's own events |
| `{type:"roll", prompt:n, game:true}` | the same | `diceAnswered {id,n,took,by}`, then the same |
| `{type:"diceOk", prompt:n, take:"accept"\|"game"\|"again"}` | the DM, under `outsideCheck: "dm"` | then the waiting action's events, or `diceAsked` again |
| `{type:"roll", prompt:n, lapse:true}` | **the server's clock only** | `diceLapsed {id,n,how:"game"\|"dm"}` |

A question is sent as `diceAsked {id,n,to,ask}` to the DM and the player `to` names, and is the `prompt` of their view
(`{ n, kind:"dice", roller, ... }`, `packages/rules/src/view-events.js`); others are sent a waiting notice or nothing.

**The clock** (`diceclock.js`) times every question put to a player. A question for dice waits `outsideWait` seconds, then the
server applies the lapse with the DM's role and a mark of its own (`ctx.host`), which no message can set: a `lapse` sent by
anyone, the DM included, is refused. `outsideLapse: "game"` rolls the die the game had set aside; `"dm"` hands the question to
the DM. A reaction or a choice after a roll (`docs/specs/prompts.md`) waits `askWait` seconds (60, 30, 120; 0: no limit), then
the server sends `{type:"react", prompt:n, lapse:true}` the same way: it is taken as "Let it stand", nothing is spent, and the
DM's `reactionAnswered` says `by: "clock"`. No clock runs for a question put to the DM or handed to them (a creature no player
has), while entered dice wait for the DM's word, or with the wait at 0. An answer drops it; a new question, an undo or redo,
"Ask again" and a changed wait start a full wait; a refused message and talk change nothing. The timer is kept nowhere: a table
dropped from memory has none, and after that or a restart the wait starts in full when somebody sits down. A player who is
disconnected is still timed. A lapse is an undo step for the DM. The journal has no line for it: its file is ended there.

To the DM and the player asked, and nobody else, the server sends the time left, after the update that carries the question
(the frame keeps the dice's name for both kinds):

    { "t": "diceClock", "n": 3, "left": 60, "wait": 60 }

`n` is the question's `prompt.n`; `left` (rounded up) and `wait` are seconds. It is sent once for each timer and again with every
whole view (sitting down, `sync`), and is outside the numbering of updates. There is no "stopped" message: a countdown ends when
the view no longer holds question `n` as open (no `prompt` with that `n`, or `sent: true` or `dm: true` on it; for the DM,
`pending` is gone, or `pending.ask.to` is `"dm"` or `pending.ask.answer` is set), or with the wait at 0 in the settings.

### Legendary actions

Design: `docs/specs/legendary.md`. With the table setting `legendaryWindows` on (on when absent since L4b; `false` turns it off), a pause
opens after a taken turn while a legendary creature could act, one the party does not know of as well as one it knows: the state's
`encounter.between`. While it is open only `legendary`, `legendarySet`, `react`, `reactions`, the DM's tools
and the chat are accepted; any other action is refused with "Between turns: the DM is deciding on legendary
actions."

| Action | Who | Events (as the DM gets them) |
|---|---|---|
| `{type:"legendary", actor, option, to?, target?, targets?, hex?, pick?}` | the creature's controller or the DM | `legendary {actor,option,name,after}`, then the move's and the action's own events |
| `{type:"legendary", actor, skip:true}` | the same | `legendarySkip {actor}` (DM only) |
| `{type:"legendary", done:true}` | the DM | `legendarySkip {actor}` for each creature left (DM only) |
| `{type:"legendarySet", actor, set:{acts?,resisted?,lair?,show?}}` | the DM, in a fight or not | `legendarySet {id,set}` (DM only) |

What a player is sent: `legendary {actor,name}` for a creature the party knows of, as an `act` event is (never
`option`, never `after`); nothing for one they do not (the pause itself is still sent: `between: true`). `legendaryWindow`, `legendarySkip` and `legendarySet` are
never sent. The fight's view carries `between: true` while the table waits, never for whom or what is offered.
A foe's record carries nothing of its legendary block; when the DM sets `show` it carries `legend: {left,max}`,
the uses left now and the most it may spend (the lair's number when it is marked in its lair). The lair mark,
what was spent and the options not taken are not sent. A history step for an option reads "Verdigris: Pounce" to
players who know of the creature, and is not shown to the others.

### Detect Magic (#1568)

Design: `docs/specs/rules-expansion.md`, "Build notes: Detect Magic run by the engine". While a creature's Detect Magic lasts, the engine
reads it at the cast, at the start of each of its turns in a fight, and at each Magic action, `{type:"search", actor, mode:"aura"}`
(refused unless the creature runs the spell and senses magic it can be told of; in a fight it costs the action). Whoever runs the caster (its player, or its master's for a
companion) gets one `privateNote {from:"dm", to:<their user id>, text}`: whether it senses magic ("you sense magic within 30 feet" or "the
engine finds no magic it can tell you of ..."), and for `mode:"aura"` the creatures and objects it can see that bear magic, with the school
of a spell's magic. The line is worked out only from what the party may know of, so a creature or thing the players do not know of changes
nothing they are sent; the DM is told of it in a partial `manual`. Other players are sent nothing of it; the DM gets every event. For the
DM's caster only the DM is told.

### Scene actions, events and view

Design: `docs/specs/maps-and-objects.md`, Scenes, and its build notes ("Scenes: for the screen").
Text is cut of control characters and trimmed; limits are `SCENE_LIMITS` in
`packages/rules/src/scenes.js`.

| Action | Who | Events (as the DM gets them) |
|---|---|---|
| `{type:"scene", scene:{title?, image?, open?}}` | DM | new: `sceneStart`; opened: `sceneStart`; `open:false` on an open one: `sceneEnd {why:"set aside"}`; otherwise `sceneEdit` |
| `{type:"endScene"}` | DM | `sceneEnd {scene,title}` |
| `{type:"sceneNpc", npc:{id?, name?, portrait?, notes?}}`, or `{npc:{id}, remove:true}` | DM | `sceneNpc {scene,npc,name,change:"added"\|"edited"\|"removed",changed?}` |
| `{type:"say", as: ownCharacterId \| npcId \| null, text}` | a player as their own character or `null`; the DM as anyone in the party, any NPC of the open scene, or `null` | `say {from,as,name,text,scene?,line?}` (`scene`/`line` only while a scene is open) |
| `{type:"askCheck", actor, skill}` | a player for their own character | `checkAsked {actor,skill,by}`; the DM answers with `check` |
| `{type:"sceneChronicle", title, lines?:[from,to], scene?, text?, public?}` | DM | `chronicle {title,text,tags:["scene"],scene?,public?}` |

A scene with `open:false` (being prepared, or set aside) is the DM's alone: its events carry
`prep:true` and no player is sent them, live or from `history`; a player's `state.scene` is `null`;
its files are not theirs to fetch. A fight that starts ends an open scene (`sceneEnd {why:"a fight
began"}`) and leaves a prepared one alone. Players' `state.scene` is
`null | {id, title, image?, present:[{id,name,portrait?}], open:true}`, never `notes`. Players get
`sceneNpc` without `changed` and not at all when only notes changed; `checkAsked` only for their own
request; a `check`'s roll but never its DC or success; a `chronicle` only if `public`. The transcript
is the `say` events: ask `{t:"history",types:["say"],limit:200}` to rebuild it after joining (the
answer repeats `types`).

Client to server: `{t:"host",name}`, `{t:"join",code,name}`,
`{t:"resume",code,token}`, `{t:"desk",key}`, `{t:"open",code,key}`, `{t:"claim",code,token,key}`, `{t:"pair",key}`, `{t:"pairUse",code,label?}`, `{t:"devices",key}`, `{t:"signOut",key}`, `{t:"rescue",desk?}`, `{t:"reseat",code,reseat}`, `{t:"reseatCode",userId}` (DM), `{t:"host",name,key?}`, `{t:"act",action}`, `{t:"approve",userId,ok}`,
`{t:"leave"}`, `{t:"history",types?,since?,limit?}`, `{t:"history",fight}`, `{t:"sync"}`, `{t:"export"}` (DM only),
`{t:"undo"}`, `{t:"redo"}` and `{t:"rewind",to:"fight"|"rest"}` (DM only), `{t:"ping",n}` and `{t:"link",state,rtt?}` (see Connection quality).

Server to client: `{t:"welcome",role,userId,name,code,token,approved,desk?,deskKey?}`, `{t:"desk",tables}`, `{t:"claimed",code}`, `{t:"pair",code,expires}`, `{t:"paired",key}`, `{t:"devices",devices}`, `{t:"signedOut",removed,key?}`, `{t:"rescue",desks}`,
`{t:"update",seq,events,state}` or `{t:"update",seq,events,patch}`, `{t:"lobby",members,pending,offers?}`, `{t:"offerResult",status,report,note?}`,
`{t:"error",error,expired?}`, `{t:"history",entries,recent?,types?}`, `{t:"history",fight,entries,cut}`, `{t:"export",table}`,
`{t:"undoable",undo,redo,pins:{fight,rest}}` (DM only), `{t:"pong",n}`, `{t:"link",from,state,rtt?}`.

**DM desks** (`docs/specs/dm-desks.md`; a desk is a DM identity kept in `DATA_DIR/desks.json`). A desk key is 43 base64url characters; it travels only in these frames.
- `{t:"host",name,key?}`. With a `key` the new table is added to that desk and its `owner` is set. With none, a desk is made and the DM's `welcome` carries `deskKey`, once and in no other frame; every DM `welcome` for an owned table carries `desk`, the desk's id. Players' frames never name a desk.
- `{t:"desk",key}` answers `{t:"desk",tables:[{code,name,lastPlayed,online}]}`, newest first; an archived table is listed with `name` and `lastPlayed` null.
- `{t:"open",code,key}` seats the DM at a table the desk owns, as `resume` does (a `welcome` and the view follow, and the `token` in it is the DM's seat token for that table). Sent while seated it is refused as `resume` is.
- `{t:"claim",code,token,key}`, sent seated or not, gives an unowned table to the desk when `token` is that table's DM token. It answers `{t:"claimed",code}` and seats nobody.
- Refusals: `desk` and `host` with a bad key say "That desk key is not recognised."; `open` says "That table is not on this desk." for a key that is wrong, a code that is not there and a code another desk owns alike; `claim` says "That table could not be claimed." for a wrong key, a wrong token, a player's token, a missing table and a table another desk owns alike. None of them says which. A server with no desks says "DM desks are not available on this server." An address over its failure budget gets "Too many requests. Wait a moment and try again." (no `expired`).
- **Devices** (step 4; `pair`, `devices` and `signOut` are answered seated or not, `pairUse` and `rescue` only when not seated). `{t:"pair",key}` from a signed-in device answers `{t:"pair",code,expires}`: nine digits (three that name the desk's live code, six that are its secret), good for five minutes and one use, the secret held as a salted hash in memory (a new ask voids the last). `{t:"pairUse",code,label?}` from a new device answers `{t:"paired",key}`, a device key of its own that does what the desk key does (`desk`, `open`, `host`, `pair`, `devices`, `signOut`). `{t:"devices",key}` answers `{t:"devices",devices:[{id,label,added,seen,via,current}]}`; the desk's own key is listed as "First device" (`id:"desk"`) and `current` marks the asker's. `seen` is held in memory and written with the next change or once an hour. `{t:"signOut",key}` removes every other device and replaces the desk key, then answers `{t:"signedOut",removed,key?}`; `key` is the new desk key and is sent only when the asker held the desk key (a device that asks keeps its own key, and the desk key becomes one nobody holds). It also ends the seats: every DM seat of every table the desk owns gets a new seat token and its sockets are closed (each is first sent "This device was signed out of the desk." with `expired`, so the page forgets the token), except the asker's own connection, which stays and is sent a fresh `welcome` carrying its new token. An archived table is restored to be changed. A signed-out DM window gets back in with a desk key (`open`).
- **Remove one device** (`removeDevice`, seated or not). `{t:"removeDevice",key,device}` ends the key of the device whose `id` the device list sent and answers `{t:"deviceRemoved"}`. `device` is the random id made when the device was added (as opaque as a desk id), never a key or anything made from one. It ends that device's key only: a socket it already holds seated stays seated, and a DM seat token it was given by `open` keeps working until a sign-out rotates it. If a device is lost, use "Sign out other devices", which also rotates the seat tokens and closes the sockets. One sentence, "That device could not be removed.", refuses an id that is unknown, belongs to another desk, is the asker's own, or is `"desk"`; a bad key gets the desk-key sentence; every refusal is charged to the `desk` failure budget. The first device (the desk key itself) cannot be removed this way: it has no entry of its own, and replacing it is what sign-out does.
- **Pairing refusals.** `pairUse` says "That pairing code did not work." for a code that is wrong, spent, expired, malformed or locked out; `pair` says "A pairing code could not be made." for a bad key, a locked desk or a desk with no room for another device (`devices` and `signOut` use the desk-key sentence). Budgets: `pairUse` failures per address (`LIMIT_PAIR_FAILURES`); every miss is also charged to the desk the first three digits name, if a live code carries them (an unknown part is refused in the same sentence and charged to the address only), and at `LIMIT_PAIR_DESK_FAILURES` that desk's codes stop matching and it is given no new one until the window passes. A held address is answered "Too many requests" with no `expired`.
- **Last resort.** `{t:"rescue",ask:true}` answers `{t:"rescue",open}` (`open` is true only on a connection `index.js` marked as local; it costs nothing and carries nothing else, so the page knows whether to show its rescue panel; it is a reply to the asker alone and enters no table frame). `{t:"rescue"}` answers `{t:"rescue",desks:[{desk,tables:[{code,name}],devices}]}` and `{t:"rescue",desk}` answers `{t:"pair",code,expires}`, as `pair` does. Only a connection that `index.js` marked as local gets either; everything else, and an unknown desk, gets "That is not available here." The mark is made from the upgrade request alone and needs all of: `DESK_LOCALHOST_RESCUE=1`; neither `TRUST_PROXY` nor `CLIENT_IP_HEADER` set; a loopback socket peer; `Host` of `localhost` or `127.0.0.1`; no `Forwarded`, `X-Forwarded-*` or `X-Real-IP` header; a loopback `Origin` if one is sent. A frame cannot claim it. `node scripts/desk-rescue.mjs` (in the server's environment, same `DATA_DIR`) lists the desks by their tables, and with `--table CODE` or `--desk ID` writes a one-use request and prints a nine-digit code that is typed on a new device like any pairing code. It never changes `desks.json` and does not move an unreadable one aside.
- **Reseat codes** (step 5; a player who lost their seat). `{t:"reseatCode",userId}` from the DM answers that connection alone `{t:"reseatCode",userId,code,expires}`: ten characters of the table-code alphabet (a two-character member part, then eight secret ones; shown as `AB CDEF GHJK`), good for 24 hours and once, held on the member as a salted hash (never the code), replacing any earlier code for that member. Only for an approved player; others are refused with a plain sentence. `{t:"reseat",code,reseat}` from a connection that is not seated seats it as that member: the member's token is replaced, every old socket of theirs is sent "Your seat was moved to another device." (`expired`) and closed, and a `welcome` with the new token and the view follow, exactly as for `resume`. Nothing is sent to anyone else beyond the lobby frames any move to a new device sends. Case, spaces and a hyphen in the typed code are ignored. One sentence refuses every cause (wrong, spent, expired, malformed, no such table, locked out): "That seat code did not work." Budgets: failures per address (`LIMIT_RESEAT_FAILURES`, 10) and failures per member (`LIMIT_RESEAT_MEMBER_FAILURES`, 5; a bad code is charged to the member its first two characters name, if any; at the budget that member's code stops matching, the right one included, until the window passes; a part no live code carries is charged to the address alone, and is refused with the same frame); a held address gets "Too many requests" with no `expired`. One hash is compared for every guess (a dummy when no member has that part). A good reseat costs nothing. `signOut` does not restore archived tables: the desk's sign-out count is higher than theirs, and their DM tokens are replaced when they next come back.
- `scripts/own.mjs <code> <deskId> [--force] [--data dir]`, run on the host with the server stopped, gives an unowned table to a desk (the desk file, then the table's save, each written to a temporary file and renamed); it refuses an owned table without `--force` and prints no key.
- `resume` is as it was, but it compares the token against every member in constant time and has a failure budget of its own (`LIMIT_RESUME_FAILURES`); a refusal is still `expired` so a client forgets a seat that is gone.

An update's `state` is the receiver's view of the game and never includes the
timeline. The first update a connection gets carries the whole view; later
ones carry a `patch` with only what changed, numbered by `seq`. `seq` counts the
updates sent on that connection (1, 2, 3, ...), not changes to the table: a
connection for which nothing it may see changed (no event for it and an empty
patch, such as a player while a hidden creature acts) is sent nothing at all, and
no number is used up. A client that sees a gap in `seq` sends `sync` and is sent
the whole view again. The patch
format is in `packages/rules/src/patch.js`. Past entries come through `history`, redacted for players in the
same way as live events. On joining or rejoining, each client is sent its last
50 visible entries with `recent: true`.

A fight is named in the record: `encounterStart` has `fight` (its number) and `where` (the name of the
revealed region at its centre, else the map's name; never a region the party has not found), and
`encounterEnd` has `fight`. `{t:"history",fight}` asks for one fight's record: the entries from its
`encounterStart` to its `encounterEnd` (or to now, while it goes on), redacted for the asker like any
`history`, at most 500 from the start (`cut: true` if more were left out). An unknown fight answers
with no entries.

## Limits and hardening

- **Address (#205).** Limits are per client address. By default that is the socket's own
  address, and `x-forwarded-for` is ignored, because a client can put anything at the left of
  it. Behind a proxy every client then looks like the proxy, so set `TRUST_PROXY` to the
  number of proxies that append to the header: the server takes the Nth entry from the right
  (the one the nearest trusted proxy wrote), never the leftmost, and uses the socket address
  if there are fewer entries than that. Alternatively set `CLIENT_IP_HEADER` (with
  `TRUST_PROXY=1` to switch it on) to a single-valued header the platform overwrites. A value
  that is not an IP address falls back to the socket address, and IPv4-mapped IPv6 is read as
  IPv4. Only set these when the server is reachable through the proxy alone; a server also open
  to the internet directly lets a client forge what a proxy would have written.
  **Railway:** unset, every player shares the proxy's address and its limits, so set the
  variable in the service's dashboard (the Dockerfile does not). Railway's own statements
  disagree on which `x-forwarded-for` entry is the client (see PR #205), so test it on the live
  service before choosing. There is no debug endpoint; use the connection limit as the probe.
  Deploy with `TRUST_PROXY=1` and `LIMIT_CONNECTIONS=1`, then run this in two terminals, the
  second only after the first is connected (it holds the connection open), changing only the
  fake leftmost address:
  `curl -i -N --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'X-Forwarded-For: 198.51.100.1' https://<service>/ws`
  (then `198.51.100.2` in the second). If the second prints `Too many requests`, the entry
  at the right is you and `TRUST_PROXY=1` is right. If it connects, the right-hand entry is
  something else (a Railway hop) or the header was replaced: repeat with `CLIENT_IP_HEADER=x-real-ip`.
  Never run production with `LIMIT_CONNECTIONS=1`; restore the default afterwards.
- **Connections and messages.** At most 20 open connections per address (an IPv6 address
  counts as its /64, as it does for the failure budgets); at most 5 `host`
  messages per address per hour and 20 `join` messages per address per 10 minutes; each
  connection may burst 20 messages and sustain 5 a second. Over a limit the client gets
  `{t:"error", error:"Too many requests. Wait a moment and try again."}`. Too many
  connections, or too many messages on one connection, also closes the connection; an
  over-limit `host` or `join` is refused and the connection stays open.
- **Unreadable request URLs (#1745).** A request line whose URL cannot be parsed (`GET //`, `GET http://[`), on a plain request or an upgrade, is answered `400` and the server carries on.
- **Frames per message (#1745).** A message may arrive in at most 1024 frames (`MAX_FRAMES` in `ws.js`), empty unfinished frames counted as any other; one more closes the connection with code 1009.
- **WebSocket frames (#1392).** A control frame (close, ping, pong) of more than 125 bytes, or one
  split across frames, closes the connection with code 1002 (RFC 6455, 5.5). A WebSocket ping or
  pong frame takes a token from the connection's message bucket as a message does; over the
  budget the connection is told "Too many requests" and closed. A frame that arrives in many
  pieces is joined once, when all of it is there.
- **A peer that stops reading.** What waits to be sent to one connection is limited to 8 MiB
  (`MAX_BACKLOG` in `ws.js`: eight times the largest map document a DM may send, so several whole
  views of the largest map may be waiting for a slow phone). Past it the connection is destroyed
  and the log gets `{"event":"ws-backlog","at","table","role","waiting","limit"}` (no address, no
  name); the page reconnects and resumes as after any drop. The largest frame the server sends,
  the DM's table export (up to 24 MiB of files as 32 MiB of base64, a world pack of up to 4 MiB,
  and the state), is larger than the limit: one frame that does not fit (what is waiting and the
  frame together pass the limit) may wait whole when it is sent to a connection that had caught up
  and has no such frame still waiting, and the limit then counts what queues behind it.
- **Origin.** A WebSocket upgrade is refused (403) when it has an `Origin` header whose host
  differs from the `Host` header, so a page on another site cannot drive a table from a
  visitor's browser. No `Origin` (scripts, tests) is allowed. A proxy that rewrites `Host`
  must pass the original one through.
- **Headers.** Every HTTP response carries `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and a `Content-Security-Policy`:
  scripts and connections only from this origin, Google Fonts for styles and fonts, inline
  style attributes (the UI sets colours that way), and pictures from this origin, `data:` and
  `blob:` (table files are shown from blob: URLs, see Table files). A table file gets a stricter
  CSP of its own.
- **Sizes.** An action over 4 KB of JSON is refused with `That action is too large.` The one
  exception is the DM's `loadMap`, `mapEdit` and the travel actions that may carry a place's map
  (`enter`, `leave`, `goTo`, `resetPlace`, `nodeAdd`) and `market` (a whole market document), which
  may be up to 1 MiB. A player sending those is held to 4 KB. WebSocket frames are capped to match: 16 KB until someone is seated as the
  DM, and after that 4 MB and 64 KB, for a world pack (`{t:"world"}`, at most 4 MB of JSON); an action
  in such a frame is still held to 1 MiB. A larger frame closes the connection with code 1009.
- **Shop actions.** `market` (the DM imports or removes a market pack): 1 MiB from the DM, 4 KB
  from a player, whom the rules refuse anyway. The DM's `openShop`, `shopEdit`, `showShop`,
  `revealGoods` and `closeShop`, and `quote`, `buy`, `chipIn`, `sell`, `take` and `exchange`: 4 KB, whoever
  sends them. A market's pictures (`assets`) count towards the 1 MiB and are dropped on import.
- **Idle tables.** A table nobody has sat down at, acted in or left for 30 days stops counting
  against the cap of 500 tables, so abandoned tables cannot lock out new ones. It is not
  deleted: its DM or players can still resume it, and it counts again from then. The stamp
  (`active`, milliseconds) is saved with the table; tables saved before it existed start the
  clock when the server loads them.

## Player feedback (#353)

`POST /feedback` takes one report from the game's feedback button (`docs/specs/feedback.md`):
JSON, at most 24 KB, checked field by field (`packages/server/src/feedback.js`), 5 a minute and
30 an hour per address (`LIMIT_FEEDBACK_MINUTE`, `LIMIT_FEEDBACK_HOUR`; the address is found as
described under Limits; IPv6 counts by /64). Each report is one JSON line in `DATA_DIR/feedback.jsonl`; at 5 MB
(`FEEDBACK_MAX_BYTES`) it moves to the next free `feedback.N.jsonl`, five files in all (`FEEDBACK_FILES`), and when all are
full new reports are refused (nothing is deleted). The answer is `{ "ref": "FB-XXXXXX" }`. CORS is
open for this route only, without credentials.

To also file each report as a GitHub issue labelled `feedback`, set `FEEDBACK_GITHUB_REPO`
(`owner/name`) and `FEEDBACK_GITHUB_TOKEN` (a fine-grained token with Issues: write on that
repository, nothing else). The token is never logged or sent to a client. A failure to file is
logged and the local line is kept. The server as a whole files at most 20 issues an hour and 100 a day
(`LIMIT_FEEDBACK_FORWARD_HOUR`, `LIMIT_FEEDBACK_FORWARD_DAY`).

## Which build is running (`GET /build.json`)

The server answers `/build.json` itself (`src/build-info.js`): `{ commit, when, pr?, subject?, source: "server", from, started }`.
The commit and the first line of the commit message come from `RAILWAY_GIT_COMMIT_SHA` and `RAILWAY_GIT_COMMIT_MESSAGE`, which Railway
provides "if the deploy originated from a GitHub trigger" ([Railway variables reference](https://docs.railway.com/variables/reference)); without them
(`from: "image"`) it is the `dist/build.json` written when the image was built. No other environment variable is read or shown.

## Table files (assets)

Pictures a DM uploads for handouts and level backgrounds. Design: `docs/specs/maps-and-objects.md`,
"Images and other files".

- **Where.** `DATA_DIR/assets/<table code>/<id>` holds the bytes and `<id>.json` the record
  `{ id, kind: "image", mime, bytes, name, when }`. The id is 16 bytes from `crypto.randomBytes`
  (base64url, 22 characters), never derived from the file name; the name is a cleaned label only.
  When the server starts, a folder whose table no longer exists is deleted with everything in it,
  so deleting a table's file deletes its pictures. (There is no "delete table" message yet; if one
  is added it should call `assets.removeTable(code)`.)
- **Who.** Requests carry the session token from the socket's `welcome` in the `X-Hextable-Token`
  header. A token belongs to one table and works only once its holder has been let in.

| Request | Who | Answer |
|---|---|---|
| `POST /assets/<code>`, body = the raw bytes, `Content-Type: image/png`, `image/jpeg` or `image/webp`; optional `X-Asset-Name` (URI-encoded) | the DM, with the table open (a live connection on that seat) | `201 {asset}`; `403` anyone else, or the DM's token with no live connection; `415` not one of the three types *by its bytes*; `413` too big or the table is full; `507` the server is full; `408` the body was too slow; `429` over the upload limit or too many uploads at once |
| `GET /assets/<code>` | the DM | `200 {assets, usage, limits}`; any `GET` or `HEAD` over the read limit is `429` |
| `GET /assets/<code>/<id>` | the DM: any file of the table. A player: only a file named by something in *their own view* of the game (a handout shown to them, the background of a level they are sent), worked out on the server for each request | `200` the bytes |
| `DELETE /assets/<code>/<id>` | the DM | `204`; `409` for a picture the table's world uses |

  Every refusal to read is the same `404 {"error":"Not found"}`: no token, a wrong token, another
  table's token, a file not shown to you, a guessed id, a malformed id and a missing file all look
  alike. Routes are matched on the raw path, before any decoding, against the strict shapes of a
  code and an id; `..`, encoded slashes and absolute paths cannot match, and the file path is built
  only from a matched code and id and checked to lie inside the folder.
- **How a browser shows one.** `<img>` cannot send a header, and a token in a URL would end up in
  history, logs and screenshots. So the client fetches the file with the header and shows it from a
  `blob:` URL (`packages/client/assets.js`). The page's CSP allows `img-src 'self' data: blob:`. No
  signed URLs, so there is no server secret to keep and nothing to expire.
- **Serving.** `Content-Type` from the stored record (one of the three), `X-Content-Type-Options:
  nosniff`, `Content-Disposition: inline`, `Cache-Control: private, no-cache`,
  `Cross-Origin-Resource-Policy: same-origin`, and a CSP of its own (`default-src 'none'; sandbox`)
  so that a file opened on its own can never run anything.
- **Uploads** must come from this site: a request with an `Origin` header for another host is
  refused. Only the DM's seat may upload, and only while it has a live connection, so a token kept
  from an old session is not enough. Bodies are read into memory only up to the per-file limit (cut
  off as they arrive, or refused at once by `Content-Length`). A `Content-Length` larger than the
  room left in the table (`413`) or on the server (`507`) is refused before the body is read. At most
  8 uploads are read at a time on the whole server, 2 from one address and 2 to one table (a third
  is `429`), and a body must arrive within 180 seconds and, after its first 10 seconds, average at
  least 32 KiB a second (a 5 MB file at that rate takes 160 s); one that does not is cut off with
  `408` and its place freed, so slow senders cannot hold every place.
- **Disk.** Besides each table's 50 MB, all tables' files together are capped (2 GiB): an upload
  past it is refused with `507` and `The server has no room left for files.`, so tables left idle
  cannot fill the disk over time. A write that fails (a full disk) leaves no partial file, and at
  start the server clears whatever a crash left in a table's folder (`.tmp` files, bytes with no
  record, a record with no bytes).
- **Reads** are limited per address (120 at once, 10 a second). What a player may read is worked
  out from their view once per change of the table, not once per request.
- **Solo play** keeps files in the browser's IndexedDB, at most 2 MB a file, 20 MB and 50 files.

### Threat model for table files

1. Attacker: anyone on the internet, a player at the table, or a player of another table. The DM of a table is trusted with that table only.
2. Assets protected: the pictures (they can give away plot), the server's disk, and the game page's origin.
3. A file must never run as code in our origin: the type comes from the bytes (PNG, JPEG, WebP only; never SVG or HTML), is served with `nosniff`, its own sandboxing CSP, and only ever shown in `<img>`.
4. A request must never reach a path outside `DATA_DIR/assets/<code>/`: ids are server-made, routes are matched raw against strict patterns, paths are re-checked.
5. A player must get only files that something already sent to them names; the check runs on the server from that player's view, on every request, so hiding a handout takes the file back.
6. Existence must not leak: every refusal to read is one identical 404, and ids (128 random bits) cannot be guessed.
7. Disk and memory must not be exhausted: per-file, per-table and whole-server byte caps; per-address limits on uploads and reads; uploads read at once capped per address, per table and on the server, each with a deadline and a minimum rate; partial files and orphaned folders cleared.
8. Another site must not upload or read with a visitor's session: the token is in a header (not a cookie, not a URL), so cross-site requests carry none, and uploads with a foreign `Origin` are refused.
9. Tokens are compared in constant time and only seated, let-in members count.
10. Not covered: a malformed image that exploits the browser's own decoder, a player who saves a picture they were shown, and per-address limits when `TRUST_PROXY` is set wrongly for the host (see Address above). Anyone can host a table and so become a DM; uploads are bounded, not prevented. Many addresses together can still take the 8 server-wide upload places, each for at most the deadline.

## Model packs (#1841; `docs/specs/model-packs.md`, stage M3a)

A DM's own 3D models, kept for the creatures on the table and the things on its map only. The zip never comes here: the DM's browser holds the pack and sends a **list** (the pack's `models.json` with each file's SHA-256 in it)
and the **files** (GLB) it needs. The socket frame that tells a browser which models its view holds, and the client, are M3b; this is the HTTP side.

| Request | Who | Answer |
|---|---|---|
| `PUT /modelpack/<code>`, body = the list as JSON (`application/json`, 256 KB at most) | the DM, with the table open (a live seat), from this site | `200 {named, held, missing, dropped}` (`dropped`: files the new list no longer names, removed); `422 {error, problems}` the list is refused by `lintManifest`, in its sentences; `413`, `415`, `429`; `403` anyone else, or no live seat |
| `PUT /modelpack/<code>/<sha256>`, body = the raw GLB (`model/gltf-binary` or `application/octet-stream`) | the DM, as above | `201 {sha, bytes}` (`200 {held: true}` when the server holds it already: the body is not read); `409` the stored list does not name that hash; `422` the bytes do not hash to the name, or `lintGlb` refuses them (`{error, problems}`); `413` a file, a table or the count is over its limit; `507` the server is full; `408`, `429` |
| `GET /modelpack/<code>` | the DM, with the table open | `200 {manifest, held, missing, usage, limits}`. Anyone else: the one 404 |
| `DELETE /modelpack/<code>` | the DM, as above | `204`, the whole pack (the folder); `404` when there is none. A single file is not deleted: a new list drops the files it no longer names |
| `GET` / `HEAD /modelpack/<code>/<sha256>` | the DM: any file the server holds. A player: only a file in the **sheet** (`sheetOf`, rules `modelpack.js`) of their own view (a model of a creature they are sent, and the rig it shares), worked out on the server once per change of the table and list | `200` the bytes, `model/gltf-binary`, `nosniff`, `cross-origin-resource-policy: same-origin`, the sandbox CSP, `private, max-age=31536000, immutable` |

- **Where.** `DATA_DIR/<code>.models/manifest.json` and `<sha256>.glb`, beside the table's save: archiving moves them with it, a table's deletion or a start with the table gone clears them, and at start anything the list does not name (a `.tmp`, a stray file, a damaged list) is removed. `backup.js` copies the list and leaves the `.glb` files out (the DM's pack is the original).
- **What is checked on every `PUT`.** The route is matched raw (a code of 6 letters, a hash of 64 lower-case hex digits; nothing is decoded). A file must be named by the stored list, fit the room (declared length first, then as it arrives), hash to its name and pass `lintGlb`; a list must pass `lintManifest`. A refusal stores nothing.
- **A player learns nothing.** A pending member is no member. Every refusal to read (no token, another table's token, no pack, a hash not held, a hash a player's view does not name, a malformed path) is the same 404, byte for byte, and the permission is worked out before the file is looked up, so a hidden file costs the server what a missing one costs. A player's `PUT`, `DELETE` and list are the same 403 and 404 whatever the table holds. What a sheet says of a creature is a function of what its viewer was sent: a standard monster's type is known to all, a homebrew monster's is the DM's alone (a player is sent no monster blocks), so a player's sheet never names a model by a type their own browser could not work out. `test/twin-modelpack.test.js` runs a hidden creature (alive, dead, gone; its own model, and one shared with a creature the party sees) through two worlds and asks both over HTTP.
- **The `models` frame.** `{t:"models", models:[{ref, scale, turn, height, clips, speeds, rig}], rigs:[ref], by:{<creature id>: <index>}, objects:{<object id>: <index>}}` is a member's own sheet (`sheetFor`, from their own view; the DM's is the view of everything). A model's line also has, only when the pack says so, `attacks` (weapon id to clip name or `{one, two, thrown}`; a player's has the rules' weapons and the party's own), `moves` (the index in `rigs` of a second file of clips, which a phone never asks for) and `phone: {attack}`; the pack's phone weapon is `items['*']` (#2208). A model's line also has its `stances` (`except` cut to the weapons `attacks` may name), and its `attacks` may have `'*'`, for an attack that names no weapon (#2212). `objects` is the things on the member's map that the list names (`byObjectName`, by the thing's name as that member was sent it, then `byObject`, by its kind; a line may name a model for each state): a thing not sent is not in it, and a thing whose name is not sent gets its kind's (#2213, `test/twin-doormodels.test.js`). It carries no `seq` (outside the numbering of updates, as `packs` and `modules` are) and is sent to a connection after the update that follows a change, only when it differs from what that connection was last sent; on sitting down, coming back, `sync` and being let in, after the whole view; and when the DM's `PUT` of the list or `DELETE` of the pack changes it (`tables.modelsChanged(code)`, called by the route). A table with no pack sends none, and a sheet with no model in it is the same as none: a frame is sent only when the sheet has a model, or once, empty, when it goes back to empty. It names no pack, no file, no count and no creature the member was not sent. `createTables({ modelHooks: { sheet(table, member), saved(code) } })` is how `index.js` gives the table the list it holds; a table made without them sends nothing. A throw in the sheet is logged and never stops an update being sent. `test/modelpack-frame.test.js` runs a hidden creature (alive, dead, gone; its own model, and one shared) through two worlds and asks that every player was sent the same bytes, with a control that fails when the per-view filter is out.
- **The saved table.** `export` carries `modelPack: {id, name, version, hash}` when the table has a pack (`hash` is the SHA-256 of the canonical list with its file hashes), and no files and no list; with none there is no key. `POST /table-import` accepts the key, keeps it when it has that shape and says it in its answer (`modelPack`); the game is untouched.

## Exporting a table

Tables live on one disk, so the DM can keep their own copy. **Export table** in the DM panel
sends `{t:"export"}`; the reply is `{t:"export", table:{code, exportedAt, state, assets, assetsSkipped, assetLimit}}` and the
browser saves it as `hextable-<code>-<yyyy-mm-dd>.json`. Only the DM gets it; a player (or
anyone not yet let in) is answered with an error. `state` is the whole game state, including
the dice seed, hidden creatures and the timeline, which is why it is DM only. It holds no
`members` and no tokens. `came`, when a hero has gained something here or came in a character file, holds what each arrived with and that file (the send-off
needs them after a move; opening the file reads them as untrusted and drops what is misshapen). `assets` is the table's files, `[{record, data}]` with `data` the file's
bytes in base64 and `record` as the store keeps it (`id, kind, mime, bytes, name, when`): the
files the game refers to first (handouts, level pictures), then the rest oldest first, up to
`assetLimit` bytes of files (24 MB, `EXPORT_ASSET_BYTES` in `handouts.js`; a table may keep 50 MB
but an export is one message). A file that would pass the limit is left out and its record is
listed in `assetsSkipped`, so nothing is dropped unseen; the client says how many in a toast.
A table has at most one export in progress or waiting to be read (`MAX_EXPORTS_WAITING` at once for the
whole server): an export asked for meanwhile is answered with `{t:"error", error}` ("An export of this table is
already being sent. Wait for it to arrive, then ask again." or, over the server's cap, "The server is sending other
tables' exports just now. Try again in a minute."), without `expired` and without closing the connection.
In solo play the same button saves the local state without
contacting a server, with the files kept in the tab.

### Opening a saved table (#1818)

`POST /table-import` opens an exported file as a NEW table (`table-import.js`; design and the order of checks in `docs/specs/dm-desks.md`, "Opening a saved table").
Body: the file itself, `Content-Type: application/json`, at most `LIMIT_IMPORT_BYTES` (64 MiB; the game inside it at most `LIMIT_IMPORT_STATE_BYTES`, 6 MiB). No seat is needed. The bytes are scanned before they are parsed (a bomb of empty lists, nesting or fields is refused without a parse: 1.2 million values, 400,000 fields, 48 deep) and the game is counted before it is tried (250 creatures a place, 500 in all, 40,000 tiles, 321 parked places, 1,000 lasting effects a place, 10,000 timeline entries); see the spec.
Headers: `X-Hextable-Desk` (the sender's desk key, if any: the table joins that desk, else a desk is made for it), `X-Hextable-Name` (the DM's name, URL-encoded), `X-Hextable-File`
(the file's name, URL-encoded, for the sentence "Opened from ..."). The key is a header, never a URL, and is not logged.

| status | meaning |
| --- | --- |
| 201 | `{ code, token, userId, name, deskKey?, from, savedOn, notice, notes: [sentence], left: [{ name, why }] }`. Sit down with `{t:"resume", code, token}`. `deskKey` only when a desk was made. |
| 400 | not a saved table (empty, not JSON, not the right shape, no dice) |
| 403 | a foreign `Origin`, or a desk key that is not recognised (counted as a failed `desk` message) |
| 404, 405, 415 | a path with more after it; not POST; not `application/json` |
| 408, 413, 429, 503 | the body too slow; too large (from Content-Length, and as the bytes come); the hosting budget (`LIMIT_HOSTS`), a desk's failures, or `LIMIT_IMPORTS_AT_ONCE` / `LIMIT_ADDRESS_IMPORTS_AT_ONCE` files being read; the server full |
| 422 | the file is refused with its reason in `error` (`reason: "newer"`: a state version or a part this server does not know); a pack, the world or the game failed its checks, or the game is too heavy (over the counts above, or one step of the trial over `IMPORT_STEP_MS`, 750 ms, or all of it over `IMPORT_TRIAL_MS`, 3 s) |
| 507 | no room for the table's pictures |

A refusal makes nothing. A picture that is too large, over the table's count or room, damaged or not a picture is left out and named in `left`, and the table is made. The new table has one
member (the sender, the DM), a new code, new tokens and a new dice key; nobody of the old table can use an old token at it.

## Undo

The DM can take back the last actions and take them again. Every action that
succeeds is recorded (by anyone, the monster AI included) except `claim` and
`release`, which are about who sits where, and letting players in. The history is
kept by `packages/rules/src/history.js` as reverse patches: undoing restores the
whole game exactly, the dice seed, the clock and the timeline entries included.

- `{t:"undo"}` / `{t:"redo"}` from the DM. Anyone else gets `Only the DM can undo.`
  (or redo); with nothing to take back, `Nothing to undo.`
- After one, every member is sent a whole view (`{t:"update",seq,state,events}`),
  built through the same view as every other update. The DM's events are
  `[{type:"undone"|"redone", label}]`. Players get the same event only if they could
  see the step: every creature it names is one they know of, and at least one of its
  events reached them. Otherwise their update has no events, and a player whose
  view the step did not change is sent nothing.
- After every recorded action, undo and redo, the DM's connections get
  `{t:"undoable", undo:[labels], redo:[labels], pins:{fight,rest}}`, newest first. Players never do.
- Redo does not re-roll: the seed comes back with everything else, so the same
  action gives the same result. A new action after an undo clears what could be redone.
- The history is saved beside the table: `DATA_DIR/<CODE>.undo.json` next to `<CODE>.json`,
  written in the same flush (and, like the table, when the server stops), only when it has
  changed. It is loaded with the table, so Undo still works after a restart. It is the DM's
  alone: never sent to a player, never in an export. It is held to the same limits as a live
  one (the last 30 steps, 8 MB), also when loaded.
- The file records the table's `seq`, which moves with every change to the game. A history is
  used only if its `seq` matches the table file and the table needed no migration; otherwise
  (the server stopped between the two writes, say) it is dropped, because its patches would not
  fit that state. A history file that is missing, cut off, not JSON or not in the exact shape
  `history.js` writes is ignored with a line in the log, and the table loads with an empty history.

### Rewind: the start of the fight, the last rest

Thirty steps do not reach back to the start of a fight. So the history also keeps two **pins**,
whole copies of the game (`docs/specs/table-ui.md`, Decision 1):

- the **fight pin**, the game as it was just before an action that started a fight (an
  `encounterStart` event: `startEncounter`, or a move, attack or spell that began one);
- the **rest pin**, the game just after a `rest` or `shortRest`. A rest drops the fight pin;
  `loadMap` drops both. Undo and redo leave the pins alone.

`{t:"rewind",to:"fight"|"rest"}` from the DM puts the game back as it was at that pin, as one
step that Undo takes back (and Redo does again, exactly). Anyone else gets `Only the DM can
rewind.`; with no such pin, `No fight to go back to.` or `No rest to go back to.` Kept from now,
not from the pin: the **dice stream** (so the fight fought again rolls new dice; the dice are a
stream in the game state, so replaying actions from any saved state still gives exactly the same
results), the id counter `seq` (so the new fight has a new id), the timeline (the lost fight stays
in the record) and who holds which character. Everyone is sent a whole view; the DM's event is
`{type:"rewound",to,label}`, players' is `{type:"rewound",to}`. `undoable` carries
`pins:{fight,rest}`, booleans, for the DM's buttons. Pins are saved in the history file (`v: 2`; a
file from before pins, `v: 1`, loads with none), count in its 8 MB, and are never trimmed to make
room: undo steps go first.

## Rewards at the end of a fight

Nothing here is a server message: it is all the `conclusion` action and the state (rules
`rewards.js`, `docs/specs/table-ui.md`, Decision 4). A fight won or ended by the DM leaves
`state.conclusion` (table setting `conclusion`: `dm` reviews first, `auto` publishes at once, `off`
makes none; `xpShare`: `split` or `full`). The DM's view holds it all; a player's holds
`{id, fight, pending: true}` until the DM publishes, then the published card: the foes the party
knew of (no XP each, no total), each character's share, the bonus lines with reasons and the loot.
The DM's events `conclusionReady` and `conclusionEdited` are never sent to players; `conclusion`
(shaped like the card), `xp`, `levelReady`, `gear` (for their own creatures, with `why`) and
`conclusionSkipped` are.

## The timeline cap

`state.timeline` is the table's record of events. Every `chronicle` entry is kept forever; of all
other entries only the newest `TIMELINE_CAP` (default 5000) are kept, and the oldest beyond that are
dropped. This is done here, right after a successful undoable action and before it is recorded for
undo, and not inside `apply()`, which stays pure and independent of any setting. The undo step keeps
what was dropped, so undoing it restores the timeline exactly (after an undo the table may sit a few
entries over the cap until the next action). `claim` and `release` are not capped; the next recorded
action does it. A table saved with a longer timeline is cut when it is loaded, and then its saved undo
history is not used. The solo transport in the browser applies the same cap. See
`packages/rules/src/timeline.js`.

## Hosting

The server needs a host that runs a long-lived Node process, allows
WebSockets, and gives it a disk that survives restarts for `DATA_DIR`. The
`Dockerfile` in the repo root builds a ready-to-run image.

### Docker

```
docker build -t hextable .
docker run -p 8080:8080 -v hextable-data:/data hextable
```

- The image holds the built game, the rules and the server only: no `docs/`, `reference/`, tests,
  scripts or `.github` (`.dockerignore` lets in just what the `Dockerfile` copies).
- The server runs as the `node` user (uid 1000), not as root. The container starts as root for a
  moment: `docker-entrypoint.mjs` gives `DATA_DIR` (default `/data`) and everything in it to `node`,
  then drops root with `setuid` before the server starts. That is what lets a volume that arrives
  root-owned, or files an older image saved as root, work without any setting. Started as another
  user already (`docker run --user 1000:1000`), it changes nothing; then the folder must already be
  writable for that user.
- If the entrypoint cannot change the ownership (a volume that refuses `chown`) it says so on stderr
  and keeps running as root so tables are still saved; fix the volume and restart.
- At start the server writes and removes a small file in `DATA_DIR`. If that fails it prints
  `DATA_DIR ... is not writable` and exits with code 1 rather than run without saving tables.

### Railway

Add a volume to the service and mount it at `/data` (the image's `DATA_DIR`). Railway mounts volumes
as root (its docs suggest `RAILWAY_RUN_UID=0` for images that run as a non-root user). This image does
not need it: it starts as root, the entrypoint fixes the ownership and drops to `node`. Leave
`RAILWAY_RUN_UID` unset; if it is set to `0` the service still works, since the process then also
starts as root and drops the same way. Never mount the volume anywhere but `DATA_DIR`, or set
`DATA_DIR` to the mount path. After a deploy, the log should show `Hextable table server at ...` and no
`entrypoint:` warning.

### Steps for the owner (Railway, no engineering needed)

**1. Check that the visitor addresses are right (`TRUST_PROXY`).** The game limits how much one visitor can do, by address. If the setting is wrong,
every visitor looks like the same one and they share the limits.
1. In Railway open your project, click the Hextable service, then **Variables**. Look for `TRUST_PROXY`.
2. Open `https://<your site>/api/health` in a browser (your site is the address you use to play).
3. Find `"proxy"`. Its `note` line tells you what to do. `address` should be your own public address (search "what is my IP" to compare).
4. If the note says to set `TRUST_PROXY`, add the variable `TRUST_PROXY` with the value `1` in **Variables**, let Railway redeploy, and look again.
   If `address` is still not yours, tell whoever helps you with the game; the section "Address" above explains the other setting.

**2. Turn on Railway's own volume backups (recommended).** Railway allows one volume per service, so the tables' volume cannot be given a
second volume for backups. Railway backs the volume up itself ([Railway docs: Volume Backups](https://docs.railway.com/volumes/backups)):
1. Click the Hextable service, then **Settings**, then the **Backups** tab.
2. Pick a schedule. Railway offers Daily (a backup every 24 hours, kept 6 days), Weekly (every 7 days, kept 27 days) and Monthly (every 30 days,
   kept 89 days), and you can switch on more than one. Daily plus weekly is a good start. (Wording from the docs as read on 2026-11-21; Railway may change it.)
3. To go back to one: in the same tab find the backup by its date and start the restore. Railway mounts a copy of that backup as a new volume
   and shows the change on the project canvas; press **Deploy** to apply it. The old volume stays in the project, unmounted, until you remove it.
   Backups live with the volume: wiping the volume deletes its backups too, and a backup can only be restored inside the same project and environment.

**3. The server's own backup folder (`BACKUP_DIR`, optional).** The server can also copy its tables into a folder every night (see "Backups" above).
On Railway that folder is on the same volume as the tables (there is only one), so it protects you from a table that was damaged or changed by mistake,
but **not from losing the volume**: the folder goes with it. Only Railway's backups (step 2) do that. If you want it anyway:
1. Add the variable `BACKUP_DIR` with the value `/data/backups` (a folder inside the volume; the server leaves it out of its own copies). Railway redeploys.
2. The next night, look in the service **Logs** for a line starting `backup hextable-backup-`, or `Backup failed` and the reason. At start the log also says if
   `BACKUP_DIR` is on the same disk as the tables.
3. To download one, install the Railway command line (railway.com/docs/cli), run `railway login` and `railway link`, and register an SSH key with Railway (the
   first `railway ssh` offers to do it; [Railway docs: SSH](https://docs.railway.com/cli/ssh)). Then use `scp`, which Railway's SSH supports, as in its docs:
   `scp myapp.up.railway.app@ssh.railway.com:/data/backups/<folder>/<file> ./` for a file, or add `-r` for a folder (add `-s` on an OpenSSH older than 9.0).
   The part before the `@` is your service's domain (`myapp.up.railway.app` here is a stand-in for yours), or the service instance id if it has no domain.
   The simpler route is `railway volume browse` (Railway docs: Volumes), which lets you look through the volume's files from the command line.
   If a step does not match what you see, stop and ask.
4. `RAILWAY_RUN_UID` stays unset (see above); the image handles the volume's ownership itself.

**Restoring from a `BACKUP_DIR` copy** (ask for help; do not try it alone). You cannot `railway ssh` into a stopped service, so the work is done on the running one
and the new tables must not be mixed with the current ones. Outline: with the game closed to players, move everything now in `/data` (except the `backups` folder) into
a new folder such as `/data/before-restore` rather than copying over it, check that the volume has room for the backup as well (`df -h /data`), then copy the chosen
backup folder's contents into `/data`, and redeploy. The `before-restore` folder keeps the old tables until you are sure. If you have to do it a second time, leave
`before-restore` where it is and use a new name (`before-restore-2`); never move a `before-restore` folder into another.

### How deploys are verified (review R1, #617)

- **Before a merge.** The `Docker` workflow (`.github/workflows/docker.yml`) runs on every pull request and push to `main`. It builds the
  image (with `--build-arg GITHUB_SHA=<head>` so `dist/build.json` names the commit), starts it with an empty data volume and runs
  `scripts/ci/check-image.mjs`: `/api/ping`, `/build.json` (its commit must be the head sha), `/` and its script, and a WebSocket to `/ws`
  that hosts a table and gets the answer to one action. It then requires a container log with no error and a table saved to the
  volume after a clean stop. `packages/server/test/docker.test.js` also walks every relative import from `docker-entrypoint.mjs` and requires
  the run-time stage to copy each file; a server that imports from a folder the stage leaves out fails there, not on Railway.
- **After a merge.** The `Live check` workflow (`.github/workflows/live-check.yml`, every 30 minutes and on demand) reads the head of
  `main` and `/build.json` on Railway (`https://hextable-production.up.railway.app`) and GitHub Pages (`https://imburk.github.io/hextable`).
  When main's head is over 20 minutes old and a site reports another commit, it opens the issue **Live site is not the merged version**
  (or comments on the open one) with both shas, and closes it when they match again. `DRY_RUN=1 node scripts/ci/live-check.mjs` shows
  what it would do. It checks the commit only: not the volume on the live service (DEBT T3b, T15). `TRUST_PROXY` is checked by hand through `/api/health` (see the owner's steps above).

### Deleting a table's homebrew (the operator)

Run on the server's own disk; there is no route and no message for it.

```
node scripts/ops.mjs packs list <table code> [--data DIR]
node scripts/ops.mjs packs delete <table code> [<pack id>] [--data DIR]
```

`DIR` defaults to `DATA_DIR`, else `./data`. `delete` writes `<code>.takedown.json` beside the table's save; a running server does it within
a few seconds (`OPS_CHECK_MS`, 5000), a stopped one when it next starts, an archived table being brought back for it. It is not blocked by
what is in use: creatures made from a pack keep their own copies. The packs leave the table's record, `state.packs`, the module copies that
carried them (also a pack the table had already removed, which `list` shows as only in a module's copy), the undo history and the journals
whose snapshot held them, and the DM and the players then at the table are told in words. A request that is not one, or names a table that
is not there, is set aside as `<code>.takedown.bad.json` with one log line. A saved table whose encounter rows or maps still name what is
gone opens, and says what is missing. **Older backups (`BACKUP_DIR`, the
host's volume backups) and crash bundles are not searched**: remove them yourself if the request needs it. The image holds the script:
run it in the container, where `DATA_DIR` is already set.

## Known limits

- Players are sent a view of the game, not the game: no dice seed, and other
  creatures only as name, position and a health word. Creatures the DM marks
  hidden are not sent at all until the party finds them. Players still see
  the whole map and every creature that is not hidden. See `docs/specs/hidden-information.md`.
- The dice of a hosted table come from a 256-bit key the server makes with
  `randomBytes` (ChaCha20, `rules/src/rng.js`), so they cannot be worked out from
  the rolls players see. A table saved with the older 32-bit seed is given a key
  once, when the server loads it, and its undo history is dropped. The DM's view,
  the export and the undo file hold the key; nothing sent to a player does.
- Anyone with a table code can ask to join, and the DM decides. There are no
  accounts or passwords.
- The DM's browser runs the monster AI, so monsters wait while the DM is away.
