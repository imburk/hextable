// Tables: who is sitting at which game, and what each of them is told.
//
// No network code here. A connection is anything with send(object); the HTTP
// and WebSocket layer in index.js supplies real ones and the tests supply fakes.
//
//   const tables = createTables({ load, save });
//   const session = tables.connect(conn);     // one per connection
//   session.receive(message);                 // a parsed client message
//   session.disconnect();
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { createDiceClock } from "./diceclock.js";
// What reads content for a table (the engine, the views, the history's labels, migration) is imported under a raw_ name and
// called only inside the "scoped engine" block of createTables, which lends the table's homebrew to every call.
import { ACTION_TYPES, apply as rawApply, ownerOf, recall as rawRecall } from "../../rules/src/engine.js";
import { diff, snapshot } from "../../rules/src/patch.js";
import { createHistory, describeStep as rawDescribeStep, mark, undoable } from "../../rules/src/history.js";
import { capTimeline, TIMELINE_CAP } from "../../rules/src/timeline.js";
import { migrate as rawMigrate, VERSION } from "../../rules/src/migrate.js";
import { isKeyed, keyedRng } from "../../rules/src/rng.js";
import { newGame } from "../../rules/src/scenario.js";
import { forViewer as rawForViewer, playerView as rawPlayerView, view as rawView, viewEvents as rawViewEvents, viewOwn as rawViewOwn } from "../../rules/src/view.js";
import { CARRY_KINDS, characterFile, characterFileText, entryHash, HOMEBREW_CARRY, parseCharacterFile } from "../../rules/src/characterfile.js";
import { compat, gainedSince, gateBundle, guestPacks, leavingCopy, namedBy, playingCopy, spellsLearned, standInsMade, takeTicks } from "../../rules/src/compat.js";
import { madeByStranger, mastersIn, madeOf } from "../../rules/src/homebrew.js";
import { classesOf, levelOf, validate } from "../../rules/src/derive.js";
import { charactersRule } from "../../rules/src/engine/characters.js";
import { pack as SRD } from "../../rules/src/content/srd52/pack.js";
import { addCarried, forPlayers as packFilteredCopy, packForPlayer, packsMatch, PLAYER_PACK_KINDS, addGuests, cleanPacks, entryIds, shadowGuests, usesIn, vetAdd, vetCarried, vetPacks, vetUpdate, GUEST_LIMITS } from "../../rules/src/content/packs.js";
import { installed, overlayOf, PackError, using, usingBeside } from "../../rules/src/content/registry.js";
import { CONTENT } from "../../rules/src/content/index.js";
import { HOMEBREW_LIMITS, nameKey } from "../../rules/src/content/schema.js";
import { assetRefs } from "../../rules/src/handouts.js";
import { exportFirst, fillMap, indexOf, nodeMapOf, loadWorld, picturesShown, storedWorld, WORLD_LIMITS, worldPictures, worldSummary } from "../../rules/src/worldpack.js";
import { atlasFor, atlasJoin, budget, canonical, fileCode, fillStage, lintAdventure, moduleRecord, packVersionNotes, rebase, rebaseOnto, refusal, rewriteAssets, tableFills } from "../../rules/src/adventure.js";
import { diffMap, lintMap, MAP_LIMITS, mapDeltaShape, migrateMap } from "../../rules/src/map.js";
import { isFolded, unfold, ROAD, TRAVEL_LIMITS } from "../../rules/src/places.js";
import { SIZES } from "../../rules/src/content/sizes.js";
import { LIMIT_MESSAGE } from "./limits.js";
import { cleanLabel, dropDangling, picturesNamed, readPictures, rewriteIds, sentences, waitingFor, weigh, withoutPictures, worldPack } from "./table-import.js";

// A table's world as the server writes it beside the state: { id, version, hash, data, assets }, `data` the pack with its
// pictures' bytes taken out (they are in the asset store) and `assets` the store's ids by the pack's picture keys.
const isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const worldRecord = (w) => isRecord(w) && typeof w.id === "string" && Number.isInteger(w.version) && typeof w.hash === "string" && isRecord(w.data)
  && isRecord(w.data.world) && Array.isArray(w.data.nodes) && (w.data.maps === undefined || isRecord(w.data.maps)) && (w.assets === undefined || isRecord(w.assets));
const WORLD_PROBLEMS_SHOWN = 20;
// A world pack's pictures (docs/specs/travel.md, Decision 2, "assets ... uploaded into the table's asset store on import"), for
// createTables' `importAssets`, `dropAssets` and `hasAsset`, over a store made by assets.js (`store()` gives it). Each picture is put in the
// store as an upload is, by its bytes and under the same limits; a picture the table's last world had, byte for byte, is used
// again rather than kept twice. All or nothing: if one is refused, those this call stored are removed and the store's sentence is
// given. Returns { ok: true, assets: { [pack key]: { id, hash } }, added: [ids stored now] } or { ok: false, error }.
export function worldAssets(store) {
  return {
    importAssets(code, list, previous) {
      const assets = store(), have = new Map();
      for (const a of Object.values(previous ?? {})) if (typeof a?.id === "string" && typeof a.hash === "string" && assets.get(code, a.id)) have.set(a.hash, a.id);
      const out = {}, added = [];
      for (const { key, data, name } of list) {
        const bytes = Buffer.from(data, "base64"), hash = createHash("sha256").update(bytes).digest("hex");
        if (have.has(hash)) { out[key] = { id: have.get(hash), hash }; continue; }
        const r = assets.put(code, bytes, { name });
        if (!r.ok) { for (const id of added) assets.remove(code, id); return { ok: false, error: `Picture "${key}" could not be kept: ${r.error}` }; }
        added.push(r.record.id); have.set(hash, r.record.id); out[key] = { id: r.record.id, hash };
      }
      return { ok: true, assets: out, added };
    },
    hasAsset(code, id) { return !!store().get(code, id); },      // whether a table has a file of that id: a map drawn in the atlas (`atlasEdit`) names one
    dropAssets(code, ids) { const assets = store(); for (const id of ids) assets.remove(code, id); },
  };
}

// ---------- passes 1 to 4, on a module zip's bytes (adventure-http.js; here because only this file reads the rules: packs.test.js) ----------
// The wrapper's checks (pass 1, with its time limit; `readZip` is modulezip.js's readModuleZip), the manifest's budget before anything else is
// inflated, the data file against the size and fingerprint the manifest gives it (build notes A7: the import's own check), the budget and the
// linter over the whole module (passes 2 to 4, rules adventure.js), and the module's hash (Decision 4).
// `lend(fn)` runs fn with the packs of the table the module is for (`createTables().lendPacks`): a module may name what is in a pack it does not carry
// (Decision 3), so one that does not pass by itself is read again with them.
// -> { ok: true, unpacked, read, lint, hash } | { ok: false, problems }. Throws only for a fault of the server (no wrapper).
export async function prepareModule(bytes, { readZip, fileBytes, lend } = {}) {
  const sha256 = (b) => createHash("sha256").update(b).digest("hex");
  const checkManifest = (manifest) => budget({ manifest, data: {} });
  const read = await readZip(bytes, { sha256, checkManifest, ...(fileBytes && { limits: { fileBytes } }) });
  if (!read.ok) return { ok: false, problems: read.problems };
  const ref = read.manifest.data;
  if (isRecord(ref) && read.dataBytes) {
    if (Number.isInteger(ref.bytes) && ref.bytes !== read.dataBytes.length) return { ok: false, problems: [`adventure.json: The file in the zip is ${read.dataBytes.length} bytes, not the ${ref.bytes} that module.json names; the zip was changed or is damaged.`] };
    if (typeof ref.sha256 === "string" && ref.sha256 !== sha256(read.dataBytes)) return { ok: false, problems: ["adventure.json: The file in the zip is not the one module.json names (its fingerprint differs); the zip was changed or is damaged."] };
  }
  const unpacked = { manifest: read.manifest, data: read.data, found: read.found };
  // `atlas`: a table on this server joins a module's world to its atlas (`addModule`; adventure-module.md, A11), so the report does not name it as left out.
  let lint = lintAdventure(unpacked, { found: read.found, atlas: true });
  if (!lint.ok && lend) lint = lend(() => lintAdventure(unpacked, { found: read.found, atlas: true }));
  if (!lint.ok) return { ok: false, problems: refusal(lint) };
  return { ok: true, unpacked, read, lint, hash: `sha256:${sha256(canonical(unpacked))}` };
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // no 0/O or 1/I/L
const makeCode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const makeId = () => randomBytes(9).toString("base64url");
const makeSeatPart = () => Array.from({ length: 2 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const makeSeatSecret = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const makeToken = () => randomBytes(24).toString("base64url");
const cleanName = (name) => String(name ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 24) || "Adventurer";

// The engine's action names, for the crash reports (crashes.js), which may not read the engine themselves (packs.test.js).
export const KNOWN_ACTIONS = Object.freeze([...ACTION_TYPES, "setPacks", "worldIndex"]);
export const MAX_TABLES = 500;
export const MAX_MEMBERS = 12;
// A table nobody has touched for this long no longer counts against MAX_TABLES. It is kept, not
// deleted: the next person to resume it makes it count again.
export const IDLE_MS = 30 * 24 * 3600 * 1000;
// A table with nobody connected for this long is saved and dropped from memory (#662); the next join or resume loads it again.
export const EVICT_MS = 30 * 60 * 1000;
// A table that is not in memory and has been untouched this long is moved to the archive; joining its code brings it back.
export const ARCHIVE_MS = 90 * 24 * 3600 * 1000;
const EVICT_PER_SWEEP = 50;             // and at most this many leave memory in one sweep, so a restart's worth of idle tables does not hold the server
const ARCHIVE_PER_SWEEP = 5;            // one sweep moves at most this many, so it never holds the server for long
const ARCHIVE_RETRY_MS = 3600 * 1000;   // after a move that failed, not again for this long
const SAVE_STALE_MS = 3600 * 1000;      // sitting down only rewrites the file when its stamp is this old
// The most an action may weigh as JSON. Everyone is held to the small cap, except that the DM
// may send a whole map document with loadMap or mapEdit, which run to hundreds of kilobytes, and so do the actions
// that carry a place's map (docs/specs/travel.md, Decision 2; W2): a first visit (enter, leave, goTo with `stale: 'reset'`),
// a reset, and a battle place added at the table. So is `market`, whose document may carry pictures (docs/specs/shops.md, Decision 2; P4),
// and `water`, which names up to tides.js `MAX_CELLS` cells (#2253).
export const MAX_ACTION_BYTES = 4 * 1024;
// Message ids (#2278, R7): an `act` frame may carry `id`, beside the action and never in it. Its sender alone is answered `{t:'ack', re}`, or the error
// frame with `re` and `code`. The id goes no further than this answer: not to the engine, the save, the journal or another member.
export const messageId = (v) => (v === undefined ? undefined : (typeof v === "string" && v.length > 0 && v.length <= 64) || (Number.isSafeInteger(v) && v >= 0) ? v : null);
// A character offered to a table (docs/specs/portable-characters.md, review points 1 and 8): the frame it travels in, one offer a member in this long, and
// how many offers a table holds unanswered at once (each is up to 192 KB, saved with the table).
export const OFFER_FRAME_BYTES = HOMEBREW_CARRY.fileBytes + 4096;
export const OFFER_GAP_MS = 10_000;
export const OFFERS_HELD = 3;
// Other servers' keys a DM may trust for one table (portable-characters.md, Decision 4).
export const TRUSTED_MOST = 32;
// Table exports in progress or waiting for their DM to read them, over the whole server (#1426, T179). An export is one frame of up to about
// 40 MB that waits whole in the server's memory (ws.js `MAX_BACKLOG`); a table has at most one, and this many tables at once.
export const MAX_EXPORTS_WAITING = 4;
// How long an export may wait for its connection to take it. A peer that never reads would hold a place for as long as it stays connected,
// and a few of them the whole server's: past this the connection is closed (ws.js, as for a backlog) and the place is free.
export const EXPORT_DRAIN_MS = 120 * 1000;
export const EXPORT_TABLE_BUSY = "An export of this table is already being sent. Wait for it to arrive, then ask again.";
export const EXPORT_SERVER_BUSY = "The server is sending other tables' exports just now. Try again in a minute.";
// Opening a saved table (table-import.js): the try on a copy of its game (views and a few actions) must take less than this, or the game is too heavy to carry
// beside other tables and the file is refused.
export const IMPORT_TRIAL_MS = 3000;
// ... and no single step of it (a migration, a view, one action) may take more than this, or every table would feel that step each time it happens: the file is refused.
export const IMPORT_STEP_MS = 750;
export const MAX_MAP_ACTION_BYTES = 1024 * 1024;
// Lines of a scene's transcript (`say`) one member may send in a minute. The engine caps a line's
// length and a scene's number of lines; this keeps one member from filling the record for everyone.
export const MAX_SAYS_PER_MINUTE = 30;
// A member's pings (`ping`) are at least this far apart, in milliseconds.
export const PING_GAP_MS = 1000;
// The most entries one fight's record is sent with ({t:"history",fight}).
export const FIGHT_ENTRIES = 500;
export const MAP_ACTIONS = new Set(["loadMap", "mapEdit", "enter", "leave", "goTo", "resetPlace", "nodeAdd", "market", "journeyFight", "water"]);
// A `pack` message carries one homebrew pack, at most this many bytes of JSON (HOMEBREW_LIMITS.packBytes); the frame it
// travels in is that plus an envelope. A string pack is measured before it is parsed; index.js measures the frame before it parses it.
export const MAX_PACK_BYTES = HOMEBREW_LIMITS.packBytes;
// A pack sent as JSON text is escaped once more inside the message, which at most doubles it (a quote or a backslash becomes two
// characters), so the text is read only up to twice the pack limit; the rules' own budget then bounds the pack itself at
// MAX_PACK_BYTES of canonical JSON, whatever form it came in. The frame it travels in is held to the DM's frame limit (index.js).
export const MAX_PACK_TEXT_BYTES = 2 * MAX_PACK_BYTES;
// A `world` message carries the DM's world pack (docs/specs/travel.md, Decision 2): at most WORLD_LIMITS.bytes (4 MB) of
// JSON, pictures included, checked by the rules' budget; the frame it travels in is that and an envelope (index.js).
export const MAX_WORLD_BYTES = WORLD_LIMITS.bytes;
export const WORLD_FRAME_BYTES = MAX_WORLD_BYTES + 64 * 1024;
export { cleanPacks as sanitizePacks, usesIn, vetPacks };
export { PLAYER_PACK_KINDS, packForPlayer };
const PACK_PROBLEMS_SHOWN = 20;

// The DM's switches (docs/specs/homebrew.md, Decision 3 "Operator controls", B15). A pack with `enabled: false` on its record, and every
// pack of a table with `homebrew: false`, is absent to the engine: not in the overlay, not in `state.packs`, not sent to a player. Only
// `false` means off, so a table saved before the flags reads as on.
const packOn = (p) => p.enabled !== false;
const inUsePacks = (t) => (t.homebrew === false ? [] : (t.packs ?? []).filter(packOn));
// The send-off (stage P9): how long the DM has to change the ticks before the table's rule stands.
export const TAKE_WAIT_MS = 60_000;
// The list holds the table's own packs and, marked `guest`, the homebrew the DM allowed from characters (packs.js, the guest store). `state.packs` names the
// table's own only: a guest pack may have the id of one of them.
const ownPacks = (list) => list.filter((p) => !p.guest);
const named = (list) => ownPacks(list).map(({ id, version, hash }) => ({ id, version, hash }));
// Where the game still uses a pack: a guest pack by its entries, a table's own by its ids' prefix, less the guest entries that share it.
function usedBy(t, pack) {
  const ids = new Set(pack.guest ? entryIds(pack.data) : t.packs.filter((p) => p.guest).flatMap((p) => entryIds(p.data)));
  return usesIn(t.state, (x) => (pack.guest ? ids.has(x) : x.startsWith(`hb-${pack.id}-`) && !ids.has(x)));
}
// Every monster of the guest store is a character's companion: who the masters of each are is in the game state (homebrew.js `mastersIn`).
const guestMonsters = (packs) => (packs ?? []).flatMap((p) => (p.guest ? (p.data?.monsters ?? []).map((e) => e.id) : []));
const switched = (p, on) => { const { enabled, ...rest } = p; return on ? rest : { ...rest, enabled: false }; };
// The stored packs of a file, checked by the rules as uploaded ones are: the switch is set aside while they are checked and put back on
// those that pass (the rules know a record of four fields).
function cleanStored(records) {
  if (!Array.isArray(records)) return cleanPacks(records);
  const off = new Set();
  const key = (p) => `${!!p.guest} ${p.id}`;
  const s = cleanPacks(records.map((p) => {
    if (!p || typeof p !== "object" || Array.isArray(p) || !Object.hasOwn(p, "enabled")) return p;
    const rest = switched(p, true);
    if (p.enabled === false) off.add(key(rest));
    return rest;
  }));
  return { ...s, packs: s.packs.map((p) => (off.has(key(p)) ? switched(p, false) : p)) };
}
// The objects of a homebrew kind that no pack at hand holds are taken off a map, with the links that led to them. Called with the packs lent.
function leaveOffObjects(map, gone) {
  if (!Array.isArray(map?.objects)) return;
  const off = new Set();
  map.objects = map.objects.filter((o) => {
    if (typeof o?.def !== "string" || !o.def.startsWith("hb-") || Object.hasOwn(CONTENT.objects, o.def)) return true;
    gone.add(o.def); off.add(o.id);
    return false;
  });
  if (off.size) for (const o of map.objects) if (Array.isArray(o?.links)) o.links = o.links.filter((l) => !off.has(l?.object));
}
// What the operator's delete (scripts/ops.mjs) is said to have taken, in words: "2 spells and 1 monster".
const LOST_WORDS = { spells: ["spell", "spells"], monsters: ["monster", "monsters"], items: ["item", "items"], feats: ["feat", "feats"], weapons: ["weapon", "weapons"], armour: ["piece of armour", "pieces of armour"], objects: ["object", "objects"], subclasses: ["subclass", "subclasses"], species: ["species", "species"] };
function takenWords(packs, kinds) {
  const counts = kinds.map((k) => [k, packs.reduce((n, p) => n + (Array.isArray(p.data?.[k]) ? p.data[k].length : 0), 0)]).filter(([, n]) => n);
  const held = counts.map(([k, n]) => `${n} ${LOST_WORDS[k][n === 1 ? 0 : 1]}`);
  const list = held.length > 1 ? `${held.slice(0, -1).join(", ")} and ${held.at(-1)}` : held[0];
  return `The host removed ${packs.length === 1 ? "a homebrew pack" : `${packs.length} homebrew packs`}${list ? ` (${list})` : ""}. Creatures made from ${packs.length === 1 ? "it" : "them"} keep their own copies.`;
}

// The failure budgets of the desk messages and of `resume` (limits.js): `blocked(kind, addr)` asks, `failed(kind, addr)` records a refusal.
const NO_BUDGET = { blocked: () => false, failed() {} };
// What a refused desk message says. One sentence for every way `open` or `claim` can be refused (a key that is wrong, a code that is not
// there, a code another desk owns, a token that is not the DM's), so a refusal never says which of them it was.
export const DESK_REFUSED = "That desk key is not recognised.";
export const OPEN_REFUSED = "That table is not on this desk.";
export const CLAIM_REFUSED = "That table could not be claimed.";
export const PAIR_REFUSED = "That pairing code did not work.";
export const PAIR_ASK_REFUSED = "A pairing code could not be made.";
export const RESCUE_REFUSED = "That is not available here.";
export const RESEAT_REFUSED = "That seat code did not work.";
export const SEAT_MOVED = "Your seat was moved to another device.";
export const SIGNOUT_FAILED = "Signing out other devices did not finish. Try again.";
export const DEVICE_REFUSED = "That device could not be removed.";
export const SIGNED_OUT = "This device was signed out of the desk.";
export const RESEAT_TTL_MS = 24 * 60 * 60 * 1000;      // a reseat code is good for a day, once
const RESEAT_CODE = /^[A-HJKMNP-Z2-9]{10}$/;          // a member part of two characters (not a secret: it says which member's code is meant) and a secret of eight, of the table-code alphabet
const RESEAT_PART = /^[A-HJKMNP-Z2-9]{2}$/;
const isHex64 = (h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);
const seatHash = (salt, code) => createHash("sha256").update(String(salt)).update(":").update(String(code)).digest();
export const DESKS_OFF = "DM desks are not available on this server.";
const digest = (s) => createHash("sha256").update(String(s)).digest();
// Seat tokens (#1392). A member's token is a secret only its holder keeps: the table holds `tokenHashes`, the SHA-256 of each token that
// seats the member (64 hex characters), and that is all a save holds. The token itself is random (192 bits), so a plain hash is enough.
// While the server runs it also remembers the token it last made for a member or was last shown, as a property of the member that is not
// enumerable, so it is in no JSON written anywhere (the save, an export, a crash bundle); it is what `welcome` sends. A player has one
// token. A DM has one too, unless `open` had to seat a device when the server did not hold the token (the table was read from its
// save and nobody had resumed yet): the device is then given a token of its own and the others keep working, up to
// TOKEN_HASHES_MAX of them, the one unused longest going first. A sign-out or a reseat replaces them all.
export const TOKEN_HASHES_MAX = 8;
export const tokenHash = (token) => digest(token).toString("hex");
const hashesOf = (m) => (Array.isArray(m?.tokenHashes) ? m.tokenHashes : []);
const remember = (m, token) => { Object.defineProperty(m, "token", { value: token, writable: true, configurable: true, enumerable: false }); };
// This token and no other seats the member from now on.
const setToken = (m, token) => { m.tokenHashes = [tokenHash(token)]; remember(m, token); return m; };
// One more token seats the member; the others still do.
const addToken = (m, token) => { m.tokenHashes = [...hashesOf(m), tokenHash(token)].slice(-TOKEN_HASHES_MAX); remember(m, token); };
// A member as a save holds it, made ready for use: a save from before #1392 holds the token itself, which is hashed here, once, and
// not kept. True when the save held a token and should be written again without it.
function readToken(m) {
  const clear = typeof m.token === "string" && m.token ? m.token : null, had = Object.hasOwn(m, "token");
  delete m.token;
  const kept = hashesOf(m).filter(isHex64);
  if (clear !== null && !kept.includes(tokenHash(clear))) kept.push(tokenHash(clear));
  m.tokenHashes = kept.slice(-TOKEN_HASHES_MAX);
  if (clear !== null) remember(m, clear);
  return had;
}
// The action journal (journal.js, #659) is told of every accepted action; with none given the calls do nothing.
const NO_JOURNAL = { setCap() {}, before: () => null, accepted() {}, restored() {}, reset() {}, close() {} };
// Lazy loading (#662): with `index` (a function giving [{ code, active }], from the files' timestamps) and `loadOne(code)` the tables are
// not read at start; only the index is kept, and a table is read on the first join, resume or file request for its code. `flushNow(code)`
// writes a table's save and undo history now and returns false if it could not: eviction needs it, and without it nothing is evicted.
// `writeNow(t)` writes a table's save at once and answers whether it is on disk (the send-off hands a file out only then). `archive(code)` and `restore(code)` move a table's files away and back (store.js) and return whether they did. `sweep()` does the
// evicting and archiving; the server calls it once a minute.
export function createTables({ load = () => [], save = () => {}, loadHistory = () => null, timelineCap = TIMELINE_CAP, seed, key, now = Date.now, idleMs = IDLE_MS, evictMs = EVICT_MS, archiveMs = ARCHIVE_MS, index = null, loadOne = null, archived = () => [], archive = null, restore = null, flushNow = null, writeNow = null, exportAssets = () => ({ assets: [], skipped: [], limit: 0 }), exportDrainMs = EXPORT_DRAIN_MS, allowPack = () => true, allowPackData = () => true, importAssets = null, dropAssets = () => {}, hasAsset = null, moduleFiles = null, moduleAssets = null, desks = null, budget = NO_BUDGET, journal = NO_JOURNAL, takedowns = null, crashes = null, crashTest = null, importBudgetMs = IMPORT_TRIAL_MS, importStepMs = IMPORT_STEP_MS, modelHooks = null, records = null, setTimer, clearTimer } = {}) {
  journal.setCap(timelineCap);          // one source of truth: the journal writes the cap this table applies into every file's header
  // A server makes its own seeds and dice keys. Tests that give a seed get the dice that seed
  // rolls (an integer rng, as before version 16) unless they also give a key.
  key ??= seed ? () => null : () => randomBytes(32).toString("hex");
  seed ??= () => randomInt(1e9);
  // code -> { code, state, packs: [{ id, version, hash, data }], members: [{ id, tokenHashes, name, role, approved }] }
  const tables = new Map();

  // Counters kept for this process (never saved): engine exceptions and refusals, by action type. An exception is the engine
  // throwing where it should have refused: a malformed message or a bug. Each one is logged once as a single JSON line with the
  // table code, the action type, the sender's role and the stack, and nothing the player sent (no payload, text or names).
  const crashCount = { total: 0, byType: new Map() }, refusalCount = { total: 0, byType: new Map() };
  const typeKey = (type) => (typeof type === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(type) ? type : "?");
  const bump = (c, type) => {
    c.total++;
    let k = typeKey(type);
    if (!c.byType.has(k) && c.byType.size >= 200) k = "other";      // the table of types stays small however many names are sent
    c.byType.set(k, (c.byType.get(k) ?? 0) + 1);
  };
  // `more` is what the crash bundle needs (crashes.js, #689): { table, me, action }. The bundle's name goes in the log line; a bundle that
  // cannot be written never changes what the player is answered or whether the game is put back.
  // /api/health shows the types, so only a type the engine knows is named there: whatever else a client sent counts as "?".
  const KNOWN = new Set([...ACTION_TYPES, "setPacks", "worldIndex"]);
  const crashed = (code, type, role, err, more = null) => {
    bump(crashCount, KNOWN.has(type) ? type : "?");
    let bundle = null;
    if (crashes && more?.table) {
      try { bundle = crashes.engineCrash({ table: more.table, role, uid: more.me?.id ?? null, action: more.action ?? { type }, err, journal: journal.position?.(code) ?? null }); }
      catch (e) { try { console.error(`crashes: could not record the crash (${String(e?.message ?? e).slice(0, 120)})`); } catch { /* a log that fails is not a reason to fail */ } }
    }
    console.error(JSON.stringify({ event: "engine-crash", at: new Date().toISOString(), table: String(code), action: typeKey(type), role: typeof role === "string" ? role.slice(0, 10) : null, ...(bundle && { bundle }), stack: String(err?.stack ?? err).slice(0, 4000) }));
  };
  const top = (c, n) => Object.fromEntries([...c.byType].sort((a, b) => b[1] - a[1]).slice(0, n));
  const stats = () => ({ crashes: crashCount.total, crashesByType: top(crashCount, 10), refusals: refusalCount.total, refusalsByType: top(refusalCount, 10) });

  // ===== scoped engine: the one place the engine, the views, history labels and migration are called =====
  // A table's homebrew is added to the content lookups for the length of one synchronous call (content/registry.js `using`).
  // Everything that reads content for a table goes through `engine`, which lends that table's overlay; a test fails if
  // this file calls any of them anywhere else. The overlay is built once per table and rebuilt only when its packs change
  // (the cache is keyed on ids and hashes). `using` is synchronous: nothing here is ever awaited inside it, and
  // `t.packs` is never changed while an overlay is installed (the pack handler runs outside `scoped`).
  const overlays = new WeakMap();       // table -> { sig, overlay, loaded: [pack], problems: [sentences] }
  const cacheOf = (t) => {
    const use = inUsePacks(t);
    const sig = use.map((p) => `${p.guest ? "*" : ""}${p.id}@${p.version}#${p.hash}`).join(" ");
    const had = overlays.get(t);
    if (had && had.sig === sig) return had;
    let v;
    try { v = vetPacks(use); } catch (err) { v = { ok: false, problems: [`the packs could not be checked (${err.message})`] }; }
    if (!v.ok) console.error(`Table ${t.code}: its homebrew packs were not used: ${v.problems.slice(0, 5).join("; ")}`);
    const made = { sig, overlay: v.ok ? v.overlay : overlayOf([]), loaded: v.ok ? v.loaded : [], problems: v.ok ? [] : v.problems };
    overlays.set(t, made);
    return made;
  };
  const scoped = (t, fn) => (t ? using(cacheOf(t).overlay, fn) : fn());
  const engine = {
    // `crashTest` (tests only; index.js sets it from HEXTABLE_TEST_CRASH): called with each action before the rules run, so a test can make the engine
    // throw to see the crash path (bundle, log line, issue) now that no malformed action does (#691). It is never set in a real server.
    // `lent`: a module's own packs, beside the table's for this one action (`addModule`, before the packs are the table's).
    apply: (t, state, action, ctx, lent) => scoped(t, () => {
      const run = () => { crashTest?.(action); return rawApply(state, action, ctx); };
      // A companion a character brought is made by that character alone, whatever made it (homebrew.md, Decision 4): an action that did is put back whole.
      const theirs = guestMonsters(t.packs), masters = mastersIn(state, theirs), had = masters && madeOf(state, masters), was = masters && mark(state);
      const res = lent ? usingBeside(lent, run) : run();
      if (!masters || !res.ok || !madeByStranger(state, mastersIn(state, theirs), had)) return res;      // the masters as they are after the action
      putBack(state, was);
      return { ok: false, error: "That creature came with a character: only that character can bring it.", events: [] };
    }),
    recall: (t, state, opts) => scoped(t, () => rawRecall(state, opts)),
    migrate: (t) => scoped(t, () => rawMigrate(t.state)),
    describeStep: (t, action, events, before, state) => scoped(t, () => rawDescribeStep(action, events, before, state)),
    view: (t, state, ctx) => scoped(t, () => rawView(state, ctx)),
    playerView: (t, state) => scoped(t, () => rawPlayerView(state)),
    forViewer: (t, base, state, ctx) => scoped(t, () => rawForViewer(base, state, ctx)),
    viewEvents: (t, events, state, ctx) => scoped(t, () => rawViewEvents(events, state, ctx)),
    // A player's own part of their view (handouts, shops, reactions, prompt, waiting): the one rules view.js lays over the shared view in `view()`.
    viewOwn: (t, state, ctx) => scoped(t, () => rawViewOwn(state, ctx)),
  };
  // ===== end of the scoped engine =====
  // Dice from a key the server made (docs/specs/hidden-information.md, section 7). `key` returning
  // null keeps the game's integer seed.
  const rekey = (state) => {
    if (!state || !Number.isInteger(state.rng)) return false;
    const k = key();
    if (k === null) return false;
    state.rng = keyedRng(k);
    return true;
  };
  // t.active is when anyone last sat down, acted or left. Tables saved before it existed start fresh.
  const touch = (t) => { t.active = now(); };
  const isActive = (t) => now() - (t.active ?? 0) < idleMs;
  const activeCount = () => { let n = 0; for (const t of tables.values()) if (isActive(t)) n++; for (const a of known.values()) if (now() - a < idleMs) n++; return n; };
  // The DM's undo history, per table (see below). It is kept in a file beside the table's own.
  const undos = new WeakMap();
  const undoOf = (t) => { if (!undos.has(t)) undos.set(t, createHistory()); return undos.get(t); };
  // Which table state each saved history belongs to: the table's `seq`, which moves with every change
  // to the game. A history saved for another state (the server stopped between the two files, or the
  // state was migrated to a newer version) is not used, because its patches would not fit.
  const kept = new Map();       // code -> the seq of the last history handed out by exportHistory
  const dirtyHistory = new Set();
  function adopt(t) {
    const was = t.state?.version;
    // The packs a file holds are checked before anything reads them: what fails is dropped (the DM is told), never sent, and the game's
    // `state.packs` is made to say what is installed. One table's bad file is that table's problem alone.
    const s = cleanStored(t.packs);
    t.packs = s.packs;
    if (t.homebrew !== false || !t.packs.length) delete t.homebrew;
    if (s.dropped.length) { t.packsDropped = s.dropped; console.error(`Table ${t.code}: homebrew packs dropped at load: ${s.dropped.map((d) => `${d.id ?? "?"} (${d.reason})`).join("; ")}`); }
    // The world pack a file holds (beside the state, as the packs are): one that is not the shape the server writes is not
    // used (the DM is told at sitting down, and imports it again). Its maps are linted by the engine whenever one is put in an action.
    if (t.world !== undefined && t.world !== null && !worldRecord(t.world)) { console.error(`Table ${t.code}: its world pack could not be read and was not used.`); t.world = null; t.worldDropped = true; }
    if (typeof t.owner !== "string") delete t.owner;           // the desk that owns the table (dm-desks.md): kept in the save, never sent to anyone
    if (!Number.isInteger(t.gen) || t.gen < 0) delete t.gen;
    // "Sign out other devices" does not load the desk's archived tables; it counts a generation on the desk. A table read in under an older one
    // (an archived table coming back, or one saved before the sign-out) gets its DM tokens replaced here, before any token is compared with it.
    // A save from before #1392 holds its members' tokens as they are: they are hashed now and the save is written again without them.
    let hashed = false;
    for (const m of Array.isArray(t.members) ? t.members : []) if (m && typeof m === "object" && readToken(m)) hashed = true;
    const stale = typeof t.owner === "string" && desks && (t.gen ?? 0) !== desks.generation(t.owner);      // not `<`: a desk restored from a backup with a lower count must not hide stale tables
    if (stale) { for (const m of Array.isArray(t.members) ? t.members : []) if (m?.role === "dm") setToken(m, makeToken()); t.gen = desks.generation(t.owner); }
    // A reseat code a member holds (dm-desks.md): a salted hash with its expiry. One that is not that shape, or is out of date, is dropped.
    for (const m of Array.isArray(t.members) ? t.members : []) {
      const r = m?.reseat;
      if (r !== undefined && !(r && typeof r.salt === "string" && isHex64(r.hash) && RESEAT_PART.test(r.part) && Number(r.expires) > now())) delete m.reseat;     // a code of the older shape (no part) is dropped: the DM makes another
    }
    engine.migrate(t); t.active ??= now(); tables.set(t.code, t);
    if (stale || hashed) save(t);
    try { if (t.state && typeof t.state === "object") resyncPacks(t); } catch (err) { console.error(`Table ${t.code}: could not set its packs in the game: ${err.message}`); }     // saved tables may predate the current content ids
    // A table whose dice still come from a 32-bit seed is given a key, once, now: from here on
    // nobody can work its rolls out from the ones they see (rules rng.js). Its undo history is
    // dropped, so that no undo steps back to the old seed.
    const rekeyed = rekey(t.state);
    // A table saved before the cap, or under a larger one, is cut down now. That moves entries the
    // saved history points at, so the history is not used.
    const cut = capTimeline(t.state?.timeline, timelineCap).length > 0;
    try {
      const data = cut ? null : loadHistory(t.code);
      if (data && !rekeyed && data.seq === (t.seq ?? 0) && t.state?.version === was && undoOf(t).restore(data)) kept.set(t.code, data.seq);
      else undoOf(t).clear();
    } catch { undoOf(t).clear(); }         // a damaged history file costs the undo history and nothing else
    try { readModules(t); } catch (err) { console.error(`Table ${t.code}: its adventure modules could not be read: ${err.message}`); }
    try { releaseOnReadIn(t); } catch (err) { console.error(`Table ${t.code}: its heroes of seats that left could not be released: ${err.message}`); }
    // A delete the operator asked for while this table was not in memory is done before anyone is sent anything of it.
    try { takeDown(t); } catch (err) { console.error(`Table ${t.code}: the operator's pack delete could not be done: ${err.message}`); }
  }
  // ---------- the operator's delete (scripts/ops.mjs; docs/specs/homebrew.md, Operator controls) ----------
  // Asked for by a file on the server's own disk (store.js), never by a message. It is not blocked by what is in use: creatures made
  // from a pack keep their own copies. The packs leave the record, the game's `state.packs`, the module copies that carried them and the
  // undo history; the table is told. Returns whether anything was taken.
  function takeDown(t) {
    const asked = takedowns?.read(t.code);
    if (!asked) return false;
    const wanted = (id) => typeof id === "string" && (asked === "all" || asked.includes(id));
    const held = (t.packs ?? []).filter((p) => wanted(p.id));
    // A module's kept copy may carry a pack the table removed earlier: that content goes too, and is told the same way.
    const kept = keptModules(t), lost = [...held], ids = new Set(held.map((p) => p.id));
    for (const rec of kept.values()) for (const d of carriedBy(rec)) if (wanted(d?.pack?.id) && !ids.has(d.pack.id)) { ids.add(d.pack.id); lost.push({ id: d.pack.id, data: d }); }
    if (lost.length) {
      const before = packsSeen(t), shown = inUsePacks(t).filter((p) => ids.has(p.id));
      t.packs = (t.packs ?? []).filter((p) => !ids.has(p.id));
      if (!t.packs.length) delete t.homebrew;
      // A player is told only of what they had, and of no monster (Decision 5), and only one who sat at the table now: not one who joins later.
      t.takenDown = { dm: takenWords(lost, Object.keys(LOST_WORDS)), ...(shown.length && { players: takenWords(shown, PLAYER_PACK_KINDS), seats: t.members.filter((m) => m.approved).map((m) => m.id) }) };
      resyncPacks(t);
      dropCarried(t, ids, kept);
      undoOf(t).clear(); dirtyHistory.add(t.code);
      journal.reset(t, "packs");
      console.log(`Table ${t.code}: the operator's delete removed ${[...ids].join(", ")}.`);
      broadcast(t, []);
      tellUndo(t);
      tellPacks(t, null, before);       // no `changed`: it answers no message of the DM's
    }
    // Saved even when the record held none of them: a pack dropped at load is still in the file until it is written again. The request
    // is let go only once that save is written.
    save(t);
    if (!flushNow || flushNow(t.code) !== false) takedowns.done(t.code, asked);
    return lost.length > 0;
  }
  const carriedBy = (rec) => (Array.isArray(rec?.data?.homebrew) ? rec.data.homebrew : []);
  // Every module copy the table has, by alias: those in memory, and the file of a campaign's module that is not (one marked missing).
  function keptModules(t) {
    const out = new Map(modulesOf(t));
    for (const alias of Object.keys(campaignOf(t)?.modules ?? {})) {
      if (out.has(alias) || !moduleFiles) continue;
      const file = moduleFiles.read(t.code, alias);
      if (file) out.set(alias, file);
    }
    return out;
  }
  // An adventure module's kept copy holds the packs it came with: they leave it too.
  function dropCarried(t, ids, kept) {
    for (const [alias, rec] of kept) {
      const carried = carriedBy(rec);
      if (!carried.some((d) => ids.has(d?.pack?.id))) continue;
      const next = { ...rec, data: { ...rec.data, homebrew: carried.filter((d) => !ids.has(d?.pack?.id)) } };
      const inPlay = modulesOf(t).has(alias);
      if (inPlay) modulesOf(t).set(alias, next);
      try { moduleFiles?.write(t.code, alias, next); } catch (err) { console.error(`Table ${t.code}: module file ${alias} still holds a deleted pack (${err.message})`); }
      if (inPlay) for (const x of t.members) if (x.role === "dm" && x.approved) tell(x, { t: "module", alias, module: next });
    }
  }
  // Every table a delete waits for: in memory, saved, or in the archive (which is brought back for it).
  function applyTakedowns() {
    const done = [];
    for (const code of takedowns?.list() ?? []) {
      try {
        // Read before the table is: a request that cannot be done must neither bring a table out of the archive nor be tried for ever.
        const asked = takedowns.read(code);
        if (asked === null) continue;
        const why = asked === false ? "the file is not a request" : !taken(code) ? "there is no such table" : null;
        const t = why ? null : tableFor(code);
        if (!t) takedowns.refuse?.(code, why ?? "the table's save could not be read");
        else if (takeDown(t)) done.push(code);
      }
      catch (err) { console.error(`Table ${code}: the operator's pack delete could not be done: ${err.message}`); }
    }
    return done;
  }
  // ---------- adventure modules (docs/specs/adventure-module.md, Decisions 7 and 11; adventure-http.js) ----------
  // Each module of a table's campaign is kept in a file beside the table (`moduleFiles`, `<code>.modules/<alias>.json`: { alias, hash, manifest,
  // data } with the table's picture ids) and, while the table is in memory, here. Never in the table's save, its state or anything a player is
  // sent: the state holds only each module's small record (`s.campaign`, engine/dm.js). The DM is sent the copies ({t:"modules"} on sitting down,
  // {t:"module"} on a change) for the module panel, on any device.
  const moduleCopies = new WeakMap();        // table -> Map(alias -> { alias, hash, manifest, data })
  const modulesOf = (t) => { let m = moduleCopies.get(t); if (!m) moduleCopies.set(t, (m = new Map())); return m; };
  const campaignOf = (t) => (isRecord(t.state?.campaign?.modules) && Array.isArray(t.state.campaign.order) ? t.state.campaign : null);
  const moduleData = (t) => Object.fromEntries([...modulesOf(t)].map(([a, r]) => [a, { manifest: r.manifest, data: r.data }]));
  // The table's atlas for the fill (docs/specs/travel.md, Decision 2; adventure-module.md, A11): its world pack, and with it the worlds of the modules of its campaign,
  // whose battle maps are the modules' own (rules adventure.js, `atlasFor`). A table none of whose modules has a world is given its world pack as it is.
  // `prepared`: for a place put back as prepared, a module's map without how the table left it.
  const atlasOf = (t, prepared = false) => {
    const base = t.world?.data ?? null, copies = moduleCopies.get(t);
    if (!copies?.size || ![...copies.values()].some((r) => isRecord(r.data?.world))) return base;
    return atlasFor(base, moduleData(t), t.state?.campaign, { prepared });
  };
  const SERVER_CTX = { role: "dm", userId: "server", server: true };
  // A restart, or a table read in again: each module's file is read, and one that is gone, unreadable or another module (its hash) leaves the
  // table playing with the module marked `missing` (everything in play is in the state); a file that is back unmarks it. Through apply(), with
  // the table's own `campaign { missing }`, outside the undo set.
  function readModules(t) {
    const c = campaignOf(t);
    if (!moduleFiles || !c) return;
    const copies = modulesOf(t);
    let changed = false;
    for (const alias of Object.keys(c.modules)) {
      const rec = c.modules[alias];
      let file = null;
      try { file = moduleFiles.read(t.code, alias); } catch { file = null; }
      const ok = !!file && file.hash === rec?.hash;
      if (ok) copies.set(alias, file); else console.error(`Table ${t.code}: the file of its module "${alias}" is ${file ? "another module" : "missing or unreadable"}; the table plays on without it.`);
      if (ok !== !rec?.missing) {
        const r = engine.apply(t, t.state, { type: "campaign", missing: alias, value: !ok }, SERVER_CTX);
        if (r.ok) changed = true;
      }
    }
    if (changed) { journal.reset(t, "modules"); save(t); }
  }
  // The next alias of this module's id that the campaign does not use.
  const freeAlias = (c, id) => { const used = new Set(Object.keys(c?.modules ?? {})); if (!used.has(id)) return id; for (let n = 2; ; n++) { const a = `${id.slice(0, 36)}-${n}`; if (!used.has(a)) return a; } };
  // ---------- a hero whose seat is gone (#1592, DEBT T329) ----------
  // A player who leaves has their heroes released, as the DM (handlers.leave). `release` refuses that while a question waits on the hero
  // (a hero whose own action waits is run again, when answered, as the seat that sent it). Nothing is stored for such a hero: it is found
  // again by what is true of it, a hero whose owner is no member of the table, so it survives a save and a read-in, and an undo that
  // brings an owner back is found the same way. `watching` only says which tables in memory have one, so an ordinary action does not scan.
  // The release goes through apply() like any change, is journalled when the table is running, and is not an undo step (a release is
  // never undone: history.js, LOBBY).
  const watching = new WeakSet();
  function releaseSeatless(t, { journaled = true, note = false } = {}) {
    const out = { events: [], held: [] };
    if (!Array.isArray(t.members) || !t.state?.entities) return out;
    const seats = new Set(t.members.map((m) => m?.id));
    const orphans = Object.values(t.state.entities).filter((e) => typeof e?.owner === "string" && !seats.has(e.owner)).map((e) => ({ id: e.id, owner: e.owner, ownerName: e.ownerName, name: e.name }));
    for (const h of orphans) {
      // `note`: at the leave only. Where the release is refused because the hero's own action waits, the engine hands the DM a note instead (a `manual` event
      // that is a to-do card and in the timeline, DEBT T330) and the hero stays; the later releases (after an answer, an undo) ask for none, so it is told once.
      const ticket = journaled ? journal.before(t) : null, action = { type: "release", entity: h.id, ...(note ? { gone: true } : {}) }, ctx = { role: "dm", userId: h.owner };
      const r = engine.apply(t, t.state, action, ctx);
      if (r.ok) { if (ticket) journal.accepted(ticket, { role: "dm", uid: h.owner, action }); out.events.push(...r.events); }
      if (!r.ok || !r.events.some((e) => e.type === "released")) out.held.push(h);
    }
    if (out.held.length) watching.add(t); else watching.delete(t);
    return out;
  }
  // The events of any release owed now: always after an undo, redo or rewind, and after an action only on a table that has one held.
  const settle = (t, scan) => (scan || watching.has(t) ? releaseSeatless(t).events : []);
  // A player's seat is removed: they left, or the DM removed a seat that held a file. `keep`: the connection that asked to leave, which is not told.
  function removeSeat(t, gone, keep, words) {
    t.members = t.members.filter((m) => m !== gone);
    // Their heroes are released as the DM. One whose own action waits for an answer is refused (the answer runs the action again as the seat
    // that sent it): it stays, and is released by `settle` when the question is answered or undone. The DM alone is told, by a note from the engine
    // (`release` with `gone`: a `manual` event with `partial`, which players are never sent), so it is a card in the to-do tray and in the timeline (#1592, DEBT T329, T330).
    // A character sent home has left already, with its `left` block; any other says so now, with all it holds.
    records?.left(t, gone.id);
    const events = releaseSeatless(t, { note: true }).events;
    // The member's other connections (another tab) are closed and ended, so none of them reads or acts as a seat that is gone (#1379).
    dropConns(gone, [...conns(gone)].filter((c) => c !== keep), words);
    online.delete(gone.id);
    save(t);
    if (events.length) broadcast(t, events);
    lobby(t);
  }
  // After an undo, redo or rewind (the state was put back, with its own question or none): release what is owed, and tell everyone as an action would.
  function freeSeatless(t) {
    const more = settle(t, true);
    if (!more.length) return;
    touch(t); save(t);
    broadcast(t, more);
  }
  // A table read in again: a hero left held by a seat that is gone is released if no question waits on it now.
  function releaseOnReadIn(t) {
    const r = releaseSeatless(t, { journaled: false });
    if (r.events.length) { journal.reset(t, "seats"); save(t); }
  }
  // Tables saved but not in memory: code -> when last active. Archived codes are kept as names only.
  const known = new Map(), archivedCodes = new Set(), retryAt = new Map();
  // The table for this code, read from its save (or brought back from the archive) if it is not in memory. Reading is synchronous, so a
  // code is never loaded twice. An unreadable save stays where it is and the code answers as unknown.
  // `peek` (a request that only has a token to check, such as a file request) neither restores from the archive nor counts the table as used:
  // a table read that way is evicted by the next sweep unless someone sits down at it, and eviction then does not rewrite its save.
  const peeked = new WeakSet();
  function tableFor(code, { peek = false } = {}) {
    if (typeof code !== "string") return undefined;
    const t = tables.get(code);
    if (t) { if (!peek && peeked.has(t)) { peeked.delete(t); t.active = now(); } return t; }
    if (!peek && !known.has(code) && archivedCodes.has(code) && restore?.(code)) { archivedCodes.delete(code); known.set(code, now()); }
    if (!known.has(code) || !loadOne) return undefined;
    let data = null;
    try { data = loadOne(code); } catch (err) { console.error(`Table ${code}: could not be loaded: ${err.message}`); }
    if (!data || typeof data !== "object" || data.code !== code) return undefined;
    known.delete(code);
    adopt(data);
    if (peek) peeked.add(data);
    else data.active = now();           // being loaded is being used: it is not evicted before anyone has sat down
    return data;
  }
  const taken = (code) => tables.has(code) || known.has(code) || archivedCodes.has(code);
  const watched = (t) => t.members.some((m) => conns(m).size > 0);
  // Save a table, drop it from memory, close its journal file. Refused (false, the table stays) if anybody is connected or the save
  // could not be written. Nothing here awaits: between the save and the removal no message can be handled, and a join that comes after
  // reads the file written just now.
  function evict(code) {
    const t = tables.get(code);
    if (!t || !flushNow || watched(t)) return false;
    if (!peeked.has(t)) save(t);          // a table only peeked at has nothing new to write unless something already marked it
    if (flushNow(code) === false) return false;
    journal.close(code, "evict");
    tables.delete(code); kept.delete(code); dirtyHistory.delete(code); clock.drop(code);
    known.set(code, peeked.has(t) ? (t.active ?? now()) : now());
    return true;
  }
  function sweep() {
    const out = { evicted: [], archived: [] };
    for (const [code, t] of [...tables]) { if (out.evicted.length >= EVICT_PER_SWEEP) break; if (!watched(t) && now() - (t.active ?? 0) >= evictMs && evict(code)) out.evicted.push(code); }
    if (archive) {
      let n = 0;
      for (const [code, active] of [...known]) {
        if (n >= ARCHIVE_PER_SWEEP) break;
        if (now() - active < archiveMs || now() < (retryAt.get(code) ?? 0)) continue;
        n++;
        if (archive(code)) { known.delete(code); archivedCodes.add(code); retryAt.delete(code); out.archived.push(code); }
        else retryAt.set(code, now() + ARCHIVE_RETRY_MS);
      }
    }
    return out;
  }

  // What follows an accepted action, a member's or the clock's (`lapseQuestion`): the characters' histories (chars.js, portable-characters.md), kept beside the game in the table's
  // save and sent to nobody, and then the undo history, which keeps where they stood before the action (`at`) and, for a rest's pin, where they stand after it. One place for
  // both: a step recorded without `at` would, when undone, take every history back to its beginning. `was`: the mark of the game before; `step`: whether an undo takes it back.
  function noteAccepted(t, action, events, { was, at, step, arrival }) {
    noteCame(t, was.tree);
    records?.acted(t, was.tree, events, arrival);
    if (!step) return;
    // The timeline is capped here, not in apply(); what is dropped goes in the undo step so undo is exact.
    const dropped = capTimeline(t.state.timeline, timelineCap);
    undoOf(t).record(was, t.state, engine.describeStep(t, action, events, was, t.state), dropped, at);
    undoOf(t).track(action, events, was, t.state, { before: at, after: records?.at(t) });
    records?.keep(t, undoOf(t).refs());
    dirtyHistory.add(t.code);
  }

  // ---------- the clock of a question put to a player (docs/specs/outside-dice.md, Decision 4; docs/specs/prompts.md, "A player who is away"; diceclock.js) ----------
  const clock = createDiceClock({ lapse: lapseQuestion, ownerOf, setTimer, clearTimer, now });
  // Called wherever a change is sent out, and on sitting down: a table nobody is at is given no new clock (one only read in for a file request is left as it is).
  const timeDice = (t) => { if (watched(t) || clock.has(t.code)) clock.sync(t.code, t.state); };
  // The clock ran out: the host's own `roll` (a question for dice) or `react` (any other), with the DM's role and `ctx.host`, which nothing a connection sends can set. It is an undo step, like any answer. The journal
  // gets no line, since a replay does not send it as the host: the file is ended, and the next action begins a new one from the state the lapse left (DEBT T476).
  function lapseQuestion(code, n) {
    const t = tables.get(code);
    if (!t) return;
    try {
      scoped(t, () => {
        const action = { type: t.state.pending?.ask?.kind === "dice" ? "roll" : "react", prompt: n, lapse: true };
        const before = mark(t.state), at = records?.at(t);
        const nodeMap = (id) => nodeMapOf(t.state, id, atlasOf(t));
        let res;
        try { res = engine.apply(t, t.state, action, { role: "dm", userId: "server", host: true, nodeMap }); }
        catch (err) { putBack(t.state, before); return crashed(code, action.type, "dm", err, { table: t, action }); }
        if (!res.ok) return console.error(`Table ${code}: a question could not be let lapse (${res.error})`);
        journal.reset(t, "lapse");
        noteAccepted(t, action, res.events, { was: before, at, step: true });
        const events = res.events.concat(settle(t, false));
        save(t);
        tellUndo(t);
        broadcast(t, events);
        clock.sync(code, t.state);       // the lapse may have led to the next question, with nobody connected to hear of it
      });
    } catch (err) { console.error(`Table ${code}: a lapse failed: ${String(err?.stack ?? err).slice(0, 2000)}`); }
  }
  // The time left, for the card of whoever may answer: the DM, and the player whose view holds the question as theirs. Nobody else is told of a clock, and a question put to the DM
  // has none. { t: "diceClock", n, left, wait } (seconds; the name is from the dice, which had the first clock), outside the numbering of updates; once for each timer, and again
  // with every whole view (`only`). A player asked holds the question itself as `prompt`, with its number; the notice the others get has none.
  const clockTold = new WeakMap();      // connection -> the id of the timer it was last told of
  function tellClock(t, m, state, only = null) {
    const k = clock.running(t.code);
    if (!k || !(m.role === "dm" || (state.prompt?.n === k.n && !state.prompt.dm))) return;
    for (const c of only ? [only] : conns(m)) {
      if (!only && clockTold.get(c) === k.id) continue;
      clockTold.set(c, k.id);
      c.send({ t: "diceClock", n: k.n, left: k.left, wait: k.wait });
    }
  }

  // member id -> Set of live connections (the same person may have two tabs open)
  const online = new Map();
  const exportsWaiting = new Set();                // codes of the tables whose export is being sent (not saved, not sent to anyone)

  const conns = (m) => online.get(m.id) ?? new Set();
  const tell = (m, msg) => { for (const c of conns(m)) c.send(msg); };
  // Nobody is ever sent the game state itself, only their view of it: the DM's view is
  // everything, a player's has no dice seed and only what their characters could know.
  // The timeline is the table's record (capped, see timeline.js) and grows, so it is never part of
  // an update, even the DM's. It is read through the history message instead.
  // The party sees as one, so the players' view is built once per change of the table (its `seq`) and
  // shared; each player's copy differs only in the handouts shown to them and the standing
  // instructions of their own creatures' reactions. The costly part inside it,
  // what the party can see, is itself kept until something it depends on moves (rules vision.js).
  const shared = new WeakMap();
  // A module's picture that has not arrived (a saved table opened here; table-import.js) is named in the game and sent to nobody.
  const unseen = (t, v) => { const w = moduleAssets?.awaited?.(t.code); return w?.size ? withoutPictures(v, w) : v; };
  const forPlayers = (t) => {
    const had = shared.get(t);
    if (had && had.seq === (t.seq ?? 0) && had.state === t.state) return had;
    const base = unseen(t, engine.playerView(t, t.state)), out = { seq: t.seq ?? 0, state: t.state, base, snap: snapshot(base) };
    shared.set(t, out);
    return out;
  };
  // The shared view made one player's: a creature of the party that carries a homebrew monster's block is theirs alone to be sent whole
  // (rules view.js, forViewer; #457). The shared base itself when nothing changes, which is every table with no such creature.
  const baseFor = (t, m) => engine.forViewer(t, forPlayers(t).base, t.state, { role: m.role, userId: m.id });
  const stateFor = (t, m) => unseen(t, m.role === "dm" ? { ...engine.view(t, t.state, { role: m.role, userId: m.id }), timeline: undefined }
    : { ...baseFor(t, m), ...engine.viewOwn(t, t.state, { role: m.role, userId: m.id }) });
  // What was sent, for the next difference: a player's is the shared one with their handouts, the shops shown to them, their
  // own creatures' standing instructions for reactions, and a reaction they are asked about (or
  // only that the table is waiting). A player who was sent a creature as a seen record in place of the open one
  // (forViewer) has their own snapshot, taken of what they were sent, so a patch never compares against the shared record.
  // The DM's view holds the imported market packs (up to 20 of 128 KB; docs/specs/shops.md). The engine never changes them in place (a
  // `market` action puts a new list in whole), so their JSON is kept per list and not made again for every update.
  const marketsJson = new WeakMap();
  const snapDM = (state) => {
    const list = state.markets;
    if (!list || typeof list !== "object") return snapshot(state);
    const snap = snapshot({ ...state, markets: undefined });
    let json = marketsJson.get(list);
    if (json === undefined) { json = JSON.stringify(list); marketsJson.set(list, json); }
    snap.top.markets = json;
    return snap;
  };
  const snapFor = (t, m, state) => {
    if (m.role === "dm") return snapDM(state);
    const { snap, base } = forPlayers(t);
    if (state.entities !== base.entities || state.encounter !== base.encounter || state.effects !== base.effects) return snapshot(state);
    // `away` and `watching` (rules view.js, placesView) are this player's own, by where their characters are: only a table with a world has them.
    // `waiting` (the DM's to-do tray) is theirs too, and only there when they wait on something.
    const places = {};
    for (const k of ["away", "watching", "waiting"]) if (state[k] !== undefined) places[k] = JSON.stringify(state[k]);
    return { ...snap, top: { ...snap.top, handouts: JSON.stringify(state.handouts), shops: JSON.stringify(state.shops), reactions: JSON.stringify(state.reactions), prompt: JSON.stringify(state.prompt), ...places } };
  };
  const eventsFor = (t, m, events) => unseen(t, engine.viewEvents(t, events, t.state, { role: m.role, userId: m.id }));

  // The DM's undo history is not part of the game state and is never sent to a player or put in an
  // export. It is saved beside the table (see exportHistory) so that it survives a restart.
  // What the DM's Undo and Redo buttons would do, newest first.
  // `pins` says whether the DM can go back to the start of the last fight or to the last rest (rewind).
  const undoInfo = (t) => ({ t: "undoable", undo: undoOf(t).list(), redo: undoOf(t).listRedo(), pins: undoOf(t).pins() });
  const tellUndo = (t) => { for (const m of t.members) if (m.role === "dm" && m.approved) tell(m, undoInfo(t)); };

  // Put a state back as mark() found it: every key in its place, the timeline cut back to its length then.
  const putBack = (state, m) => {
    const tl = state.timeline;
    for (const k of Object.keys(state)) delete state[k];
    for (const [k, v] of Object.entries(m.tree)) state[k] = k === "timeline" ? tl : v;
    if (Array.isArray(tl)) tl.length = m.tl;
  };
  // When each member last spoke in a scene, for MAX_SAYS_PER_MINUTE.
  const saidAt = new WeakMap();
  const pingedAt = new WeakMap();
  // What each connection was last sent, so the next update can be only what changed.
  const sent = new WeakMap();
  // The whole view, to one connection: on sitting down, on being let in, and on request.
  // Updates are numbered per connection, not by the table's `seq`: a connection that is sent
  // nothing for a change (nothing it may know of moved) must not see a gap in the numbers either,
  // or the gap would tell it something happened (security review #132, M3).
  const wire = new WeakMap();
  const nextSeq = (c) => { const n = (wire.get(c) ?? 0) + 1; wire.set(c, n); return n; };
  const quiet = (seen, patch) => !seen.length && !Object.keys(patch).length;
  function sendFull(t, m, c) {
    const state = stateFor(t, m);
    sent.set(c, snapFor(t, m, state));
    c.send({ t: "update", seq: nextSeq(c), state, events: [] });
    tellClock(t, m, state, c);
    tellModels(t, m, true, c, state);
  }
  // The sheet of models a member is told of (docs/specs/model-packs.md, Decision 4): `modelHooks.sheet(t, m, state)` is worked out from that member's own view alone (the `state` they were just sent, when there is one), so
  // a creature they were not sent has no part in it. Sent as {t:"models", models, rigs, by, objects}, outside the numbering of updates (as `packs` is), to a connection
  // only when it differs from what that connection was last sent (`force`, on a whole view: sent again if there is anything to say). A table with no pack, or a
  // sheet with no model in it, is the same thing: nothing is sent, so a player cannot tell a pack that names nothing of theirs from none; a sheet that goes back to
  // empty is sent once, as the empty one. Never throws: a failure here leaves the update just sent as it was.
  const modelsSent = new WeakMap();      // connection -> the JSON of the sheet it was last sent, or null
  const NO_MODELS = Object.freeze({ models: [], rigs: [], by: {}, objects: {} });
  function tellModels(t, m, force = false, only = null, state = null) {
    if (!modelHooks?.sheet || !m.approved) return;
    try {
      const list = only ? [only] : [...conns(m)];
      if (!list.length) return;
      const sheet = modelHooks.sheet(t, m, state);       // `state`: what this member was just sent, so the view is not built a second time
      const has = !!sheet && Array.isArray(sheet.models) && sheet.models.length > 0;
      const next = has ? JSON.stringify({ models: sheet.models, rigs: sheet.rigs, by: sheet.by, objects: sheet.objects, items: sheet.items }) : null;       // `items`: what the party's creatures carry (#2128); none, no key
      for (const c of list) {
        const prev = modelsSent.get(c) ?? null;
        if (next === prev && !(force && has)) continue;
        c.send({ t: "models", ...(has ? { models: sheet.models, rigs: sheet.rigs, by: sheet.by, objects: sheet.objects, ...(sheet.items ? { items: sheet.items } : {}) } : NO_MODELS) });
        modelsSent.set(c, next);
      }
    } catch (err) { console.error(`Table ${t.code}: the models frame was not sent: ${String(err?.message ?? err).slice(0, 200)}`); }
  }
  // Something happened: count it, and send every approved connection its own difference. A
  // connection for which nothing it may know of changed, no event and no difference, is sent nothing.
  function broadcast(t, events) {
    t.seq = (t.seq ?? 0) + 1;
    timeDice(t);
    retellOffers(t);
    for (const m of t.members) {
      if (!m.approved || !conns(m).size) continue;
      const state = stateFor(t, m), next = snapFor(t, m, state), seen = eventsFor(t, m, events);
      for (const c of conns(m)) {
        const prev = sent.get(c);
        sent.set(c, next);
        if (!prev) { c.send({ t: "update", seq: nextSeq(c), state, events: seen }); continue; }
        const patch = diff(prev, next, state);
        if (!quiet(seen, patch)) c.send({ t: "update", seq: nextSeq(c), events: seen, patch });
      }
      tellClock(t, m, state);
      tellModels(t, m, false, null, state);
    }
  }
  // The game was put back (undo) or forward (redo): everyone gets their whole view again, built
  // the usual way, so nothing a view would leave out can reach a player through a patch. `told`
  // is { dm, players }: the event each is given, or null for none.
  function resend(t, told) {
    t.seq = (t.seq ?? 0) + 1;
    timeDice(t);
    retellOffers(t);
    for (const m of t.members) {
      if (!m.approved || !conns(m).size) continue;
      const state = stateFor(t, m), ev = m.role === "dm" ? told.dm : told.players, next = snapFor(t, m, state);
      for (const c of conns(m)) {
        const prev = sent.get(c);
        sent.set(c, next);
        // Undoing what a player never saw changes nothing of theirs: they are sent nothing.
        if (prev && !ev && quiet([], diff(prev, next, state))) continue;
        c.send({ t: "update", seq: nextSeq(c), state, events: ev ? [ev] : [] });
      }
      tellClock(t, m, state);
      tellModels(t, m, false, null, state);
    }
  }
  // Past entries this member may see, oldest first, at most `limit` (never more than 200).
  const history = (t, m, { types, since, limit } = {}) => {
    const max = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
    const wanted = Array.isArray(types) ? types.filter((x) => typeof x === "string").slice(0, 20) : undefined;
    const from = typeof since === "number" && Number.isFinite(since) ? since : undefined;
    const all = engine.recall(t, t.state, { types: wanted?.length ? wanted : undefined, since: from, limit: Infinity }).filter((e) => !replaced(e));
    return unseen(t, engine.viewEvents(t, all, t.state, { role: m.role, userId: m.id }).slice(-max));
  };
  // One fight's record, from its encounterStart to its encounterEnd (or to now, while it goes on), as
  // this member may see it: at most FIGHT_ENTRIES, from the start; `cut` says the rest was left out.
  const fightHistory = (t, m, fight) => {
    const tl = t.state.timeline ?? [];
    const from = tl.findIndex((e) => e.type === "encounterStart" && e.fight === fight);
    if (from < 0) return { entries: [], cut: false };
    let to = tl.findIndex((e, i) => i > from && e.type === "encounterEnd" && e.fight === fight);
    if (to < 0) to = tl.length - 1;
    const seen = engine.viewEvents(t, tl.slice(from, to + 1).filter((e) => !replaced(e)), t.state, { role: m.role, userId: m.id });
    return { entries: unseen(t, seen.slice(0, FIGHT_ENTRIES)), cut: seen.length > FIGHT_ENTRIES };
  };
  // What a member is told of the table's packs (docs/specs/homebrew.md, Decision 5). `packs` is only the list, `[{ id, name, version, hash }]`,
  // so a `sync`, a sit-down or a let-in costs a few hundred bytes. The pack itself comes as `packData` for one pack: to every member let in
  // when a pack is added or updated, and otherwise only when that member asks (`{t:"packData", id}`; the client keeps what it has by hash).
  // The DM's `packData` is the whole pack; everyone else's is the id, name and version and the lists of PLAYER_PACK_KINDS (no monsters, no
  // `dmNotes`), built only from a pack that passed the check. Somebody not yet let in is sent nothing.
  // What a player is sent of a pack is its filtered form, and the hash they are given is the hash of that (made once per stored pack), never
  // the hash of the whole pack: a hash of content they are not sent would be a fingerprint of it. The DM's hash is the pack's own.
  const filtered = new WeakMap();                 // a stored pack record -> { data, hash }
  const playerPack = (p) => { let f = filtered.get(p); if (!f) { f = packFilteredCopy(p.data); filtered.set(p, f); } return f; };
  const hashFor = (m, p) => (m.role === "dm" ? p.hash : playerPack(p).hash);
  // The DM is told of every pack, with the switched-off ones marked (`enabled: false`) and `homebrew: false` when the table's setting is
  // off; a player is told only of the packs in use. `notice` says what the operator's delete took.
  const toldPlayer = (t, m) => (t.takenDown?.seats?.includes(m.id) ? t.takenDown.players : undefined);
  const packsMessage = (t, m) => {
    if (!m.approved) return null;
    const dm = m.role === "dm";
    const dropped = dm && t.packsDropped?.length ? { dropped: t.packsDropped } : {};
    const notice = dm ? t.takenDown?.dm : toldPlayer(t, m);
    const list = (dm ? t.packs : inUsePacks(t)).map((p) => ({ id: p.id, name: p.data.pack.name, version: p.version, hash: hashFor(m, p), ...(!packOn(p) && { enabled: false }), ...(p.guest && { guest: true, ...(dm && { from: p.guest.from }) }) }));
    return { t: "packs", packs: list, ...(dm && t.homebrew === false && { homebrew: false }), ...dropped, ...(notice && { notice }) };
  };
  const packDataMessage = (m, p) => ({ t: "packData", id: p.id, version: p.version, hash: hashFor(m, p), ...(p.guest && { guest: true }), data: m.role === "dm" ? p.data : playerPack(p).data });
  const packOf = (list, id, guest) => list.find((p) => p.id === id && !!p.guest === (guest === true));
  // What people other than the DM can see of the packs, taken before a change so that one they cannot see is not sent to them.
  const packsSeen = (t) => ({ list: inUsePacks(t).map((p) => `${p.id}@${playerPack(p).hash}`).join(" "), count: inUsePacks(t).length });
  const tellPacks = (t, changed, before) => {
    const now = packsSeen(t);
    const unseen = !!before && before.list === now.list && !inUsePacks(t).some((p) => p.id === changed?.id);
    for (const m of t.members) {
      if (!m.approved) { if (before && before.count !== now.count) tell(m, { t: "packCount", packs: now.count }); continue; }
      if (m.role !== "dm" && unseen) continue;
      const msg = packsMessage(t, m);
      tell(m, m.role === "dm" && changed ? { ...msg, changed } : msg);
      if (changed && changed.op !== "remove" && !(changed.op === "switch" && !changed.on)) {
        const p = packOf(m.role === "dm" ? t.packs : inUsePacks(t), changed.id, changed.guest);
        if (p) tell(m, packDataMessage(m, p));
      }
    }
  };
  // A table with no packs sends none when someone sits down (the client starts with none), and neither does a player's when none is in use.
  const sendPacks = (t, m, c) => { if (m.role === "dm" ? t.packs.length || t.packsDropped?.length || t.takenDown : inUsePacks(t).length || toldPlayer(t, m)) c.send(packsMessage(t, m)); };
  // `state.packs` names what the table holds. The DM's undo, redo and rewind put whole trees back, so after each it is made to say
  // so again, through the engine and outside the undo history (the server composes `setPacks`; the DM cannot send it).
  function resyncPacks(t) {
    const want = named(inUsePacks(t));
    if (packsMatch(t.state.packs ?? [], want) === true && JSON.stringify(t.state.packs) === JSON.stringify(want)) return;
    const r = engine.apply(t, t.state, { type: "setPacks", packs: want }, { role: "dm", userId: "server" });
    if (!r.ok) console.error(`Table ${t.code}: could not set its packs in the game (${r.error})`);
  }
  // What the DM is told of the table's world: its name, version and what it holds (never the pack itself, which the DM sent).
  // Nobody else is told anything of it: players learn of places only through their view (docs/specs/travel.md, Decision 12).
  // `warnings`: what the linter noticed about the pack just loaded (a circle whose starts are not within 5 feet of its object...), told once, in the reply to the load, never kept (a DM that reconnects is not sent them).
  const worldMessage = (t, warnings) => ({ t: "world", world: t.world ? worldSummary(t.world.data, t.world.hash) : null, ...(t.worldDropped ? { dropped: true } : {}), ...(Array.isArray(warnings) && warnings.length ? { warnings: warnings.slice(0, WORLD_PROBLEMS_SHOWN).map((x) => String(x).slice(0, 300)) } : {}) });
  const tellWorld = (t, warnings) => { for (const m of t.members) if (m.role === "dm" && m.approved) tell(m, worldMessage(t, warnings)); };
  // What the DM is told of the campaign's modules: each copy the table holds, in the order added, and the aliases whose file it lacks. One frame.
  const modulesMessage = (t) => {
    const c = campaignOf(t), copies = modulesOf(t), order = c?.order ?? [];
    return { t: "modules", modules: order.filter((a) => copies.has(a)).map((a) => copies.get(a)), missing: order.filter((a) => !copies.has(a)) };
  };
  // Only the DM's own welcome names the desk (dm-desks.md); a player's welcome is the same whoever owns the table.
  // The token a welcome carries: the one the server holds for the member. When it holds none (the table was read from its save, which has
  // only hashes, and this member has not shown a token since: only `open` seats anyone without one) the member is given one more.
  const seatToken = (t, m) => {
    if (typeof m.token === "string") return m.token;
    addToken(m, makeToken());
    save(t);
    return m.token;
  };
  const welcome = (t, m) => ({ t: "welcome", role: m.role, userId: m.id, name: m.name, code: t.code, token: seatToken(t, m), approved: m.approved, ...(m.role === "dm" && typeof t.owner === "string" && { desk: t.owner }),
    // A person who waits to be let in is told how many packs the table uses, and nothing else of them (Decision 5). A table with none says nothing.
    ...(!m.approved && inUsePacks(t).length && { packCount: inUsePacks(t).length }) });
  // The member holding this token, found by comparing the token's hash with every hash of every member, with no early exit.
  // The token that matched is remembered as the member's (it is the one a welcome to this connection must carry) and its hash
  // counts as the one used last.
  function memberByToken(t, token) {
    if (!t || typeof token !== "string" || token.length > 256) return undefined;
    const want = digest(token);
    let found, at = -1;
    for (const m of t.members) hashesOf(m).forEach((h, i) => { const hit = isHex64(h) && timingSafeEqual(Buffer.from(h, "hex"), want); if (hit && !found) { found = m; at = i; } });
    if (found) {
      // The hash used last goes last: the one unused longest is the one dropped when a seat is added past TOKEN_HASHES_MAX. The order is
      // saved when it changed, so a restart does not forget which device was used last (#1426, T179 (4c)); a hash already last changes nothing.
      const moved = at !== found.tokenHashes.length - 1;
      if (moved) found.tokenHashes.push(...found.tokenHashes.splice(at, 1));
      remember(found, token);
      if (moved) save(t);
    }
    return found;
  }
  // Connections the server has closed on purpose (a seat moved, a desk signed out): anything they still send is dropped, so the closing
  // handshake leaves no window in which the old seat can act.
  const ended = new WeakSet();
  // Close these connections of a member after telling each why, and forget them as seats now, so the lobby is right at once.
  function dropConns(m, list, text) {
    for (const c of list) { ended.add(c); try { c.send({ t: "error", error: text, expired: true }); c.close?.(); } catch { /* a socket already gone */ } }
    const keep = [...conns(m)].filter((c) => !list.includes(c));
    if (keep.length) online.set(m.id, new Set(keep)); else online.delete(m.id);
  }
  // "Sign out other devices" reaches the seats too: each DM seat of every table the desk owns gets a new token, and its other sockets are closed.
  // The asker's own socket stays and is given its new token in a fresh welcome. A table that is archived is left where it is (it has no socket and
  // is not loaded): the desk's generation, counted by `desks.signOutOthers` after this, makes `adopt` replace its DM tokens when it comes back.
  // Every table is tried; false if any could not be ended (a retry is safe: it only rotates tokens again).
  // `changed` collects the tables whose tokens were replaced: the caller stamps them only once the desk has counted the sign-out.
  function endSeats(deskId, keep, changed = []) {
    let ok = true;
    for (const code of desks.tables(deskId)) {
     try {
      const t = tableFor(code, { peek: true });
      if (!t || (t.owner !== undefined && t.owner !== deskId)) continue;
      changed.push(t);
      let closed = 0;
      for (const m of t.members) {
        if (m.role !== "dm") continue;
        setToken(m, makeToken());
        const old = [...conns(m)].filter((c) => c !== keep);
        closed += old.length;
        dropConns(m, old, SIGNED_OUT);
        for (const c of conns(m)) c.send(welcome(t, m));
      }
      save(t);
      if (closed) lobby(t);
     } catch (err) { ok = false; console.error(`signOut: a seat of desk ${deskId} could not be ended (${String(err?.code ?? err?.message ?? err).slice(0, 80)})`); }
    }
    return ok;
  }
  const who = (key) => (desks && typeof key === "string" && key.length <= 128 ? desks.identify(key) : null);
  const deskOf = (key) => who(key)?.desk ?? null;
  // Does this desk own the code? Its own list says so, or the table's save does (a list that lost the entry is mended on open).
  const ownedBy = (id, code) => desks.tables(id).includes(code) || tableFor(code, { peek: true })?.owner === id;
  // The desk's tables for the start screen. A table that is gone is left out; an archived one is listed by code alone.
  function deskTables(id) {
    const out = [];
    for (const code of desks.tables(id)) {
      const t = tableFor(code, { peek: true });
      if (!t) { if (archivedCodes.has(code)) out.push({ code, name: null, lastPlayed: null, online: false }); continue; }
      if (t.owner !== undefined && t.owner !== id) continue;
      const dm = t.members.find((x) => x.role === "dm");
      out.push({ code, name: t.world?.data?.world?.name ?? `${dm?.name ?? "DM"}'s table`, lastPlayed: t.active ?? null, online: watched(t) });
    }
    return out.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
  }

  // `dmOnly`: only what the DM is sent has changed (an offered character), so no player is sent a frame for it.
  // What of the table an offer's summary hangs on besides the settings, as the DM was last told it (#2267): the heroes' names and who plays them, and the packs in
  // use. The summary is sent again when either changes.
  const offersTold = new WeakMap();
  const heroesOf = (t) => Object.values(t.state.entities).filter((e) => e.kind === "pc");
  const offersSig = (t) => JSON.stringify([heroesOf(t).map((e) => [e.name, e.owner ?? null]), inUsePacks(t).map((p) => p.hash), (t.packs ?? []).filter((p) => !packOn(p)).map((p) => p.hash)]);      // the switched-off ones too: they bar an Allow
  const retellOffers = (t) => { letGo(t); if (t.members.some((m) => m.offer) && offersTold.get(t) !== offersSig(t)) lobby(t, true); retellTakes(t); };
  // A dead hero bars nobody; one left in a place not in play does (#2367), as the engine's own rule has it.
  const hasHero = (t, m) => [t.state, ...Object.entries(t.state.parked ?? {}).filter(([id]) => id !== t.state.place).map(([, r]) => r)]
    .some((p) => Object.values(p?.entities ?? {}).some((e) => e.kind === "pc" && e.owner === m.id && !e.dead));
  // A player who has a hero brings no other, unless the table rule `moreHeroes` is on (#2342).
  const barred = (t, m) => t.state.settings?.moreHeroes !== "on" && hasHero(t, m);
  // An offer whose owner has a hero some other way (a claim from the pick list, the DM's gift, an undo) is let go, its place freed and its owner told why.
  const dropped = (m, offer) => answered(m, { t: "offerResult", status: "dropped", name: offer.file.sheet.name, report: [] });
  function letGo(t) {
    const gone = t.members.filter((m) => m.offer && barred(t, m));
    if (!gone.length) return;
    for (const m of gone) { const o = m.offer; delete m.offer; latestOffer.delete(m); dropped(m, o); }
    save(t);
    lobby(t, true);
  }
  // A saved game may hold the engine's older `offer` for a player who now offers through the server: the DM would have two rows, and `admit` would refuse the new
  // character as not the one offered. It is declined through apply(), by the host. Nobody is sent that `declined`, nor reads it later (`replaced`): nobody
  // declined anything.
  const REPLACED = "Replaced by the character offered after it.";
  const replaced = (e) => e.type === "declined" && e.note === REPLACED;
  function dropEngineOffer(t, m) {
    if (!(Array.isArray(t.state.offers) && t.state.offers.some((o) => o?.user === m.id))) return;
    withPacks(t, () => {
      const uid = t.members.find((x) => x.role === "dm")?.id, action = { type: "decline", user: m.id, note: REPLACED };
      const ticket = journal.before(t), res = engine.apply(t, t.state, action, { role: "dm", userId: uid });
      if (!res.ok) return console.error(`Table ${t.code}: an older offer could not be taken off (${res.error})`);
      journal.accepted(ticket, { role: "dm", uid, action });
      broadcast(t, res.events.filter((e) => !replaced(e)));
    });
  }
  function lobby(t, dmOnly = false) {
    const members = t.members.filter((m) => m.approved).map((m) => ({ id: m.id, name: m.name, role: m.role, online: conns(m).size > 0 }));
    const pending = t.members.filter((m) => !m.approved).map((m) => ({ id: m.id, name: m.name }));
    const takes = t.members.some((m) => m.take) ? takeRows(t) : [];
    // Seats that still hold a character's file: the DM may remove one (`takeResult` with `remove`).
    const unkept = t.members.filter((m) => m.take?.done).map((m) => ({ userId: m.id, player: m.name, name: m.take.done.name }));
    // The characters offered and not yet answered (`offer`), each with its summary and the whole report: the DM's alone. No key when there is none.
    const offers = t.members.some((m) => m.offer) ? withPacks(t, () => t.members.filter((m) => m.offer).map((m) => summaryOf(t, m))) : [];
    if (offers.length) offersTold.set(t, offersSig(t));
    for (const m of t.members) {
      if (m.approved && (!dmOnly || m.role === "dm")) tell(m, { t: "lobby", members, pending: m.role === "dm" ? pending : [], ...(m.role === "dm" && offers.length && { offers }), ...(m.role === "dm" && takes.length && { takes }), ...(m.role === "dm" && unkept.length && { unkept }) });
    }
  }

  // ---------- the send-off: a character taken home (docs/specs/portable-characters.md, Decisions 5 and 6; stage P9) ----------
  // `t.came[entityId]` is each hero as it arrived at this table (made, or first seen with a sheet): what the send-off never takes from it. A send-off under way is kept
  // on its member (`m.take = { id, at, ticks?, done? }`), saved with the table. Neither is in the game state, and only that player and the DM are told of them.
  function heroesIn(state) {
    const out = new Map();
    for (const place of [state, ...Object.values(state?.parked ?? {})]) for (const e of Object.values(place?.entities ?? {})) {
      for (const x of [e, ...Object.values(e?.pocket ?? {})]) if (x?.kind === "pc" && x.sheet && !out.has(x.id)) out.set(x.id, x);
    }
    return out;
  }
  const cameOf = (e) => structuredClone({ sheet: e.sheet, gear: e.gear ?? [], coins: e.coins ?? {}, xp: e.xp ?? 0 });
  const cameHash = (e) => entryHash(JSON.parse(JSON.stringify(cameOf(e))));
  // The verdict on an arriving history, in `joined`'s words.
  // It goes into blocks the player takes home, so it never says that this table trusts a server (`untrusted`).
  const joinedFrom = (h) => (h?.verdict === "self-reported" ? "unsigned" : untrusted(h)?.verdict ?? "none");
  // Whether the file a hero came in is this member's: theirs who offered it.
  const theirFile = (came, m) => came.user === m.id;
  // What a table export carries of `came` (portable-characters.md, Decision 7): what each hero arrived with and what was stood in for, for the heroes of the
  // exported game who have gained something. Never the player's file, its history, what was left aside, their name or their seat. No key when there is none.
  function exportCame(t, state) {
    const out = [...heroesIn(state)].flatMap(([id, e]) => {
      const c = t.came?.[id];
      if (!c || (!c.standIns?.length && cameHash(c) === cameHash(e))) return [];
      const { sheet, gear, coins, xp, standIns } = c;
      return [[id, { sheet, gear, coins, xp, ...(standIns?.length && { standIns }) }]];
    });
    return out.length ? Object.fromEntries(out) : undefined;
  }
  // `came` out of a saved file, which is never trusted: an entry for no hero of the game, or misshapen, is dropped, and so is every key an export does not write.
  // Run it with the file's packs lent.
  function readCame(raw, state) {
    if (!isRecord(raw)) return null;
    const heroes = heroesIn(state), out = {};
    for (const [id, c] of Object.entries(raw)) {
      if (!heroes.has(id) || !isRecord(c) || !isRecord(c.sheet) || !Array.isArray(c.gear) || c.gear.length > 100 || !c.gear.every((g) => typeof g === "string" && g.length <= 200)
        || !isRecord(c.coins) || !Number.isSafeInteger(c.xp) || c.xp < 0 || c.xp > 1e9) continue;
      const { sheet, gear, coins, xp, standIns = [] } = c;
      try {
        const probe = (more) => characterFile({ cid: "0".repeat(22), sheet, born: { level: 1, how: "built", by: "self" }, coins, ...more }).ok;
        if (!probe({}) || validate(sheet).length) continue;
        out[id] = { sheet, gear, coins, xp, ...(standIns.length && probe({ standIns }) && { standIns }) };
      } catch { /* not a record of anybody */ }
    }
    return Object.keys(out).length ? out : null;
  }
  function noteCame(t, before) {
    const was = heroesIn(before), is = heroesIn(t.state);
    for (const [id, e] of was) if (!t.came?.[id]) (t.came ??= {})[id] = cameOf(e);
    for (const [id, e] of is) if (!was.has(id) || !t.came?.[id]) (t.came ??= {})[id] = cameOf(e);      // a new one under an old id arrives anew
  }
  const heldBy = (t, m) => [...heroesIn(t.state).values()].filter((e) => e.owner === m.id);
  const dmHere = (t) => t.members.some((x) => x.role === "dm" && conns(x).size > 0);
  // Where one send-off stands, or null when its character is no longer the player's.
  function takeView(t, m) {
    const e = heldBy(t, m).find((x) => x.id === m.take.id);
    if (!e) return null;
    return withPacks(t, () => {
      const came = t.came?.[e.id] ?? cameOf(e), gained = gainedSince(came, e);
      // The DM's ticks hold only for what the DM was shown: when anything gained changes, they are asked again and the wait starts over.
      const of = entryHash(JSON.parse(JSON.stringify({ level: gained.level, coins: gained.coins, items: gained.items })));
      if (m.take.ticks && m.take.of !== of) { delete m.take.ticks; delete m.take.of; m.take.at = now(); }
      const ticks = takeTicks(t.state.settings?.takeaway, gained, m.take.ticks);
      const copy = leavingCopy(came, e, ticks), taken = new Set(ticks.items);
      const preview = { level: levelOf(copy.sheet), from: gained.level.from, reached: gained.level.to, xp: copy.xp, coins: copy.coins,
        takes: gained.items.filter((x) => taken.has(x.key)).map((x) => x.name), stays: gained.items.filter((x) => !taken.has(x.key)).map((x) => x.name), ...(copy.coinsStay && { stayCoins: copy.coinsStay }), spells: spellsLearned(came, copy.sheet), byDm: !!m.take.ticks };
      return { e, came, gained, ticks, copy, preview, spells: spellsLearned(came, e.sheet), of, seen: entryHash(JSON.parse(JSON.stringify({ sheet: copy.sheet, coins: copy.coins, xp: copy.xp, stays: preview.stays, stayCoins: copy.coinsStay }))) };
    });
  }
  function takeMessage(t, m, v = takeView(t, m)) {
    if (m.take.done) return { t: "takeResult", status: "taken", ...m.take.done };
    const wait = waitLeft(t, m);
    return { t: "takeResult", status: wait ? "waiting" : "ready", name: v.e.sheet.name, wait, take: v.preview, seen: v.seen };
  }
  // The seconds the DM still has to answer before the table's rule stands.
  const waitLeft = (t, m) => (m.take.ticks || !dmHere(t) ? 0 : Math.ceil(Math.max(0, TAKE_WAIT_MS - (now() - m.take.at)) / 1000));
  // The DM's rows: every send-off still open, with what was gained and how it is ticked. No player is sent this.
  function takeRows(t) {
    return t.members.filter((m) => m.take && !m.take.done).map((m) => {
      const v = takeView(t, m);
      return v && { userId: m.id, player: m.name, name: v.e.sheet.name, seen: v.of, answered: !!m.take.ticks, wait: waitLeft(t, m), level: v.gained.level, coins: v.gained.coins, items: v.gained.items.map(({ key, name }) => ({ key, name })), ticks: v.ticks, spells: v.spells, ...(!v.copy.ok && { problem: v.copy.problems[0] }) };
    }).filter(Boolean);
  }
  function dropTake(m) {
    const name = m.take.name;
    delete m.take;
    tell(m, { t: "takeResult", status: "dropped", name });
  }
  const takesTold = new WeakMap();
  const readingOf = (m, v) => `${v.seen} ${v.of} ${!!m.take.ticks}`;      // what the player and the DM were last told of
  const CANT_LEAVE = "Your character can't leave just now. Ask your DM to end the fight or answer the question that is waiting, then confirm again.";
  // After any change: a send-off whose character is gone is let go, and the DM and its player are told of one that now reads differently.
  function retellTakes(t) {
    if (!t.members.some((m) => m.take && !m.take.done)) return;
    let changed = false;
    for (const m of t.members) {
      if (!m.take || m.take.done) continue;
      const v = takeView(t, m);
      if (!v) { dropTake(m); changed = true; continue; }
      const read = readingOf(m, v);
      if (takesTold.get(m.take) !== read) { const first = !takesTold.has(m.take); takesTold.set(m.take, read); if (!first) { tell(m, takeMessage(t, m, v)); changed = true; } }
    }
    if (changed) { save(t); lobby(t, true); }
  }
  // The history's blocks of this table with a `left` for the leaving copy, or null. chars.js is told over a game holding this one creature, so it writes of no other.
  function sealLeft(t, user, e, leaving) {
    if (!records) return null;
    const real = t.state, only = (c) => ({ entities: { [c.id]: c }, settings: real.settings });
    try {
      if (!t.chars?.[e.id]) { t.state = only(e); records.acted(t, { entities: {} }, [{ type: "admitted", id: e.id }]); }      // never recorded: it joined at the level it has
      t.state = only(leaving);
      records.left(t, user);
    } finally { t.state = real; }
    return records.fileFields(t, e.id);
  }
  // The file a character goes home in, made here and nowhere else: { ok, problems, file }. A guest pack stays at the table: the only homebrew in it is what the
  // character brought.
  function takeFile(t, m, v) {
    // What came in another player's file stays theirs: its history, edits, homebrew, what was left aside and the names it used.
    const { e, came, copy } = v, stranger = !!came.file && !theirFile(came, m), was = stranger ? undefined : came.file;
    const sheet = JSON.parse(JSON.stringify(copy.sheet)), level = levelOf(sheet);
    const holds = (x) => (x.what === "subclass" ? [sheet, ...(sheet.classes ?? [])].some((h) => h.subclass === x.id)
      : x.what === "lineage" ? sheet.species?.lineage === x.id : sheet.species?.id === x.id);
    const made = (came.standIns ?? []).map((x) => (stranger ? { ...x, name: "one this file does not carry" } : x));
    const standIns = [...(was?.standIns ?? []).filter((x) => !made.some((y) => y.what === x.what && y.class === x.class)), ...made].filter(holds).slice(0, 16);
    const parked = [...new Map([...(was?.parked ?? []), ...(stranger ? [] : came.parked ?? [])].map((p) => [JSON.stringify(p), p])).values()].slice(0, 200);
    // The table's own homebrew the sheet names, so that another table can say what it lacks: by id, pack and hash, never the entry.
    const listed = [...(was?.needs.homebrew ?? [])];
    for (const { id } of namedBy(sheet)) {
      if (!id.startsWith("hb-") || listed.some((x) => x.id === id)) continue;
      for (const p of inUsePacks(t)) {
        const entry = Object.values(CARRY_KINDS).flatMap((k) => p.data?.[k] ?? []).find((x) => x.id === id);
        if (entry) { listed.push({ id, pack: p.data.pack.id, hash: entryHash(entry) }); break; }
      }
    }
    const leaving = { ...structuredClone(e), sheet, coins: copy.coins, xp: copy.xp, leaving: { stayed: copy.stayed, standIn: standIns.some((x) => x.what === "subclass") } };
    const parts = (history) => {
      const all = history?.blocks.flatMap((b) => b.entries) ?? [], first = all[0], joined = all.find((x) => x.kind === "joined");
      // A file that came in says how it was made, as it said it; under another id (a fork) no table's word goes with it.
      const born = first?.kind === "born" ? { level: first.level, how: first.how, by: first.by }
        : was ? { ...was.born, ...(history && history.cid !== was.cid && { by: "self" }) }
          : { level: Math.min(joined?.level ?? levelOf(came.sheet), level), how: "pregen", by: "self" };
      return { cid: history?.cid ?? randomBytes(16).toString("base64url"), sheet, born, blocks: history?.blocks ?? [], keys: history?.keys ?? {}, edits: was?.edits ?? [],
        needs: { packs: [{ id: SRD.id, version: SRD.version }], homebrew: listed }, parked, ...(Object.keys(copy.coins).length && { coins: copy.coins }),
        ...(was?.homebrew && { bundle: was.homebrew.bundle }), ...(standIns.length && { standIns }) };
    };
    const dry = characterFile(parts(stranger ? null : records?.fileFields(t, e.id) ?? null));
    if (!dry.ok) return dry;      // before anything is signed
    // A stranger's file begins a chain of its own: the record with the other's blocks stays at the table, aside.
    const r = stranger ? t.chars?.[e.id] : null;
    if (r) { t.chars[`${e.id}~${r.ref ?? r.cid}`] = r; delete t.chars[e.id]; }
    return characterFile(parts(sealLeft(t, m.id, e, leaving)));
  }

  // ---------- characters people bring (docs/specs/portable-characters.md, Decision 5; stage P5) ----------
  // An offer is kept on the member who made it (`m.offer = { file, history, allow }`), saved with the table and gone when the member is. It is not in the
  // game state, so no view holds it: its owner is sent `ownReport` and the DM `summaryOf`, and nobody else is sent anything of it.
  // Two reports are made of an offer. The owner's (`ownReport`) is made once, when the offer is taken, with none of the table's homebrew lent: nothing in it can
  // tell what the table holds. The DM's (`reportOf`) is made with it lent, and kept until the settings or the packs change.
  const withPacks = (t, fn) => (installed() === null ? scoped(t, fn) : fn());
  const offeredAt = new Map();                           // the table and address (or the member, with no address) -> when they last offered: rejoining does not reset it
  const latestOffer = new WeakMap();                     // member -> the offer being checked
  const dmReports = new WeakMap();                       // offer -> { key, report }
  let reportsBuilt = 0;
  // What the table holds of the pieces a character can carry, by hash, its monsters too: a carried companion may be one. Only the DM's report is made with it
  // (`ownReport` is made with nothing held), so no player learns whether a table holds a homebrew monster.
  const heldHashes = (t) => Object.fromEntries(inUsePacks(t).flatMap((p) => Object.values(CARRY_KINDS).flatMap((k) => (p.data?.[k] ?? []).map((e) => [e.id, entryHash(e)]))));
  const tableSide = (t, o) => ({ settings: t.state.settings ?? {}, packs: [{ id: SRD.id, version: SRD.version }], homebrew: heldHashes(t), history: o.history });
  const choiceOf = (o, d) => (d.can.includes("allow") ? { choice: o.allow.includes(d.key) ? "allow" : "deny" } : {});
  function reportOf(t, o) {
    const key = JSON.stringify([t.state.settings, inUsePacks(t).map((p) => p.hash)]);
    let had = dmReports.get(o);
    if (had?.key !== key) {
      reportsBuilt++;
      let report;
      try { report = compat(o.file, tableSide(t, o)); } catch { report = [{ key: "sheet:0", kind: "sheet", what: "The sheet", detail: "It could not be checked.", can: ["refuse"] }]; }
      dmReports.set(o, (had = { key, report }));
    }
    // No Allow for an id a switched-off pack holds: the two could never be on together.
    const off = new Map(), use = inUsePacks(t);
    for (const p of t.packs) if (!use.includes(p)) for (const id of entryIds(p.data)) off.set(id, p.data.pack.name);
    const shut = (d) => {
      const name = d.can.includes("allow") ? off.get(pieceId(d)) : undefined;
      if (name === undefined) return d;
      const why = t.homebrew === false ? "Homebrew is switched off at this table" : `It is in the pack "${name}", which is switched off at this table`;
      const lead = d.kind === "missing" ? "Not in this table's rules." : "Homebrew the file carries for this character.";
      return { ...d, can: d.can.filter((c) => c !== "allow"), detail: `${lead} ${why}, so it cannot be allowed. Switch it on in Homebrew packs to have the table's version play.` };
    };
    return had.report.map(shut).map((d) => ({ ...d, ...choiceOf(o, d) }));
  }
  // What its owner is told: only things from their own file, weighed against the SRD alone. Never call this with a table's homebrew lent. No table setting, so no
  // table rule, level range or tick; and nothing of what the history check said of the sheet, which was made with the table's content.
  const ownReport = (file, history) => compat(file, { settings: {}, packs: [{ id: SRD.id, version: SRD.version }], homebrew: {}, history: history && { ...history, problems: [] } })
    .filter((d) => d.kind !== "rules" && d.kind !== "level")
    .map((d) => ({ key: d.key, kind: d.kind, what: d.what, detail: d.kind === "missing" && d.thing.id.startsWith("hb-") ? "Homebrew: the DM decides whether it plays here." : d.detail, ...(d.reading && { reading: d.reading }), ...(d.can.includes("allow") && { piece: true }) }));
  // ---------- the servers a table trusts (Decision 4; P10) ----------
  // `t.trusted` (key ids) is beside the game in the table's save, never in the state: so in no view, event, export or journal. Only the DM is told of it, and
  // nothing a player is sent is made with it: their report and `joined` are made of the verdict as it would be with no list (`untrusted`). The operator's own
  // list (chars.js `readTrusted`) is trusted at every table.
  const trustedOf = (t) => (Array.isArray(t.trusted) ? t.trusted.filter((k) => typeof k === "string" && /^[0-9a-f]{16}$/.test(k)).slice(0, TRUSTED_MOST) : []);
  const untrusted = (h) => h && { ...h, ...(h.verdict === "signed-trusted" && { verdict: "signed-unknown" }) };
  const judging = new WeakMap();                         // offer -> the newest judging of it under way
  const judgeFor = (t, file) => records.judge(file, { trusted: trustedOf(t), content: cacheOf(t).overlay });
  // The signed offers held are judged again, after the table's list changed or (the DM sitting down) the operator's may have. Only the DM is told.
  function judgeAgain(t) {
    for (const m of records ? t.members : []) {
      const o = m.offer;
      if (!o?.file.blocks?.length) continue;
      const turn = {};
      judging.set(o, turn);
      judgeFor(t, o.file).then((history) => {
        if (m.offer !== o || judging.get(o) !== turn) return;
        judging.delete(o);
        if (JSON.stringify(history) === JSON.stringify(o.history)) return;
        o.history = history;
        dmReports.delete(o);
        save(t);
        lobby(t, true);
      }).catch((err) => console.error(`Table ${t.code}: an offer could not be checked: ${String(err?.message ?? err).slice(0, 200)}`));
    }
  }
  // The keys of other servers that signed an offer's blocks, for the DM's review: whether this table trusts each, and whether the operator's list does.
  // A file holds no server name, so the only name is the one the operator wrote.
  function signersOf(t, h) {
    if (!h?.blocks || h.unchecked) return [];
    const mine = trustedOf(t);
    return [...new Set(h.blocks.filter((b) => b.signer === "unknown" || b.signer === "trusted").map((b) => b.key))].map((key) => {
      const name = records?.listed(key) ?? null;
      return { key, table: mine.includes(key), ...(name !== null && { operator: true }), ...(name && { name }) };
    });
  }
  const told = (o) => o.own.map(({ piece, ...d }) => ({ ...d, ...(piece && { choice: o.allow.includes(d.key) ? "allow" : "deny" }) }));
  // What the DM's level meter needs (client levelmeter.js), the DM's alone: what this server found of the history (only it knows its own key) and, of each block,
  // how its levels were earned. With no signed record, only how the file says it was made. Never put in anything a player is sent.
  function meterOf({ file, history: h }) {
    if (!h?.meter) return file.blocks?.length ? undefined : { born: file.born };
    const { verdict, born, level, meter, editedSinceLastBlock, consistent, forked, unchecked } = h;
    return { result: { verdict, born, level, meter, editedSinceLastBlock, consistent, forked, unchecked, blocks: h.blocks.map(({ dm, ...b }) => b) },
      blocks: (file.blocks ?? []).map((b) => ({ entries: b.entries.filter((e) => e.kind === "levelUp" || e.kind === "reset").map(({ kind, basis, to }) => ({ kind, basis, to })) })) };
  }
  function summaryOf(t, m) {
    const o = m.offer, report = reportOf(t, o), sheet = o.file.sheet, meter = meterOf(o);
    // Heroes the table already has under this name, each with who plays it (null: nobody yet).
    const same = heroesOf(t).filter((e) => nameKey(String(e.name)) === nameKey(sheet.name)).map((e) => ({ name: e.name, player: t.members.find((x) => x.id === e.owner)?.name ?? null }));
    const signers = signersOf(t, o.history);
    return { userId: m.id, player: m.name, file: entryHash(o.file), name: sheet.name, level: levelOf(sheet), classes: classesOf(sheet).map((c) => c.c?.id).filter(Boolean), verdict: o.history?.verdict ?? null, sheet, ...(meter && { meter }),
      ...(o.history?.continued && { continued: true }), ...(signers.length && { signers }),
      ...(same.length && { same }), differences: report.filter((d) => !["history", "customs", "tier"].includes(d.kind)).length, customs: report.filter((d) => d.kind === "customs").map((d) => d.what), report };
  }
  // ---------- the DM's Allow (homebrew.md, Decision 4; B8) ----------
  // What the table's list would be with the pieces the DM allowed of this offer. The bundle is judged again here (compat.js `guestPacks`): the client's word is
  // only which rows are ticked, and `reportOf` has said which those may be. { packs, added: [guest pack ids], keys: the rows let in } or { problem }. Nothing changes.
  const pieceId = (d) => d.thing?.id ?? d.key.slice(d.key.indexOf(":") + 1);
  function guestPlan(t, o) {
    if (t.homebrew === false && t.packs.length) return { problem: "Homebrew is switched off at this table, so no piece can be let in. Deny them, or switch it on in Homebrew packs." };
    return withPacks(t, () => {
      const rows = reportOf(t, o).filter((d) => o.allow.includes(d.key));
      const got = guestPacks(o.file, tableSide(t, o), rows.map(pieceId));
      const keys = rows.filter((d) => got.allowed.includes(pieceId(d))).map((d) => d.key);
      const r = addGuests(t.packs, got, o.file.sheet.name);
      return r.ok ? { packs: r.packs, added: r.added, keys } : { problem: r.problem };
    });
  }
  // The guest companions a character is a master of: every one its file carries by id, where the store's entry of that id plays. It need not be byte for byte
  // the store's: the table's version plays, for them too.
  function broughtBy(t, file) {
    const theirs = new Set(gateBundle(file).filter((x) => x.ok && x.kind === "companion").map((x) => x.id));
    return guestMonsters(inUsePacks(t)).filter((id) => theirs.has(id));
  }
  const takesOffers = (t) => charactersRule(t.state) !== "new";
  // A player's frame holds a whole character file only while the table takes them (index.js, `frameMax`).
  const frames = (t) => { for (const m of t.members) if (m.role === "player") for (const c of conns(m)) c.frameMax?.(takesOffers(t) ? OFFER_FRAME_BYTES : 0); };
  const waiting = (m) => ({ t: "offerResult", status: "waiting", name: m.offer.file.sheet.name, report: told(m.offer) });      // `name`: of the offer this answers, in every offerResult
  // The DM's answer to an offer, told to its owner: now, or (nobody of theirs connected) kept on the member for when they are back.
  const answered = (m, msg) => { if (!online.has(m.id)) m.answer = msg; tell(m, msg); };

  function connect(conn) {
    let table = null, me = null;
    const error = (text, expired = false) => conn.send({ t: "error", error: text, ...(expired && { expired: true }) });
    // The budgets are per address (conn.addr, from index.js). A refusal is recorded and answered; an address over its budget is told to wait,
    // without the key or code being looked at, and without `expired`, so the client keeps what it has saved.
    const addr = conn.addr ?? "unknown";
    const held = (kind) => { if (!budget.blocked(kind, addr)) return false; error(LIMIT_MESSAGE); return true; };
    const refuse = (kind, text) => { budget.failed(kind, addr); error(text); };

    function sit(t, m, extra) { scoped(t, () => { seat(t, m, extra); }); }
    function seat(t, m, extra) {
      table = t; me = m;
      const stale = now() - (t.active ?? 0) > SAVE_STALE_MS;
      touch(t);
      if (stale) save(t);
      if (!online.has(m.id)) online.set(m.id, new Set());
      online.get(m.id).add(conn);
      conn.send(extra ? { ...welcome(t, m), ...extra } : welcome(t, m));
      timeDice(t);              // a table read in again has no clock until somebody sits down: a full wait from then
      if (m.role === "player") conn.frameMax?.(takesOffers(t) ? OFFER_FRAME_BYTES : 0);
      if (m.offer) conn.send(waiting(m));
      // A send-off under way, or its file not yet taken home (a closed browser, a server restarted).
      if (m.take) scoped(t, () => { const v = m.take.done ? null : takeView(t, m); if (m.take.done || v) conn.send(takeMessage(t, m, v)); else delete m.take; });
      if (m.answer) { conn.send(m.answer); delete m.answer; save(t); }     // what the DM answered while its owner was away
      if (m.role === "dm") judgeAgain(t);      // the operator's list is read at start-up: an offer held over a restart is judged with today's
      if (m.approved) {
        sendPacks(t, m, conn);
        sendFull(t, m, conn);
        conn.send({ t: "history", entries: history(t, m, { limit: 50 }), recent: true });   // so the log isn't empty
        if (m.role === "dm") conn.send(undoInfo(t));
        if (m.role === "dm" && (t.world || t.worldDropped)) conn.send(worldMessage(t));
        if (m.role === "dm" && campaignOf(t)?.order.length) conn.send(modulesMessage(t));
      }
      lobby(t);
    }

    const handlers = {
      host(msg) {
        if (activeCount() >= MAX_TABLES) return error("This server is full. Try again later.", true);
        // With a desk key the table joins that desk; with none the host gets a desk of their own, whose key is sent once, in this DM's welcome.
        let deskId = null, deskKey;
        if (msg.key !== undefined && msg.key !== null) {
          if (!desks) return error(DESKS_OFF);
          if (held("desk")) return;
          deskId = deskOf(msg.key);
          if (!deskId) return refuse("desk", DESK_REFUSED);
        }
        let code = makeCode();
        while (taken(code)) code = makeCode();
        // The host may ask for the valley on squares (`grid: "square"`); anything else is the hex valley. The state is built
        // here from that one word, never taken from the client.
        const t = { code, state: newGame(seed(), msg.grid === "square" ? { grid: "square" } : undefined), packs: [], members: [], active: now() };
        rekey(t.state);
        const m = setToken({ id: makeId(), name: cleanName(msg.name), role: "dm", approved: true }, makeToken());
        t.members.push(m);
        if (desks) {
          // The desk is written before the table exists, so a desk that cannot be saved leaves no table behind.
          const d = enrollDesk(deskId, code);
          if (!d.ok) return error("The desk could not be saved. Try again.");
          ({ deskId, deskKey } = d);
          t.owner = deskId; t.gen = desks.generation(deskId);
        }
        tables.set(code, t);
        save(t);
        sit(t, m, deskKey ? { deskKey } : undefined);
      },
      join(msg) {
        const t = tableFor(String(msg.code ?? "").trim().toUpperCase());
        if (!t) return error("No table has that code. Check it with your DM.", true);
        if (t.members.length >= MAX_MEMBERS) return error("That table is full.", true);
        const m = setToken({ id: makeId(), name: cleanName(msg.name), role: "player", approved: false }, makeToken());
        t.members.push(m);
        save(t);
        sit(t, m);
      },
      resume(msg) {
        if (held("resume")) return;
        const t = tableFor(String(msg.code ?? ""));
        const m = memberByToken(t, msg.token);
        if (!m) { budget.failed("resume", addr); return error("That table is no longer available. Host or join again.", true); }
        sit(t, m);
      },
      // A player lost their seat: the table code and the DM's one-time code seat this device as the same member. The old token stops, the old sockets
      // are closed, and the others at the table are sent what any move to a new device sends. One sentence refuses every cause. Failures cost the address, and
      // the table too (a lockout of its seat codes); every member's hash is compared with no early exit.
      reseat(msg) {
        if (held("reseat")) return;
        const code = String(msg.code ?? "").trim().toUpperCase();
        const typed = String(msg.reseat ?? "").replace(/[\s-]/g, "").toUpperCase();
        const t = tableFor(code, { peek: true });
        const shaped = RESEAT_CODE.test(typed);
        // The first two characters name a member. They are not a secret, so which member a guess is for is no news; what the reply and the work must not
        // say is whether that name is real, so a part no live code carries is hashed once against a dummy and refused as a wrong secret is.
        const part = shaped ? typed.slice(0, 2) : "";
        const mine = (t?.members ?? []).find((m) => m.reseat && m.reseat.part === part && m.reseat.expires > now());
        const lockKey = mine ? `${t.code}/${mine.id}` : null;
        const locked = !!lockKey && budget.blocked("reseatMember", lockKey);
        const r = mine?.reseat;
        const same = timingSafeEqual(seatHash(r?.salt ?? "", shaped ? typed.slice(2) : "x"), Buffer.from(isHex64(r?.hash) ? r.hash : "0".repeat(64), "hex")) && shaped && !!r;
        const hit = same && !locked && mine.approved && mine.role === "player" ? mine : null;
        if (!hit) { if (lockKey) budget.failed("reseatMember", lockKey); return refuse("reseat", RESEAT_REFUSED); }
        tableFor(code);                      // being sat at counts as use
        delete hit.reseat;                   // one use
        setToken(hit, makeToken());
        dropConns(hit, [...conns(hit)], SEAT_MOVED);
        save(t);
        sit(t, hit);
      },
      // The DM's tables, for the start screen: [{ code, name, lastPlayed, online }].
      desk(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("desk")) return;
        const id = deskOf(msg.key);
        if (!id) return refuse("desk", DESK_REFUSED);
        conn.send({ t: "desk", tables: deskTables(id) });
      },
      // Sit down at a table this desk owns, as `resume` does. Whoever is refused is told one sentence, whatever the reason.
      open(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("open")) return;
        const id = deskOf(msg.key), code = String(msg.code ?? "").trim().toUpperCase();
        if (!id || !ownedBy(id, code)) return refuse("open", OPEN_REFUSED);
        const t = tableFor(code);
        const m = t?.members.find((x) => x.role === "dm" && x.approved);
        if (!m || (t.owner !== undefined && t.owner !== id)) return refuse("open", OPEN_REFUSED);     // a table another desk owns is never opened, whatever this desk lists
        if (t.owner === undefined) setOwner(code, id);
        sit(t, m);
      },
      // An old table with no owner joins the desk: the DM's own token proves the seat. Sent with a desk key, seated or not.
      claim(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("claim")) return;
        const id = deskOf(msg.key), code = String(msg.code ?? "").trim().toUpperCase();
        const t = id ? tableFor(code, { peek: true }) : undefined;
        const m = memberByToken(t, msg.token);
        if (!id || !t || !m || m.role !== "dm" || !m.approved || (t.owner !== undefined && t.owner !== id)) return refuse("claim", CLAIM_REFUSED);
        if (!desks.addTable(id, code)) return error("That desk has no room for another table.");
        if (t.owner !== id) setOwner(code, id);
        conn.send({ t: "claimed", code });
      },
      // ---- devices and getting back in (dm-desks.md, step 4). All for a connection that is not seated; keys and codes travel only in these frames. ----
      // A signed-in desk asks for a 9-digit code to type on a new device. One sentence refuses it whatever the cause (a bad key, a desk locked after
      // bad codes, a desk with no room for another device); only a bad key costs the address a failure.
      pair(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("desk")) return;
        const id = deskOf(msg.key);
        if (!id) return refuse("desk", PAIR_ASK_REFUSED);
        if (budget.blocked("pairDesk", id)) return error(PAIR_ASK_REFUSED);
        const made = desks.pairAsk(id);
        if (!made) return error(PAIR_ASK_REFUSED);
        conn.send({ t: "pair", code: made.code, expires: made.expires });
      },
      // A new device types the code: nine digits, the first three of which say which desk's live code is meant. A wrong, spent, out-of-date or locked-out
      // code, and a first part no desk holds, are refused in the same sentence. Every miss is charged to this address, and to the desk the first part
      // names if one does (never to another), so a run of guesses at one code's six secret digits locks that desk's code out and nobody else's.
      pairUse(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("pair")) return;
        const code = String(msg.code ?? "").replace(/\s/g, "");
        let made = null;
        try { made = desks.redeem(code, { label: msg.label, locked: (id) => budget.blocked("pairDesk", id), missed: (ids) => { for (const id of ids) budget.failed("pairDesk", id); } }); } catch { made = null; }
        if (!made) return refuse("pair", PAIR_REFUSED);
        conn.send({ t: "paired", key: made.key });
      },
      // The desk's devices (when each was added and last seen); the asker's own is marked.
      devices(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("desk")) return;
        const list = typeof msg.key === "string" && msg.key.length <= 128 ? desks.deviceList(msg.key) : null;
        if (!list) return refuse("desk", DESK_REFUSED);
        conn.send({ t: "devices", devices: list });
      },
      // Every other device is signed out and the desk key is replaced; the asker keeps working (with the new desk key in the answer, if it held the desk key).
      signOut(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("desk")) return;
        const id = deskOf(msg.key);
        if (!id) return refuse("desk", DESK_REFUSED);
        // The seats first: if one cannot be ended nothing else has changed, the keys still work, and the asker can try again.
        let ended = false; const changed = [];
        try { ended = endSeats(id, conn, changed); } catch { ended = false; }
        if (!ended) return error(SIGNOUT_FAILED);
        let r = null;
        try { r = desks.signOutOthers(msg.key); } catch { return error("The desk could not be saved. Try again."); }
        if (!r) return refuse("desk", DESK_REFUSED);
        // The desk has counted it: the tables changed above now hold the new number (a failure before this leaves them at the old one, so they are rotated again when next read in, never skipped).
        for (const t of changed) { try { t.gen = desks.generation(id); save(t); } catch { /* left at the old number: rotated once more on a later read-in */ } }
        conn.send({ t: "signedOut", removed: r.removed, ...(r.key && { key: r.key }) });
      },
      // Remove one device of the desk: that device's key stops working and nothing else changes (no seat is closed, no seat token rotated; sign out
      // other devices does that). `device` is the random id the device list sends, never a key or a hash. One sentence refuses an id that is unknown,
      // another desk's, this device's own, or the desk key's ("desk": the first device has no entry of its own and only sign-out replaces it).
      removeDevice(msg) {
        if (!desks) return error(DESKS_OFF);
        if (held("desk")) return;
        const w = who(msg.key);
        if (!w) return refuse("desk", DESK_REFUSED);
        const target = typeof msg.device === "string" ? msg.device : "";
        if (!target || target === w.device || !desks.devices(w.desk).some((x) => x.id === target)) return refuse("desk", DEVICE_REFUSED);
        let gone = false;
        try { gone = desks.removeDevice(w.desk, target); } catch { return error("The desk could not be saved. Try again."); }
        if (!gone) return refuse("desk", DEVICE_REFUSED);
        conn.send({ t: "deviceRemoved" });
      },
      // The last resort, only for a connection the server marked as local (index.js: the setting is on, no proxy, a loopback peer, a localhost Host,
      // no forwarded header, a loopback Origin). Every other connection, and an unknown desk, gets one sentence. With no `desk` it lists the desks by
      // their tables; with one it makes a pairing code for it.
      rescue(msg) {
        // The page asks whether to show its rescue panel. The answer is for this connection alone, costs nothing, and is the same bare flag on every other one.
        if (msg.ask === true) return conn.send({ t: "rescue", open: conn.rescue === true && !!desks });
        if (held("rescue")) return;
        if (conn.rescue !== true || !desks) return refuse("rescue", RESCUE_REFUSED);
        if (msg.desk === undefined) {
          const all = desks.ids().slice(0, 100).map((id) => ({ desk: id, tables: deskTables(id).map((x) => ({ code: x.code, name: x.name })), devices: desks.devices(id).length }));
          return conn.send({ t: "rescue", desks: all });
        }
        const id = typeof msg.desk === "string" ? msg.desk : "";
        if (!desks.has(id) || budget.blocked("pairDesk", id)) return refuse("rescue", RESCUE_REFUSED);
        const made = desks.pairAsk(id);
        if (!made) return refuse("rescue", RESCUE_REFUSED);
        conn.send({ t: "pair", code: made.code, expires: made.expires });
      },
      // The DM gives a player a one-time code for a new seat: answered to this connection alone, never to the table. A new code replaces the old one.
      reseatCode(msg) {
        if (me.role !== "dm") return error("Only the DM can give a new seat.");
        const m = table.members.find((x) => x.id === msg.userId && x.approved && x.role === "player");
        if (!m) return error("That player is not at the table.");
        // The member part is told apart from every other live one at this table, so a guess names one member; a full set of parts refuses the ask.
        const taken = new Set(table.members.filter((x) => x !== m && x.reseat && x.reseat.expires > now()).map((x) => x.reseat.part));
        let part = null;
        for (let i = 0; i < 50 && !part; i++) { const p = makeSeatPart(); if (!taken.has(p)) part = p; }
        if (!part) return error("Too many seat codes are waiting at this table. Try again later.");
        const secret = makeSeatSecret(), salt = randomBytes(8).toString("hex");
        m.reseat = { part, salt, hash: seatHash(salt, secret).toString("hex"), expires: now() + RESEAT_TTL_MS };
        save(table);
        conn.send({ t: "reseatCode", userId: m.id, code: part + secret, expires: m.reseat.expires });
      },
      approve(msg) {
        if (me.role !== "dm") return error("Only the DM can let players in.");
        const m = table.members.find((x) => x.id === msg.userId && !x.approved);
        if (!m) return;
        if (msg.ok) {
          if (!m.approved) journal.reset(table, "approve");
          m.approved = true;       // the snapshot names the members who may act, so a new one starts a new file
          // A member who is not connected is sent nothing, and `welcome` would give a seat that has no token in memory one that no device
          // receives (and a hash that could push out a real one, TOKEN_HASHES_MAX): it is made when the member connects (#1426, T179 (4d)).
          if (conns(m).size) tell(m, welcome(table, m));
          for (const c of conns(m)) { sendPacks(table, m, c); sendFull(table, m, c); }
          tell(m, { t: "history", entries: history(table, m, { limit: 50 }), recent: true });
        } else {
          table.members = table.members.filter((x) => x !== m);
          for (const c of conns(m)) c.frameMax?.(0);              // not a member any more: the small frame
          tell(m, { t: "error", error: "The DM declined your request to join.", expired: true });
          online.delete(m.id);
        }
        save(table);
        lobby(table);
      },
      // The DM keeps their own copy of the table. Everything in the game state, and nothing about
      // who is sitting there: no members, no tokens. The table's files come with it as base64 beside
      // their records (`assets`), up to a size limit; what did not fit is listed in `assetsSkipped`.
      export() {
        if (me.role !== "dm") return error("Only the DM can export the table.");
        // One export at a time for a table, and a few at once for the server: each is a frame that waits whole until its DM reads it, so
        // connections that ask and stop reading would otherwise hold one each (T179 (2)). Asked again too soon: told in words, not closed.
        if (exportsWaiting.has(table.code)) return error(EXPORT_TABLE_BUSY);
        if (exportsWaiting.size >= MAX_EXPORTS_WAITING) return error(EXPORT_SERVER_BUSY);
        // The files the game shows and those its world uses go first, so an export over the byte limit leaves out none of them before another.
        const files = exportAssets(table.code, table.state, exportFirst(table.state, table.world));
        const { state: exported, integrity } = exportCampaign(table);
        let modelPack = null;                // the model pack's name, never its files: a table with none has no key (docs/specs/model-packs.md, Decision 2)
        try { modelPack = modelHooks?.saved?.(table.code) ?? null; } catch { /* the export goes without it */ }
        const came = exportCame(table, exported);
        conn.send({ t: "export", table: { code: table.code, exportedAt: new Date().toISOString(), ...(came && { came }), state: exported, ...(integrity && { integrity }), ...(modelPack && { modelPack }), packs: table.packs.map((p) => ({ id: p.id, version: p.version, hash: p.hash, data: p.data, ...(!packOn(p) && { enabled: false }), ...(p.guest && { guest: p.guest }) })), ...(table.homebrew === false && { homebrew: false }), world: table.world ? { id: table.world.id, version: table.world.version, hash: table.world.hash, data: table.world.data, assets: table.world.assets } : null, assets: files.assets, assetsSkipped: files.skipped, assetLimit: files.limit } });
        // Its place is held until the connection has taken the frame (or is gone, or is closed at the deadline). No `drained`: no place held.
        const read = conn.drained?.(exportDrainMs);
        if (typeof read?.then === "function") {
          const code = table.code, release = () => { exportsWaiting.delete(code); };
          exportsWaiting.add(code);
          read.then(release, release);
        }
      },
      // The client noticed it missed an update and wants the whole view again.
      sync() {
        if (!me.approved) return error("Waiting for the DM to let you in.");
        sendPacks(table, me, conn);
        sendFull(table, me, conn);
      },
      history(msg) {
        if (!me.approved) return error("Waiting for the DM to let you in.");
        // One fight's blow-by-blow (docs/specs/table-ui.md, Decision 5): the answer names the fight.
        if (msg.fight !== undefined) {
          if (!Number.isInteger(msg.fight)) return error("Name a fight by its number.");
          return conn.send({ t: "history", fight: msg.fight, ...fightHistory(table, me, msg.fight) });
        }
        // The answer names the types asked for, so a client with several requests out can tell them apart.
        const types = Array.isArray(msg.types) ? msg.types.filter((x) => typeof x === "string").slice(0, 20) : undefined;
        conn.send({ t: "history", entries: history(table, me, msg), ...(types && { types }) });
      },
      act(msg) {
        const re = messageId(msg.id);
        if (re === null) return conn.send({ t: "error", error: "That message id cannot be used.", code: "bad-id" });
        // With no id this is `error`, byte for byte.
        const no = (text, code = "refused") => (re === undefined ? error(text) : conn.send({ t: "error", error: text, re, code }));
        if (!me.approved) return no("Waiting for the DM to let you in.", "not-seated");
        const action = msg.action;
        if (!action || typeof action !== "object" || typeof action.type !== "string") return no("That isn't an action.", "invalid");
        const cap = me.role === "dm" && MAP_ACTIONS.has(action.type) ? MAX_MAP_ACTION_BYTES : MAX_ACTION_BYTES;
        if (Buffer.byteLength(JSON.stringify(action)) > cap) return no("That action is too large.", "too-large");
        // Which packs the table holds is the server's to say: `state.packs` follows the `pack` message, never an action.
        if (action.type === "setPacks") return no("A table's packs are changed with the pack message.");
        // The index of the table's world is the server's to record, from a pack the DM sent with the world message (docs/specs/travel.md, Decision 2).
        if (action.type === "worldIndex") return no("A table's world is loaded with the world message.");
        // Players can only ever claim a character for themselves, under their own name.
        if (action.type === "claim" && me.role !== "dm") { action.user = me.id; action.userName = me.name; }
        // Out of character, a player's line is signed with the name they joined by, never one they send.
        if (action.type === "say") {
          if (me.role === "dm") delete action.userName; else action.userName = me.name;
          const t0 = now(), times = (saidAt.get(me) ?? []).filter((t) => t > t0 - 60_000);
          saidAt.set(me, times);                   // kept beside the member, never saved or sent
          if (times.length >= MAX_SAYS_PER_MINUTE) return no("You are speaking too fast. Wait a moment.");
          times.push(t0);
        }
        // A ping is signed with the name the member joined by, and at most one a second each: nothing is saved of it, so only the link is guarded.
        if (action.type === "ping") {
          if (me.role === "dm") delete action.userName; else action.userName = me.name;
          const t0 = now();
          if (pingedAt.has(me) && t0 - pingedAt.get(me) < PING_GAP_MS) return no("You are pinging too fast. Wait a moment.");
          pingedAt.set(me, t0);
        }
        // A note from the DM goes to someone sitting at this table as a player. The engine knows only ids.
        if (action.type === "note" && me.role === "dm" && !table.members.some((m) => m.approved && m.role === "player" && m.id === action.to)) return no("That player isn't at this table.");
        // A map drawn in the atlas shows a picture the table has: the engine cannot look, the store can (travel.md, W5b).
        if (action.type === "atlasEdit" && me.role === "dm" && action.op === "node" && action.do === "add" && typeof action.image === "string" && hasAsset && !hasAsset(table.code, action.image)) return no("That picture isn't a file of this table.");
        let res;
        // The fill (docs/specs/travel.md, Decision 2): an action that enters a battle place for the first time, or puts one
        // back as prepared, carries the world pack's map of it, put in here. A `map` the client put in such an action is
        // dropped first: the server never plays a client's map where the pack has one. The size above was checked on what
        // the client sent; what is applied and recorded is the action as filled.
        let filled;
        try { filled = fillMap(table.state, action, atlasOf(table, action?.type === "resetPlace" || action?.stale === "reset"), me.role); } catch (err) { crashed(table.code, action?.type, me.role, err, { table, me, action }); return no("The table couldn't make sense of that action.", "failed"); }
        // A module's maps, encounters and start scene are the table's to put in a `stage`, from its own copies (adventure.js, `fillStage`): what
        // the client put in the fields the table fills is replaced. A module the table has no file of is the filler's sentence.
        // A table server that keeps no module files (a test's createTables) does not fill: the DM's own `stage` goes to the engine as sent.
        if (tableFills(filled) && me.role === "dm" && moduleFiles) { try { filled = fillStage(table.state, moduleData(table), filled, ownPacks(table.packs)); } catch (err) { return no(String(err?.message ?? err).slice(0, 300)); } }
        // #2439: `byDM` words the DM's Undo list (history.js); only the DM's connection may say it.
        if (me.role !== "dm" && filled?.byDM !== undefined) { const { byDM: _, ...rest } = filled; filled = rest; }
        // Taken before every action: for the undo history (claiming a seat is not undone), and to
        // put the game back if the engine throws part way through (review #132, L6).
        const ticket = journal.before(table);        // never throws, never waits for the disk
        const was = mark(table.state), before = undoable(filled) ? was : null;
        const pingWas = action.type === "ping" ? JSON.stringify(was.tree) : null;
        // A crossing into a place nobody has visited (spec C4, decision 7) asks `ctx.nodeMap` for the pack's map of it, any action may end in
        // one. The maps lent are kept with the journal line, so a replay is lent the same ones (journal.js, `maps`) and the record is exact.
        const lent = {};
        const at = records?.at(table);        // where the characters' histories stand before the action (chars.js)
        const nodeMap = (id) => { const m = nodeMapOf(table.state, id, atlasOf(table)); if (m !== undefined) lent[id] = structuredClone(m); return m; };
        try {
          res = engine.apply(table, table.state, filled, { role: me.role, userId: me.id, nodeMap });
        } catch (err) {
          putBack(table.state, was);
          crashed(table.code, filled?.type, me.role, err, { table, me, action: filled });
          return no("The table couldn't make sense of that action.", "failed");   // malformed input, not a rules refusal
        }
        if (!res.ok) { bump(refusalCount, filled?.type); return no(res.error); }
        if (action.type !== "ping") noteAccepted(table, filled, res.events, { was, at, step: !!before });
        // Journalled after the timeline is capped, so its hash is of the state the table now holds. A ping that changed nothing is not journalled.
        if (action.type !== "ping" || JSON.stringify(mark(table.state).tree) !== pingWas) journal.accepted(ticket, { role: me.role, uid: me.id, action: filled, ...(Object.keys(lent).length && { maps: lent }) });
        // The answer or the end of a question a gone seat's hero waited on frees the hero now (releaseSeatless); its `released` event goes out with this action's.
        const freed = settle(table, false);
        if (freed.length) res.events = res.events.concat(freed);
        // A ping is no activity that keeps a table awake and nothing of it is kept, so it is neither touched nor saved, unless the passes that
        // follow every action changed the game (a tile made out under the light rule, say): then it is saved like any other change.
        if (action.type !== "ping" || JSON.stringify({ ...table.state, timeline: null }) !== pingWas) { touch(table); save(table); }
        if (before) tellUndo(table);
        broadcast(table, res.events);
        // The level range and the other rules change what an offer's report says.
        if (filled.type === "setting") { frames(table); if (table.members.some((m) => m.offer)) lobby(table, true); }
        if (re !== undefined) conn.send({ t: "ack", re });      // after the update, so the sender has what it did when it reads this
      },
      // A player, seated or still waiting, offers a character from their device: { t: "offer", character: <the character file, or its text> }.
      // Nothing the file says of itself is trusted: it is parsed here, its history is verified here and the report is made here.
      offer(msg) {
        const t = table, m = me;
        if (m.role !== "player") return error("The DM adds characters with setSheet.");
        if (!takesOffers(t)) return error("This table does not take characters people bring. Ask the DM.");
        if (barred(t, m)) return error("You already have a character.");
        const from = conn.addr ? `${t.code} ${conn.addr}` : m;
        if (offeredAt.has(from) && now() - offeredAt.get(from) < OFFER_GAP_MS) return error("You have just offered a character. Wait a few seconds.");
        for (const [k, at] of offeredAt) if (now() - at >= OFFER_GAP_MS) offeredAt.delete(k);
        offeredAt.set(from, now());
        let text = msg.character;
        if (typeof text !== "string") { try { text = JSON.stringify(text); } catch { text = null; } }
        const parsed = parseCharacterFile(text);
        if (!parsed.ok) return error(`That character can't be offered. ${parsed.problems[0]}`);
        const file = parsed.file;
        if (file.sheet.trainedArmour !== undefined) return error("Training in armour is the DM's to grant. Offer the character without it and ask the DM.");
        const full = () => !m.offer && t.members.filter((x) => x.offer).length >= OFFERS_HELD;
        if (full()) return error("The DM can't take an offer right now.");
        const offer = { file, allow: [], history: file.blocks?.length ? null : { verdict: "none", consistent: true } };
        latestOffer.set(m, offer);
        const keep = () => {
          if (barred(t, m)) return dropped(m, offer);      // they got one while the history was being verified
          // Asked again here: other offers may have been kept while a history was verified.
          if (full()) return tell(m, { t: "error", error: "The DM can't take an offer right now." });
          try { offer.own = ownReport(file, untrusted(offer.history)); } catch { return tell(m, { t: "error", error: "That character could not be checked." }); }
          dropEngineOffer(t, m);
          m.offer = offer;
          delete m.answer;
          save(t);
          tell(m, waiting(m));
          lobby(t, true);
        };
        if (offer.history) return keep();
        // A signed history takes a moment (Web Crypto). The seat may be gone by then, a later offer made, or the table's trust list changed.
        const asked = String(trustedOf(t));
        Promise.resolve(records && judgeFor(t, file))
          .then((history) => {
            if (!t.members.includes(m) || latestOffer.get(m) !== offer) return;
            offer.history = history;
            keep();
            if (String(trustedOf(t)) !== asked) judgeAgain(t);
          })
          .catch((err) => console.error(`Table ${t.code}: an offer could not be checked: ${String(err?.message ?? err).slice(0, 200)}`));
      },
      // The DM's review of one offer: { t: "offerResult", userId, file, ok?, allow?, choices?, coins?, hold?, ack?, note? }. `file` names the offer the DM saw (the
      // summary's hash): an answer to an offer since replaced changes nothing. With no `ok` it only keeps the
      // Allow or Deny of each carried piece (`allow`: the report's keys that are allowed; every other piece is denied). `ok: false` declines, with a note of
      // 80 letters. `ok: true` admits: `choices`, `coins` (copper pieces) and `hold` as compat.js `playingCopy` takes them, `ack` the tick on the history.
      offerResult(msg) {
        if (me.role !== "dm") return error("Only the DM can answer an offered character.");
        const t = table, m = t.members.find((x) => x.id === msg.userId && x.offer);
        if (!m) return error("Nothing has been offered by that player.");
        const o = m.offer;
        if (msg.file !== entryHash(o.file)) { lobby(t, true); return error("That player has offered another character since. Read the new one and answer again."); }
        // { trust: { key, on } }: the DM's tick on a server that signed this offer. It answers nothing else, and nobody but the DM is told of it.
        if (msg.trust !== undefined) {
          const { key, on } = isRecord(msg.trust) ? msg.trust : {};
          if (typeof on !== "boolean" || !signersOf(t, o.history).some((s) => s.key === key)) { lobby(t, true); return error("Trust names a server that signed this character."); }
          const others = trustedOf(t).filter((k) => k !== key);
          if (on && others.length >= TRUSTED_MOST) return error(`A table trusts at most ${TRUSTED_MOST} servers. Untick one first.`);
          t.trusted = on ? [...others, key] : others;
          save(t);
          return judgeAgain(t);
        }
        if (msg.ok === true && judging.has(o)) return error("That character is still being checked. Press Accept again.");
        let ticked = null;
        if (msg.allow !== undefined) {
          const can = withPacks(t, () => reportOf(t, o)).filter((d) => d.can.includes("allow")).map((d) => d.key);
          if (!Array.isArray(msg.allow) || !msg.allow.every((k) => can.includes(k))) { lobby(t, true); return error("Allow names pieces this character carries."); }
          ticked = [...new Set(msg.allow)];
        }
        if (ticked && msg.ok !== true) o.allow = ticked;      // kept for the review; an Accept stores it only when the character is in
        const note = typeof msg.note === "string" ? msg.note.trim().slice(0, 80) : "";
        if (msg.ok === undefined) { save(t); tell(m, waiting(m)); return lobby(t, true); }
        if (msg.ok !== true) {
          const report = told(o);
          delete m.offer;
          answered(m, { t: "offerResult", status: "refused", name: o.file.sheet.name, report, note: note || "The DM declined this character." });
          save(t);
          return lobby(t, true);
        }
        if (!takesOffers(t)) return error("This table is set to new characters only.");
        // The allowed pieces join the list before the character does, so its sheet is made and admitted with them; a refusal takes them out again.
        // An Accept lets in exactly what its own message ticks: what was ticked before counts for nothing, and no `allow` means none.
        const kept = o.allow;
        o.allow = ticked ?? [];
        const plan = o.allow.length ? guestPlan(t, o) : null;
        if (plan?.problem) { o.allow = kept; return error(plan.problem); }
        const had = t.packs, before = plan && packsSeen(t);
        if (plan) { t.packs = plan.packs; o.allow = plan.keys; }
        let done = false;
        try { done = scoped(t, () => admitOffer(msg, t, m, o, note, plan, before)); } finally { if (!done) { t.packs = had; o.allow = kept; } }
        if (!done) lobby(t, true);      // the DM is sent the offers as they stand
      },
    };
    // The rest of an accepting `offerResult`, run with the table's packs lent, the newly allowed ones included. True once the character is in.
    function admitOffer(msg, t, m, o, note, plan, before) {
        const report = reportOf(t, o), choices = isRecord(msg.choices) ? { ...msg.choices } : {};
        for (const k of plan?.keys ?? []) delete choices[k];      // let in: nothing is left to decide of it
        // A homebrew piece is denied unless allowed (the owner, 15 November 2026): it is taken off, or stood in for, without the DM saying so for each.
        for (const d of report) if (d.kind === "missing" && d.thing.id.startsWith("hb-") && choices[d.key] === undefined) choices[d.key] = d.can.includes("without") ? "without" : "stand-in";
        if (msg.ack === true && report.some((d) => d.key === "history" && d.tick)) choices.history = "accept";
        const copy = playingCopy(o.file, tableSide(t, o), { choices, coins: msg.coins, hold: msg.hold });
        // A choice that no longer fits: the DM is sent the offers as they stand, then told in words.
        if (!copy.ok) { error(copy.problems.slice(0, 3).join(" ").slice(0, 600)); return false; }
        const theirs = broughtBy(t, o.file);
        const removed = copy.parked.filter((p) => p.id?.startsWith("hb-")).map((p) => String(p.name).slice(0, 80));
        const action = { type: "admit", user: m.id, userName: m.name, sheet: copy.sheet, ack: true, coins: copy.coins, ...(theirs.length && { companions: theirs }), ...(removed.length && { removed }),
          standIns: copy.adjustments.slice(0, 60).map((a) => `${a.what}: ${a.from} to ${a.to}. ${a.why}`.slice(0, 300)) };
        dropEngineOffer(t, m);      // in a game saved with both, before this server took the older one off
        // As `act` does for any action; the server built this one, so the cap on a client's action does not apply to it.
        if (plan?.added.length) journal.reset(t, "packs");
        const ticket = journal.before(t), was = mark(t.state), at = records?.at(t);
        let res;
        try { res = engine.apply(t, t.state, action, { role: me.role, userId: me.id }); }
        catch (err) { putBack(t.state, was); crashed(t.code, "admit", me.role, err, { table: t, me, action }); error("The table couldn't make sense of that character."); return false; }
        if (!res.ok) { error(res.error); return false; }
        // The history goes on from the file's (chars.js `bring`). A broken chain is refused by `playingCopy` before this.
        const arrival = o.history?.verdict === "broken" ? null : { file: o.file, from: joinedFrom(o.history), adjusted: Math.min(copy.adjustments.length, 999) };
        noteAccepted(t, action, res.events, { was, at, step: true, arrival });
        journal.accepted(ticket, { role: me.role, uid: me.id, action });
        // Now that they are in, the owner is told which of the table's own pieces took a stand-in's place (#2267).
        const own = told(o).map((d) => { const u = copy.used?.find((x) => x.key === d.key); return u ? { ...d, detail: `${d.detail} You were admitted with ${u.name}.` } : d; });
        // What the send-off needs of the file it came in: its own homebrew, what was left aside and what was stood in for.
        const inNow = heroesIn(t.state).get(res.events.find((e) => e.type === "admitted")?.id);      // the one just let in: the player may have others (#2342)
        if (inNow) (t.came ??= {})[inNow.id] = { ...cameOf(inNow), user: m.id, player: m.name, file: o.file, parked: copy.parked.map(({ kind, id, name, coins }) => (kind === "coins" ? { kind, coins } : { kind, id, name })), standIns: standInsMade(o.file, copy.sheet) };
        // What of their own file was not brought in (coins and items held back at customs, things the table lacks): told to its owner alone.
        const parked = copy.parked.map(({ kind, name, coins }) => (kind === "coins" ? { kind, coins } : { kind, name }));
        delete m.offer;
        latestOffer.delete(m);      // one still being verified is dropped: the player now has a character
        touch(t);
        const answer = { t: "offerResult", status: copy.adjustments.length ? "changed" : "accepted", name: o.file.sheet.name, report: own, ...(parked.length && { parked }), ...(note && { note }) };
        if (!online.has(m.id)) m.answer = answer;
        save(t);
        tellUndo(t);
        for (const id of plan?.added ?? []) tellPacks(t, { op: "add", id, guest: true }, before);      // before the game that names what is in them
        broadcast(t, res.events);
        tell(m, answer);
        if (!m.approved) handlers.approve({ userId: m.id, ok: true });
        else lobby(t, true);
        return true;
    }
    // The DM takes back the last action, or takes it again. Everything returns as it was,
    // the dice seed too, so a redo gives exactly the same result.
    for (const [kind, done] of [["undo", "undone"], ["redo", "redone"]]) {
      handlers[kind] = () => {
        if (me.role !== "dm") return error(`Only the DM can ${kind}.`);
        const can = kind === "undo" ? undoOf(table).list().length : undoOf(table).listRedo().length;
        const ticket = can ? journal.before(table) : null;       // nothing to take back writes nothing
        const step = undoOf(table)[kind](table.state, records?.at(table));
        if (!step) return error(`Nothing to ${kind}.`);
        journal.restored(ticket, kind, { role: me.role, uid: me.id });
        clock.drop(table.code);       // a question that comes back waits in full
        resyncPacks(table);
        dirtyHistory.add(table.code);
        records?.moved(table, step.ref, undoOf(table).refs());
        save(table);
        tellUndo(table);
        resend(table, { dm: { type: done, label: step.label }, players: step.shown ? { type: done, label: step.shown } : null });
        frames(table);
        freeSeatless(table);
      };
    }

    // The DM takes the table back to the start of the last fight or to the last rest (docs/specs/table-ui.md,
    // Decision 1). Not an action: like undo it changes the history, and it is one step that undo takes back.
    // The dice go on from where they are, so the fight fought again rolls new dice.
    handlers.rewind = (msg) => {
      if (me.role !== "dm") return error("Only the DM can rewind.");
      const to = msg.to;
      if (to !== "fight" && to !== "rest") return error("Rewind to the start of the fight or to the last rest.");
      const ticket = undoOf(table).pins()[to] ? journal.before(table) : null;
      const step = undoOf(table).rewind(table.state, to, records?.at(table));
      if (!step) return error(to === "fight" ? "No fight to go back to." : "No rest to go back to.");
      journal.restored(ticket, "rewind", { role: me.role, uid: me.id, to });
      resyncPacks(table);
      dirtyHistory.add(table.code);
      records?.moved(table, step.ref, undoOf(table).refs());
      touch(table);
      save(table);
      tellUndo(table);
      resend(table, { dm: { type: "rewound", to, label: step.label }, players: { type: "rewound", to } });
      frames(table);
      freeSeatless(table);
    };

    // The DM adds, updates or removes one of the table's homebrew packs (docs/specs/homebrew.md, Decision 3).
    //   { t: "pack", op: "add" | "update", pack: <the pack document, or its JSON text> }   { t: "pack", op: "remove", id }
    // The order of the checks: who; the size, before anything is parsed; the registry's budget and strict lint (`loadPack`); the id
    // and version; the four-pack limit and the cross-pack id rules (`overlayOf` on the set the table would have); what a removal or
    // an update would take from what is in play; the hash; then `setPacks` through the engine; and only when that has succeeded is
    // the table's record changed. A refusal at any step changes nothing: not the record, not the state, not what members have.
    // This handler runs outside `scoped`: it changes the packs, and an overlay is never swapped while one is installed.
    handlers.pack = (msg) => {
      if (me.role !== "dm") return error("Only the DM can change the table's packs.");
      const t = table, op = msg.op;
      const toggle = op === "switch" || op === "homebrew";
      if (op !== "add" && op !== "update" && op !== "remove" && !toggle) return error("Say what to do with the pack: add, update or remove.");
      if (toggle && typeof msg.on !== "boolean") return error("Say whether to switch the pack on or off.");
      // The budget of pack messages is the table's, spent only by its seated DM (a frame from anyone else never gets this far).
      if (!allowPack(t.code)) return error(LIMIT_MESSAGE);
      const refuse = (problems, extra = {}) => {
        const list = problems.slice(0, PACK_PROBLEMS_SHOWN).map((x) => String(x).slice(0, 300));
        conn.send({ t: "error", error: new PackError(list).message, problems: list, ...extra });
      };
      if (installed() !== null) return error("The table couldn't make sense of that pack message.");       // never swap packs under an overlay
      // What the engine is to have after this message: `setPacks` through apply, and only then does the record change.
      const setPacks = (use) => {
        const was = mark(t.state);
        let res;
        try { res = engine.apply(t, t.state, { type: "setPacks", packs: named(use) }, { role: me.role, userId: me.id }); }
        catch (err) { putBack(t.state, was); crashed(t.code, "setPacks", me.role, err, { table: t, me, action: { type: "setPacks" } }); res = { ok: false, error: "The table couldn't make sense of that pack message." }; }
        if (!res.ok) error(res.error);
        return res.ok;
      };
      // The DM's switches: one pack (`switch`, with its id), or all of them (`homebrew`). Switching off is refused while anything uses what
      // would go, as removal is.
      if (toggle) {
        let packs = t.packs, homebrewOff = t.homebrew === false;
        if (op === "switch") {
          const found = packOf(t.packs, msg.id, msg.guest);
          if (!found) return error("That pack is not on this table.");
          packs = t.packs.map((p) => (p === found ? switched(p, msg.on) : p));
        } else {
          if (!t.packs.length) return error("This table has no homebrew packs to switch.");
          homebrewOff = !msg.on;
        }
        const next = { packs, ...(homebrewOff && { homebrew: false }) };
        const use = inUsePacks(next), going = inUsePacks(t).filter((p) => !packOf(use, p.id, !!p.guest));
        const uses = going.flatMap((p) => usedBy(t, p)).slice(0, 8);
        if (uses.length) return refuse([`${op === "switch" ? `The pack "${msg.id}" is in use and cannot be switched off yet` : "Homebrew is in use and cannot be switched off yet"}: ${uses.join("; ")}.`], { blockers: uses });
        if (!vetPacks(use).ok) return error("Those packs could not be switched on together.");
        const before = packsSeen(t);
        if (!setPacks(use)) return;
        t.packs = packs;
        if (homebrewOff) t.homebrew = false; else delete t.homebrew;
        journal.reset(t, "packs");
        // As after a removal: an undo step could bring back a creature of a pack that is off.
        if (going.length) { undoOf(t).clear(); dirtyHistory.add(t.code); }
        touch(t);
        save(t);
        if (going.length) tellUndo(t);
        broadcast(t, []);
        return tellPacks(t, op === "switch" ? { op, id: msg.id, on: msg.on, ...(msg.guest === true && { guest: true }) } : { op, on: msg.on }, before);
      }
      // The checks against the other packs take all of them, switched off or not, so that switching one on can never fail.
      // An add or an update is weighed against the table's own packs; the guest store gives way to it (below).
      const mine = ownPacks(t.packs), loadedAll = inUsePacks(t).length === t.packs.length ? cacheOf(t).loaded.filter((p) => !p.guest) : undefined;
      let id, record = null, gone = null;
      if (op === "remove") {
        id = msg.id;
        gone = packOf(t.packs, id, msg.guest);
        if (!gone) return error("That pack is not on this table.");
      } else {
        let data = msg.pack;
        if (typeof data === "string") {
          if (Buffer.byteLength(data) > MAX_PACK_TEXT_BYTES) return error(`That pack is too large: a pack may be at most ${MAX_PACK_BYTES} bytes.`);
          try { data = JSON.parse(data); } catch (err) { return refuse([`pack: is not JSON (${err.message})`]); }
        } else if (data === null || typeof data !== "object") return error("Send the pack as a JSON document.");
        // The checks themselves are the rules package's (content/packs.js vetAdd / vetUpdate); how a refusal is sent is the server's.
        const v = (op === "add" ? vetAdd : vetUpdate)(mine, data, { loaded: loadedAll });
        if (!v.ok) {
          if (v.form === "error") return error(v.problems[0]);
          return refuse(v.problems);
        }
        id = v.pack.id;
        record = v.record;
      }
      // A removal is refused while anything in the game uses the pack (an update cannot drop entries, so it takes nothing away).
      if (op === "remove") {
        const uses = usedBy(t, gone);
        if (uses.length) return refuse([`The pack "${id}" is in use and cannot be removed yet: ${uses.join("; ")}.`], { blockers: uses });
      }
      const first = !t.packs.length;                                  // the first pack turns the table's Homebrew setting on
      let next = op === "remove" ? t.packs.filter((p) => p !== gone) : op === "update" ? t.packs.map((p) => (p.id === id && !p.guest ? switched(record, packOn(p)) : p)) : [...t.packs, record];
      // Where the table's new pack holds a piece a character brought, the table's version plays.
      if (record) {
        next = shadowGuests(next, new Set(entryIds(record.data)));
        if (!vetPacks(next.map((p) => switched(p, true))).ok) return refuse([`The pack "${id}" cannot be on this table beside the characters' homebrew. Remove the characters' pack it repeats, then add it again.`]);
      }
      const before = packsSeen(t);
      if (!setPacks(inUsePacks({ packs: next, homebrew: first ? undefined : t.homebrew }))) return;
      t.packs = next;                                                // the record changes only now: the table is told next
      if (first || !next.length) delete t.homebrew;
      delete t.takenDown;
      journal.reset(t, "packs");                                     // the journal's file began from a state that no longer holds
      delete t.packsDropped;                                         // the DM has dealt with the packs that were dropped at load
      // A removed pack's creatures are gone, but an undo step could bring one back: the undo history is cleared (and the DM told).
      if (op === "remove") { undoOf(t).clear(); dirtyHistory.add(t.code); }
      touch(t);
      save(t);
      if (op === "remove") tellUndo(t);
      broadcast(t, []);
      tellPacks(t, { op, id, ...(record && { version: record.version }), ...(gone?.guest && { guest: true }) }, before);
    };

    // The DM loads or replaces the table's world (docs/specs/travel.md, Decision 2): { t: "world", pack: <the world pack, or its JSON text> }.
    // The order of the checks: who; the table's pack budget (shared with `pack`); the size; the rules' budget and linter (`loadWorld`, with
    // the table's homebrew lent, so a table of a homebrew monster may name it); then the engine's own refusals, tried on a copy of the game
    // (`worldIndex` is refused in a fight, on a journey, or for an older version), all before any file is stored; then the pictures go into
    // the table's store (a picture the table's last world had, byte for byte, is used again); then `worldIndex` through the engine; and only
    // then the record changes. A refusal at any step changes nothing: not the record, the state, the store or what anyone has. On success the
    // DM's undo history is cleared (a step could not be undone across a different world), the pictures of the last world nothing shows any
    // more are let go, and the DM is told. Players are told nothing: their view has no world (W4 sends them the places they know).
    handlers.world = (msg) => {
      if (me.role !== "dm") return error("Only the DM can load a world.");
      const t = table;
      if (!allowPack(t.code)) return error(LIMIT_MESSAGE);
      const refuse = (problems) => {
        const list = problems.slice(0, WORLD_PROBLEMS_SHOWN).map((x) => String(x).slice(0, 300));
        conn.send({ t: "error", world: true, error: `The world pack was refused. ${list.slice(0, 3).join(" ")}${list.length > 3 ? ` (and ${problems.length - 3} more)` : ""}`, problems: list });
      };
      let data = msg.pack;
      if (typeof data === "string") { if (Buffer.byteLength(data) > WORLD_FRAME_BYTES) return refuse([`It is too large: a world pack may be at most ${MAX_WORLD_BYTES} bytes.`]); }
      else if (!isRecord(data)) return refuse(["Send the world pack as a JSON document."]);
      const r = loadWorld(data);
      if (!r.ok) return refuse(r.problems);
      // A name every object has is no id for a world: an event that carries it as `id` is looked up among the creatures (`s.entities.constructor` is the Object function), and the load threw (#1401, DEBT T176).
      if (typeof r.pack.world?.id === "string" && Reflect.has(Object.prototype, r.pack.world.id)) return refuse([`The world's id "${r.pack.world.id}" is a name every object has: give it another.`]);
      const pictures = Object.entries(r.pack.assets ?? {});
      if (pictures.length && !importAssets) return refuse(["This server keeps no files, so a world with pictures cannot be loaded here."]);
      const ctx = { role: me.role, userId: me.id };
      // The engine's refusals, on a copy, before any file is stored (the pictures' ids are not known yet: stand-ins are used).
      const trial = engine.apply(t, structuredClone(t.state), { type: "worldIndex", index: indexOf(storedWorld(r.pack, Object.fromEntries(pictures.map(([k]) => [k, `trial-${k}`]))), r.hash) }, ctx);
      if (!trial.ok) return refuse([trial.error]);
      let stored = { assets: {}, added: [] };
      if (pictures.length) {
        stored = importAssets(t.code, pictures.map(([key, a]) => ({ key, data: a.data, name: a.name ?? key })), t.world?.assets ?? {});
        if (!stored.ok) return refuse([stored.error]);
      }
      const ids = Object.fromEntries(Object.entries(stored.assets).map(([k, a]) => [k, a.id]));
      const kept = storedWorld(r.pack, ids), index = indexOf(kept, r.hash);
      const was = mark(t.state);
      let res;
      try { res = engine.apply(t, t.state, { type: "worldIndex", index }, ctx); }
      catch (err) { putBack(t.state, was); crashed(t.code, "worldIndex", me.role, err, { table: t, me, action: { type: "worldIndex" } }); res = { ok: false, error: "The table couldn't make sense of that world." }; }
      if (!res.ok) { dropAssets(t.code, stored.added); return refuse([res.error]); }
      const before = t.world;
      t.world = { id: index.id, version: index.version, hash: r.hash, data: kept, assets: stored.assets };
      delete t.worldDropped;
      if (before?.assets) {
        const now = new Set(Object.values(stored.assets).map((a) => a.id)), shown = picturesShown(t.state);
        dropAssets(t.code, Object.values(before.assets).map((a) => a?.id).filter((id) => typeof id === "string" && !now.has(id) && !shown.has(id)));
      }
      journal.reset(t, "world");
      undoOf(t).clear(); dirtyHistory.add(t.code);
      touch(t);
      save(t);
      tellUndo(t);
      broadcast(t, res.events);
      tellWorld(t, r.warnings);
    };

    // A member asks for the data of one pack (the client keeps packs by hash and asks only for what it lacks). Rate limited per member.
    handlers.packData = (msg) => {
      if (!me.approved) return error("Waiting for the DM to let you in.");
      if (!allowPackData(me.id)) return error(LIMIT_MESSAGE);
      const p = typeof msg.id === "string" ? packOf(me.role === "dm" ? table.packs : inUsePacks(table), msg.id, msg.guest) : undefined;
      if (!p) return error("That pack is not on this table.");
      conn.send(packDataMessage(me, p));
    };

    // A player takes their character home: { t: "take", actor?, ok?, seen?, kept?, close? }. With no `ok` it opens the send-off (or says where it stands); `ok: false` closes it
    // and changes nothing; `ok: true` with `seen` (of the last `takeResult`) makes the file, once the DM has ticked, the wait has run out or no DM is at the table.
    // The file is the end of it: the hero leaves the game in the same step, and the file waits on the member until the client says it has it (`leave` with `kept`, or
    // `take` with `close` when the player stays). It is handed out only once the table that says so is written.
    handlers.take = (msg) => {
      const t = table, m = me;
      if (m.role === "dm") return error("A character is taken home by the player who plays it.");
      if (!m.approved) return error("Waiting for the DM to let you in.");
      // The device has the file and the player stays: the seat holds it no longer, and it is not sent again.
      if (msg.close === true) {
        if (m.take?.done) { delete m.take; save(t); lobby(t, true); }
        return;
      }
      // A file made is not taken back. Given another hero since, and saying the file is kept, the player may send that one home too.
      if (m.take?.done && !(msg.ok === undefined && msg.kept === true && heldBy(t, m).length)) return conn.send(takeMessage(t, m));
      // An `actor` that is not the sender's is refused as one that does not exist, and changes nothing: a file held stays held.
      if (msg.ok === undefined && msg.actor !== undefined && !heldBy(t, m).some((x) => x.id === msg.actor)) return error("You have no character here to take home.");
      if (m.take?.done) delete m.take;
      if (msg.ok === false) {
        if (m.take) { dropTake(m); save(t); lobby(t, true); }
        return;
      }
      if (msg.ok !== true) {
        const heroes = heldBy(t, m), e = msg.actor === undefined ? heroes[0] : heroes.find((x) => x.id === msg.actor);
        if (!e) return error("You have no character here to take home.");
        if (!m.take || m.take.id !== e.id) m.take = { id: e.id, at: now(), name: e.sheet.name };
        const v = takeView(t, m);
        takesTold.set(m.take, readingOf(m, v));
        save(t);
        tell(m, takeMessage(t, m, v));
        return lobby(t, true);
      }
      if (!m.take) return error("Ask to take your character home first.");
      const v = takeView(t, m);
      if (!v) { dropTake(m); save(t); lobby(t, true); return; }
      const said = takeMessage(t, m, v);
      if (said.status === "waiting") return error(`Your DM has ${said.wait} seconds to answer.`);
      if (msg.seen !== v.seen) return tell(m, { ...said, changed: true });
      if (!v.copy.ok) return error(`That can't be taken home as it is ticked. ${v.copy.problems[0]}`.slice(0, 300));
      // Tried on a copy first: nothing is signed for a hero who cannot leave.
      const gone = { type: "remove", actor: v.e.id, sentTo: m.name }, ctx = { role: "dm", userId: m.id, host: true };
      const pocket = Object.values(v.e.pocket ?? {}).map((x) => x.name);
      const cant = pocket.length ? `${pocket.join(", ")} ${pocket.length > 1 ? "are" : "is"} in a pocket dimension. Recall ${pocket.length > 1 ? "them" : "it"}, or dismiss ${pocket.length > 1 ? "them" : "it"} forever, then confirm again.` : CANT_LEAVE;
      if (!engine.apply(t, structuredClone(t.state), gone, ctx).ok) return error(cant);
      // All that this step changes, to put back if the table cannot be written.
      const was = mark(t.state), before = structuredClone({ chars: t.chars, came: t.came, seq: t.seq }), heads = records?.holdHeads();
      const undone = () => {
        putBack(t.state, was);
        for (const [k, x] of Object.entries(before)) if (x === undefined) delete t[k]; else t[k] = x;
        delete m.take.done;
        heads?.(false);
      };
      let res;
      try {
        const made = takeFile(t, m, v);
        if (!made.ok) { undone(); return error(`The file could not be made. ${made.problems[0]}`.slice(0, 300)); }
        res = engine.apply(t, t.state, gone, ctx);
        if (!res.ok) { undone(); return error(cant); }
        m.take.done = { name: made.file.sheet.name, file: characterFileText(made.file) };
        delete t.came?.[v.e.id];
        // Past the number the undo history was last written with: read in after a crash, that history cannot bring the hero back.
        t.seq = (t.seq ?? 0) + 1;
        if (writeNow && !writeNow(t)) {
          undone(); save(t);
          return error("The table could not be saved, so nothing has changed: your character is still here. Try again in a minute.");
        }
      } catch (err) { undone(); throw err; }
      heads?.(true);
      // No undo or rewind goes back past a hero who has left with their file, or there would be two.
      undoOf(t).clear(); dirtyHistory.add(t.code);
      journal.reset(t, "sendoff");
      touch(t);
      tell(m, takeMessage(t, m));
      broadcast(t, res.events);
      save(t);
      tellUndo(t);
      lobby(t, true);
    };
    // The DM's ticks for one send-off: { t: "takeResult", userId, level, coins, items: [keys] }. Only what was gained here has a tick.
    handlers.takeResult = (msg) => {
      if (me.role !== "dm") return error("Only the DM can change what leaves the table.");
      // { t: "takeResult", userId, remove: true }: a seat that still holds a file is removed, and the file with it.
      if (msg.remove === true) {
        const gone = table.members.find((x) => x.id === msg.userId && x.role === "player" && x.take?.done);
        if (!gone) { lobby(table, true); return error("That seat holds no file now. Look again."); }
        return removeSeat(table, gone, null, "The DM removed your seat.");
      }
      const t = table, m = t.members.find((x) => x.id === msg.userId && x.take && !x.take.done);
      if (!m) { lobby(t, true); return error("That player is not taking a character home now."); }
      if (typeof msg.level !== "boolean" || typeof msg.coins !== "boolean" || !Array.isArray(msg.items)) return error("Say what leaves: level, coins and items.");
      const v = takeView(t, m);
      if (!v) { dropTake(m); save(t); return lobby(t, true); }
      if (msg.seen !== v.of) { lobby(t, true); return error("What was gained has changed. Look again."); }
      if (!msg.items.every((k) => v.gained.items.some((x) => x.key === k))) { lobby(t, true); return error("That is not something gained at this table. Look again."); }
      const ticks = { level: msg.level, coins: msg.coins, items: [...new Set(msg.items)] }, next = takeView(t, { ...m, take: { ...m.take, ticks, of: v.of } });
      if (!next.copy.ok) return error(`The character can't leave like that. ${next.copy.problems[0]}`.slice(0, 300));
      m.take.ticks = ticks;
      m.take.of = v.of;
      takesTold.set(m.take, readingOf(m, next));
      save(t);
      tell(m, takeMessage(t, m, next));
      lobby(t, true);
    };

    // Leaving for good: a player's character is freed for someone else and their seat is removed.
    // The DM's seat is kept, since a table with no DM cannot let anyone in.
    handlers.leave = (msg) => {
      if (me.role === "dm") return;
      const t = table, gone = me;
      // A file made and not said to be kept: the seat stays with it, so a lost connection loses no character. This connection alone goes (the DM can give a new code).
      if (gone.take?.done && msg.kept !== true) {
        online.get(gone.id)?.delete(conn);
        if (!online.get(gone.id)?.size) online.delete(gone.id);
        table = null; me = null;
        touch(t); save(t);
        return lobby(t);
      }
      table = null; me = null;
      removeSeat(t, gone, conn, "You left the table.");
    };

    return {
      receive(msg) {
        if (!msg || typeof msg !== "object" || ended.has(conn)) return;
        if (msg.t === "claim" || msg.t === "pair" || msg.t === "devices" || msg.t === "signOut" || msg.t === "removeDevice") return handlers[msg.t](msg);     // sent seated or not: each is answered to the asker alone, proved by a desk key, and seats nobody
        const seated = ["offer", "offerResult", "take", "takeResult", "approve", "reseatCode", "act", "undo", "redo", "rewind", "leave", "history", "sync", "export", "pack", "packData", "world"].includes(msg.t);
        const unseated = () => (msg.t === "act" && messageId(msg.id) != null ? conn.send({ t: "error", error: "Join a table first.", re: msg.id, code: "not-seated" }) : error("Join a table first."));
        if (seated ? !me : me) return seated ? unseated() : error("You are already at a table.");
        // A seat that is no longer one of the table's members (it left from another connection, or was declined) acts and reads nothing (#1379).
        if (seated && !table.members.includes(me)) return unseated();
        // Only the table's own handlers: a name of Object.prototype (`hasOwnProperty`, `__defineGetter__`) is an unknown message like any other.
        const handle = Object.hasOwn(handlers, msg.t) ? handlers[msg.t] : undefined;
        if (typeof handle !== "function") return;
        // Everything a seated member's message does runs with the table's homebrew lent to the content lookups. `pack` alone
        // runs outside, because it changes which packs there are (it scopes each of its own engine calls).
        // `offer` runs outside too: its owner's report must be made with no homebrew lent (it lends it itself for the DM's).
        // `offerResult` too: letting a piece in changes which packs there are (it lends them itself).
        if (msg.t === "pack" || msg.t === "packData" || msg.t === "offer" || msg.t === "offerResult") handle(msg); else scoped(table, () => { handle(msg); });
      },
      disconnect() {
        if (!me) return;
        touch(table);
        const set = online.get(me.id);
        set?.delete(conn);
        if (set && !set.size) online.delete(me.id);
        // Someone who leaves before being let in withdraws their request.
        if (!me.approved && !online.has(me.id) && table.members.includes(me)) {
          table.members = table.members.filter((m) => m !== me);
          save(table);
        }
        lobby(table);
      },
    };
  }

  // Who holds this session token at this table, if they have been let in: for requests that do not
  // come over the socket (fetching and uploading files). Compared by hash, in constant time.
  function member(code, token) {
    const t = tableFor(code, { peek: true });
    if (!t || typeof token !== "string" || token.length < 16 || token.length > 64) return null;
    const m = memberByToken(t, token);
    return m?.approved ? { table: t, member: m } : null;
  }

  // What to write beside a table's file: { seq, v, undos, redos }, or null if there is nothing new to
  // write since the last call. The caller saves the table too; the two are matched by `seq` on load.
  // The DM's undo history only: it holds the game's state changes and must never reach a player.
  function exportHistory(code) {
    const t = tables.get(code);
    if (!t) return null;
    const seq = t.seq ?? 0;
    if (!dirtyHistory.has(code) && kept.get(code) === seq) return null;
    dirtyHistory.delete(code); kept.set(code, seq);
    return { seq, ...undoOf(t).dump() };
  }

  // Whether a file of a table may be deleted (assets-http.js): not one the table's world uses (worldpack.js, worldPictures).
  // Returns null, or the sentence the deletion is refused with.
  function keepsAsset(code, id) {
    const t = tableFor(code, { peek: true });
    if (t && [...modulesOf(t).values()].some((r) => JSON.stringify(r.data).includes(`"${id}"`))) return "That picture belongs to an adventure module of this table.";
    if (!t || !worldPictures(t.state, t.world).has(id)) return null;
    // A map the DM drew in the atlas, with or without a pack: no other world takes its picture away, removing the map does.
    if (Object.values(t.state?.world?.nodes ?? {}).some((n) => n?.added && n.image === id)) return "That picture belongs to a map drawn in the table's atlas. Remove the map from the atlas first.";
    return t.world ? "That picture belongs to the table's world (a place or one of its maps shows it). Load a world without it first." : "A place of the table's atlas shows that picture. Let the place go first.";
  }

  // The undo history for this table was handed out by exportHistory but could not be written: it is due again, so the next sweep neither skips it nor evicts without it.
  const historyFailed = (code) => { dirtyHistory.add(code); kept.delete(code); };
  // Record which desk owns a table; it is written with the save and survives eviction and reload. False: no such table or not a desk id.
  function setOwner(code, deskId) {
    const t = tableFor(code);
    if (!t || typeof deskId !== "string" || !deskId || deskId.length > 64) return false;
    t.owner = deskId;
    if (desks) t.gen = desks.generation(deskId);        // its DM tokens are good as of now
    save(t);
    return true;
  }
  // The game as `member` is sent it, built inside the table's homebrew like every other view (for assets-http.js, which reads the files it names).
  const viewOf = (table, member) => engine.view(table, table.state, { role: member.role, userId: member.id });
  // The export of a table with modules (Decision 11, "The table export"): the state with the delta of the map in play put in its module's record
  // (taken from the module's prepared map, as leaving it would), and the integrity note: each module by alias, id, edition, hash and its pictures'
  // SHA-256 (the pictures themselves are not carried), and the SHA-256 of the exported state as JSON, so a damaged export is told from a wrong module.
  // A table with no module is exported as before.
  function exportCampaign(t) {
    const c = campaignOf(t);
    if (!c?.order.length) return { state: t.state, integrity: null };
    const state = structuredClone(t.state), copies = modulesOf(t);
    const [fa, fm] = typeof state.map?.from === "string" ? state.map.from.split("/") : [];
    const rec = fa ? state.campaign.modules[fa] : null, copy = fa ? copies.get(fa) : null;
    if (rec && isRecord(copy?.data?.maps?.[fm])) {
      try { rec.delta.maps[fm] = { edition: rec.version, ...diffMap(migrateMap(structuredClone(copy.data.maps[fm])), state.map) }; }
      catch (err) { console.error(`Table ${t.code}: the delta of the map in play could not be taken for its export: ${err.message}`); }
    }
    // A parked place kept as changes to a module's map (A11) goes out whole, so that the file is read without the module. One whose module's file is lost goes as it is.
    for (const r of Object.values(state.parked ?? {})) {
      if (!isFolded(r?.map)) continue;
      const [a, m] = r.map.from.split("/"), f = copies.get(a);
      const whole = isRecord(f?.data?.maps?.[m]) && state.campaign.modules[a]?.version === r.map.edition ? unfold(r.map, migrateMap(structuredClone(f.data.maps[m]))) : null;
      if (whole) r.map = whole;
    }
    const modules = c.order.map((alias) => {
      const r = c.modules[alias], f = copies.get(alias);
      return { alias, id: r?.id, version: r?.version, hash: r?.hash, pictures: f ? Object.values(f.manifest.pictures ?? {}).map((l) => l?.sha256).filter((x) => typeof x === "string") : null };
    });
    // `shown`: the module pictures the game names, by id and hash, so that the table that opens the file can take each back under its own name.
    const shown = picturesNamed(state, moduleAssets?.held?.(t.code) ?? new Map());
    return { state, integrity: { modules, ...(shown.length && { shown }), state: createHash("sha256").update(JSON.stringify(state)).digest("hex") } };
  }

  // The table joins a desk: the one given, or (none) a desk made for it alone, whose key is returned once. `host` and a saved table's opening both use it.
  // -> { ok: true, deskId, deskKey? } | { ok: false }. A desk that cannot be written is taken back if this call made it.
  function enrollDesk(deskId, code) {
    const made = !deskId;           // a desk made for this host alone is taken back if the table cannot join it
    let added = false, deskKey;
    try {
      if (made) ({ id: deskId, key: deskKey } = desks.create());
      added = desks.addTable(deskId, code);
    } catch { added = false; }
    if (!added) {
      if (made && deskId) { try { desks.remove(deskId); } catch { /* the store is failing; nothing more to undo */ } }
      return { ok: false };
    }
    return { ok: true, deskId, ...(deskKey && { deskKey }), made };
  }

  // ---------- a saved table opened as a new one (table-import.js, docs/specs/dm-desks.md) ----------
  // `openSavedCheck`: who may ask at all, before a byte of the file is taken: room on the server, and a desk key that is known (a wrong one costs the address as
  // `host`'s does). `openSaved(file, ...)`: the file as table-import.js read it. Everything is checked, and tried on a copy, before anything is kept: the packs, the
  // pictures (the file's own checks), the world, the game (migrated, viewed, a few actions), and only then the pictures are stored, the desk joined and the table made.
  // A refusal makes nothing. The new table has one member, the sender, as its DM: nothing of the old table's seats comes with it. -> { status, body }.
  function openSavedCheck({ key = null, addr = "unknown" } = {}) {
    if (activeCount() >= MAX_TABLES) return { status: 503, error: "This server is full. Try again later." };
    if (key !== null && key !== undefined && key !== "") {
      if (!desks) return { status: 400, error: DESKS_OFF };
      if (budget.blocked("desk", addr)) return { status: 429, error: LIMIT_MESSAGE };
      if (typeof key !== "string" || !deskOf(key)) { budget.failed("desk", addr); return { status: 403, error: DESK_REFUSED }; }
    }
    return null;
  }
  // The try on a copy: it must migrate, pass the map linter (the live map and every parked one), take a DM's view and a player's, and carry ordinary actions (time, the
  // chronicle, a step, a fight started and a turn ended), each STEP within `importStepMs` and all of it within `importBudgetMs`. A sentence, or null.
  const SAVED_NOT_CARRIED = "The game in this file could not be opened here: this server's rules could not carry it. Nothing was made.";
  const TOO_HEAVY = Symbol("too heavy");
  function carries(t) {
    const started = performance.now();
    const step = (fn) => { const at = performance.now(); const r = fn(); if (performance.now() - at > importStepMs) throw TOO_HEAVY; return r; };
    try {
      step(() => engine.migrate(t));
      if (!isRecord(t.state) || t.state.version !== VERSION || !isRecord(t.state.entities) || !isRecord(t.state.map)) return SAVED_NOT_CARRIED;
      // What every creature has once migrated (sheets.js `makeEntity`) and a rest or a cast reads without asking.
      for (const place of [t.state, ...Object.values(t.state.parked ?? {})]) for (const e of Object.values(place?.entities ?? {})) if (e.side === "party" && !(isRecord(e.uses) && Array.isArray(e.spells))) return SAVED_NOT_CARRIED;
      // Every map the game holds is read by the rules as a map that passed the linter: the live one and each parked place's.
      const maps = [["the map", t.state.map], ...Object.entries(t.state.parked ?? {}).filter(([, r]) => !(isFolded(r?.map) && typeof r.map.from === "string" && typeof r.map.name === "string" && mapDeltaShape({ ops: r.map.ops }) === null)).map(([id, r]) => [`the parked place ${cleanLabel(id, 40, "?")}`, r?.map])];
      for (const [where, map] of maps) {
        const problems = step(() => scoped(t, () => lintMap(map)));
        if (problems.length) return `The map in this file is not one this game can play (${where}): ${cleanLabel(problems[0], 200)} Nothing was made.`;
      }
      const sp = engine.apply(t, t.state, { type: "setPacks", packs: named(inUsePacks(t)) }, SERVER_CTX);
      if (!sp.ok) return SAVED_NOT_CARRIED;
      const dm = { role: "dm", userId: "trial-dm" }, player = { role: "player", userId: "trial-player" };
      const views = () => {
        step(() => engine.view(t, t.state, dm));
        const base = step(() => engine.playerView(t, t.state));
        step(() => engine.forViewer(t, base, t.state, player));
        step(() => engine.viewOwn(t, t.state, player));
      };
      views();
      // A refusal is the rules' answer; only a throw is a game that cannot be carried.
      const run = (action) => { const r = step(() => engine.apply(t, t.state, action, dm)); if (r.ok) views(); return r; };
      run({ type: "advanceTime", minutes: 1 });
      run({ type: "chronicle", title: "Trial" });
      const walker = Object.values(t.state.entities).find((e) => e.side === "party" && e.pos && !e.dead);
      if (walker) run({ type: "move", actor: walker.id, to: { q: walker.pos.q + 1, r: walker.pos.r, z: walker.pos.z ?? 0 } });
      const centre = walker?.pos ?? Object.values(t.state.entities).find((e) => e.pos)?.pos;
      if (centre && !t.state.encounter && run({ type: "startEncounter", center: { q: centre.q, r: centre.r } }).ok) {
        const turn = t.state.encounter?.order?.[t.state.encounter.turn]?.id;
        if (turn) run({ type: "endTurn", actor: turn });
      }
      step(() => JSON.stringify(t.state));
    } catch (err) { return err === TOO_HEAVY ? SAVED_TOO_HEAVY : SAVED_NOT_CARRIED; }
    if (performance.now() - started > importBudgetMs) return SAVED_TOO_HEAVY;
    return null;
  }
  const SAVED_TOO_HEAVY = "The game in this file is too heavy to open beside other tables on this server. Nothing was made.";
  function openSaved(file, { key: deskKey = null, addr = "unknown", name, from = "the saved file", limits } = {}) {
    const no = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
    const pre = openSavedCheck({ key: deskKey, addr });
    if (pre) return no(pre.status, pre.error);
    const deskId = deskKey ? deskOf(deskKey) : null;
    const state = file.state;
    if (state.version > VERSION) return no(422, "This file is from a newer version of the game. Open it on a server that is as new as the one that saved it.", { reason: "newer" });
    if (!Number.isInteger(state.rng) && !isKeyed(state.rng)) return no(400, "This is not a saved table: it has no dice, so it is not the DM's copy of a game.");
    // What the game holds, counted before any of the rules runs on it (table-import.js `weigh`), with the engine's own limits.
    const heavy = weigh(state, { levels: MAP_LIMITS.levels, nodes: WORLD_LIMITS.nodes, parked: TRAVEL_LIMITS.parked + TRAVEL_LIMITS.crossed + WORLD_LIMITS.nodes, sizes: Object.keys(SIZES), road: ROAD, timeline: Math.max(timelineCap, TIMELINE_CAP) * 2 });
    if (heavy) return no(422, `${heavy} Nothing was made.`);
    // The packs, through the loader a DM's upload goes through. One that fails refuses the file: a game without its homebrew is not the game that was saved.
    const owned = file.packs.filter((p) => !p?.guest).length;
    if (owned > HOMEBREW_LIMITS.packs) return no(422, `This file holds ${owned} homebrew packs; a table holds at most ${HOMEBREW_LIMITS.packs}. Nothing was made.`);
    if (file.packs.length - owned > GUEST_LIMITS.entries) return no(422, "This file holds more characters' homebrew than a table can. Nothing was made.");
    const cleaned = cleanStored(file.packs);
    if (cleaned.dropped.length) { const d = cleaned.dropped[0]; return no(422, `The homebrew pack "${cleanLabel(d.id, 60, "?")}" in this file was refused (${cleanLabel(d.reason, 200)}). Nothing was made.`); }
    // The pictures: kept, or left out and named. Nothing is stored yet.
    const pics = readPictures(file.assets, limits);
    if (!pics.ok) return no(422, pics.error);
    let keep = pics.keep;
    const left = [...pics.left];
    if (keep.length && !importAssets) { left.push(...keep.map((k) => ({ id: k.id, name: k.name, why: "this server keeps no files" }))); keep = []; }
    const files = new Map(keep.map((k) => [k.id, k]));
    let code = makeCode();
    while (taken(code)) code = makeCode();
    const t = { code, state, packs: cleaned.packs, members: [], active: now(), ...(file.homebrew === false && cleaned.packs.length && { homebrew: false }) };
    // A name the file holds no pack for must not shut a saved evening (the operator's delete leaves such names): an encounter row keeps the
    // monster it names, which the engine refuses to place, and an object of such a kind is left off its map. Both are said.
    const every = { packs: cleaned.packs.map((p) => switched(p, true)) }, gone = { monsters: new Set(), objects: new Set() };
    scoped(every, () => { for (const map of [state.map, ...Object.values(state.parked ?? {}).map((r) => r?.map)]) leaveOffObjects(map, gone.objects); });
    const monsterKnown = (id) => { if (Object.hasOwn(CONTENT.monsters, id)) return true; if (!id.startsWith("hb-")) return false; gone.monsters.add(id); return true; };
    // The world, as a pack again and through `loadWorld` with the table's own homebrew lent (a monster of its packs may be named).
    let loaded = null, worldMissing = false;
    if (file.world !== null) {
      if (!worldRecord(file.world)) return no(422, "The world in this file is not as the game saves it. Nothing was made.");
      const wp = worldPack(file.world, files);
      if (wp.problem) return no(422, `${wp.problem} Nothing was made.`);
      let r;
      // Checked with every pack of the file lent, switched off or not: the world was loaded while its packs were on.
      try { r = scoped(every, () => { for (const map of Object.values(isRecord(wp.pack.maps) ? wp.pack.maps : {})) leaveOffObjects(map, gone.objects); return loadWorld(wp.pack, { monster: monsterKnown }); }); } catch { return no(422, "The world in this file could not be checked. Nothing was made."); }
      if (!r.ok) return no(422, `The world in this file was refused. ${r.problems.slice(0, 3).map((x) => cleanLabel(x, 300)).join(" ")} Nothing was made.`);
      if (Reflect.has(Object.prototype, r.pack.world?.id)) return no(422, "The world in this file has an id every object has. Nothing was made.");
      if (r.pack.world.id !== file.world.id || r.pack.world.version !== file.world.version || (isRecord(state.world) && state.world.id !== r.pack.world.id)) return no(422, "The world in this file is not the one the game was played in. Nothing was made.");
      loaded = { r, wp };
    } else if (typeof state.world?.id === "string") worldMissing = true;       // a world that is only the modules' atlases has no id of its own: its zips bring it
    const came = scoped(every, () => readCame(file.came, state));
    if (came) t.came = came;
    // The game on a copy: nothing of the file is kept if this throws.
    const bad = carries({ code, state: structuredClone(state), packs: cleaned.packs, members: [], homebrew: t.homebrew });
    if (bad) return no(422, bad);
    // From here the table is made. The pictures first (all or nothing), then the desk, then the table; a failure takes back what came before it.
    let stored = { ok: true, assets: {}, added: [] };
    if (keep.length) {
      stored = importAssets(code, keep.map((k) => ({ key: k.id, data: k.data, name: k.name })), {});
      if (!stored.ok) return no(507, `The server could not keep this table's pictures. ${cleanLabel(stored.error, 200)} Nothing was made.`);
    }
    const idMap = new Map(Object.entries(stored.assets).map(([old, a]) => [old, a.id]));
    rewriteIds(state, idMap);
    // A module's picture the game shows waits for the zip under the name it has: only bytes with its hash may take that name (assets.js). Not one of the names just made.
    let waiting = [];
    if (state.campaign?.order?.length && file.shown?.length && moduleAssets?.expect) {
      const made = new Set(idMap.values());
      waiting = picturesNamed(state, new Map(file.shown.map((p) => [p.id, p.sha256]))).filter((p) => !made.has(p.id));
      if (waiting.length && !moduleAssets.expect(code, waiting)) waiting = [];
    }
    const awaitedIds = new Set(waiting.map((p) => p.id));
    // A picture the game names that the file did not hold (or this server did not keep) is a name of nothing: taken out and told, never left to point at an id of the file's choosing.
    const unheld = state.campaign?.order?.length ? "the file does not carry an adventure module's pictures; if it was one, add the zip and show it again" : "the file did not hold it";
    for (const id of dropDangling(state, new Set([...idMap.values(), ...awaitedIds]))) if (!left.some((l) => l.id === id)) left.push({ id, name: "a picture of the game", why: unheld });
    if (loaded) {
      const ids = {}, assets = {};
      for (const [oldId, k] of Object.entries(loaded.wp.keys)) {
        ids[k] = idMap.get(oldId) ?? oldId;
        if (stored.assets[oldId]) assets[k] = { id: stored.assets[oldId].id, hash: stored.assets[oldId].hash };
      }
      // The hash is worked out here from the pack the loader checked, never read from the file (the game's own note of the world is brought to match it).
      t.world = { id: loaded.r.pack.world.id, version: loaded.r.pack.world.version, hash: loaded.r.hash, data: storedWorld(loaded.r.pack, ids), assets };
      if (isRecord(state.world)) state.world.hash = loaded.r.hash;
    }
    if (worldMissing) t.worldDropped = true;
    // The new dice: nobody holding the file can foretell a roll of this table.
    const k = key();
    state.rng = k === null ? seed() : keyedRng(k);
    const m = setToken({ id: makeId(), name: cleanName(name), role: "dm", approved: true }, makeToken());
    t.members.push(m);
    let enrolled = null;
    if (desks) {
      enrolled = enrollDesk(deskId, code);
      if (!enrolled.ok) { dropAssets(code, stored.added); return no(500, "The desk could not be saved. Try again. Nothing was made."); }
      t.owner = enrolled.deskId; t.gen = desks.generation(enrolled.deskId);
    }
    try { adopt(t); }
    catch (err) {
      console.error(`Table ${code}: a saved table could not be opened (${String(err?.message ?? err).slice(0, 120)})`);
      tables.delete(code); dropAssets(code, stored.added);
      if (enrolled) { try { desks.removeTable(enrolled.deskId, code); if (enrolled.made) desks.remove(enrolled.deskId); } catch { /* the store is failing; nothing more to undo */ } }
      return no(422, SAVED_NOT_CARRIED);
    }
    save(t);
    const c = campaignOf(t);
    // What each zip must be (Decision 11): title, edition and file.
    const modules = c ? c.order.filter((a) => c.modules[a]?.missing).map((a) => `${cleanLabel(c.modules[a]?.title, 60, a)} (edition ${Number(c.modules[a]?.version)}, file ${cleanLabel(fileCode(c.modules[a]?.hash), 8, "?")})`) : [];
    const words = sentences({ from, savedOn: file.savedOn, code, left, skipped: file.skipped, modules, waiting: waitingFor(state, awaitedIds), worldMissing, edited: file.edited, gone });
    return { status: 201, body: { code, token: m.token, userId: m.id, name: m.name, ...(enrolled?.deskKey && { deskKey: enrolled.deskKey }), from, savedOn: file.savedOn, ...(file.modelPack && { modelPack: file.modelPack }), ...words, left: left.slice(0, 20).map(({ name: n, why }) => ({ name: n, why })) } };
  }

  // A module sent by the DM (adventure-http.js, after passes 1 to 4), added to the table in play: pass 5 against its campaign, the pictures kept,
  // the module file written, then `campaign` through apply() with the table's own ctx (`server`). Synchronous from here on, so the game cannot
  // change under it. A refusal keeps nothing (the pictures this call stored are removed, the module file put back as it was) and is told only to
  // the DM who sent it, in the HTTP answer. -> { status, body }.
  //   An id new to the campaign is added under `alias` (the module's id if none is asked). The same id and hash: refused, unless the table had lost
  //   its file (marked missing), which is then taken back. A higher edition under the alias: an update, each delta entry rebased three ways (two
  //   ways when the old edition's file is lost); conflicts refuse it unless `accept`, which drops them. A lower edition or the same edition with
  //   another hash: refused (a module beside it needs another alias).
  function addModule(code, token, prepared, { alias: asked, accept = false } = {}) {
    const t = tableFor(code, { peek: true });
    const m = memberByToken(t, token);
    if (!t || !m?.approved || m.role !== "dm") return { status: 403, body: { error: "Only the DM of this table can add an adventure module." } };
    if (!moduleFiles || !moduleAssets) return { status: 503, body: { error: "This server keeps no files, so adventure modules cannot be added here." } };
    // The module's own packs become the table's, as the `pack` message would add them (#1727): vetted before anything changes (a refusal changes nothing),
    // taken after the module is, and outside `scoped` (the table's packs change only while no overlay is installed). Until then they are lent to the
    // `campaign` action, which lints the module's markets against them.
    const { records: carried, overlay: lent } = vetCarried(prepared.unpacked.data?.homebrew ?? []);
    const plan = carried.length ? addCarried(ownPacks(t.packs), carried, { loaded: inUsePacks(t).length === t.packs.length ? cacheOf(t).loaded.filter((p) => !p.guest) : undefined }) : null;
    if (plan?.ok) {
      const brought = t.packs.filter((p) => p.guest), ids = new Set(carried.flatMap((r) => entryIds(r.data)));
      if (brought.some((p) => entryIds(p.data).some((x) => ids.has(x)))) return { status: 409, body: { error: "A character's homebrew at this table holds a piece of the module's pack. Remove that characters' pack in Homebrew packs, then add the module again.", problems: [] } };
      plan.packs = [...plan.packs, ...brought];
    }
    if (plan && !plan.ok) return { status: 409, body: { error: plan.problems[0], problems: plan.problems } };
    // A module that uses homebrew cannot come in while its pack, or the table's Homebrew, is switched off: the game would use what is off.
    if (plan) {
      const shut = t.homebrew === false && t.packs.length ? "Homebrew is switched off at this table. Switch it on in Homebrew packs, then add the module again."
        : carried.map((r) => packOf(t.packs, r.id)).filter((p) => p && !packOn(p)).map((p) => `This table has the module's pack "${p.id}" switched off. Switch it on in Homebrew packs, then add the module again.`)[0];
      if (shut) return { status: 409, body: { error: shut, problems: [shut] } };
    }
    const res = scoped(t, () => addModuleTo(t, m, prepared, asked, accept, carried.length ? lent : null));
    if (plan && res.status < 300) {
      if (plan.added.length) takeModulePacks(t, m, plan);
      res.body.packs = { added: plan.added.map((p) => p.id), reused: plan.reused };
    }
    return res;
  }
  function takeModulePacks(t, me, plan) {
    const was = mark(t.state), before = packsSeen(t);
    let r;
    try { r = engine.apply(t, t.state, { type: "setPacks", packs: named(inUsePacks({ packs: plan.packs })) }, { role: me.role, userId: me.id }); }
    catch (err) { putBack(t.state, was); crashed(t.code, "setPacks", me.role, err, { table: t, me, action: { type: "setPacks" } }); return; }
    if (!r.ok) { console.error(`Table ${t.code}: a module's packs could not be set in the game (${r.error})`); return; }
    t.packs = plan.packs;
    delete t.homebrew;
    journal.reset(t, "packs");
    touch(t);
    save(t);
    broadcast(t, []);
    delete t.takenDown;
    for (const p of plan.added) tellPacks(t, { op: "add", id: p.id, version: p.version }, before);
  }
  function addModuleTo(t, me, prepared, asked, accept, lent) {
    const { unpacked, read, lint, hash } = prepared;
    const mod = unpacked.manifest.module, c = campaignOf(t) ?? { order: [], modules: {} }, copies = modulesOf(t);
    // A module the table lacks the file of (a saved table opened here, or a lost file) is taken back under its own alias, whatever that is: by id and
    // hash, and a newer edition by the id when no module has the id as its alias (Decision 11, "Restoring an export").
    const lostOnes = Object.values(c.modules).filter((r) => r?.id === mod.id && r.missing);
    const alias = asked ?? lostOnes.find((r) => r.hash === hash)?.alias ?? (Object.hasOwn(c.modules, mod.id) ? mod.id : lostOnes[0]?.alias ?? mod.id);
    const no = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
    const here = Object.hasOwn(c.modules, alias) ? c.modules[alias] : null;
    let op;
    const lost = !!here && (here.missing || !copies.has(alias));
    const played = lost ? `This table was played with ${here.title}, edition ${here.version} (file ${fileCode(here.hash)})` : "";
    if (here) {
      const other = `Give it another alias to add it beside it, such as "${freeAlias(c, mod.id)}".`;
      if (here.id !== mod.id) return no(409, `The alias "${alias}" is ${here.title}'s in this campaign. Choose another, such as "${freeAlias(c, mod.id)}".`, { alias: freeAlias(c, mod.id) });
      if (here.hash === hash) { if (copies.has(alias) && !here.missing) return no(409, `${here.title}, edition ${here.version}, is already in this campaign.`); op = "found"; }
      else if (mod.version > here.version) op = "updated";
      // For a lost module another alias is not offered: the DM is after the module the game was played with.
      else if (lost && mod.version === here.version) return no(409, `${played}. This zip is edition ${mod.version} too, but not the same file (${fileCode(hash)}): it was changed since. Add the zip you used before. Nothing was changed.`);
      else if (lost) return no(409, `${played}. This zip is edition ${mod.version}, which is older. Add edition ${here.version}. Nothing was changed.`);
      else if (mod.version === here.version) return no(409, `This is not the edition this campaign holds (${here.title}, edition ${here.version}). ${other}`, { alias: freeAlias(c, mod.id) });
      else return no(409, `This campaign holds edition ${here.version} of ${here.title}; an older edition cannot replace it. ${other}`, { alias: freeAlias(c, mod.id) });
    } else {
      const same = Object.values(c.modules).find((r) => r?.id === mod.id && r.hash === hash);
      if (same) return no(409, `${same.title}, edition ${same.version}, is already in this campaign (as "${same.alias}").`);
      op = "added";
    }
    // The pictures: those the zip holds and some section names (an unnamed one is reported and not stored), and for a lean copy's missing ones the
    // table's own file with the same bytes, if it has one (this table's files only). The data is rewritten to the table's ids.
    const lines = unpacked.manifest.pictures ?? {}, unused = new Set(lint.unused ?? []);
    const list = (read.found ?? []).filter((pid) => !unused.has(pid) && read.pictures?.[pid]).map((pid) => ({ pid, bytes: read.pictures[pid], sha256: lines[pid].sha256, name: String(lines[pid].file).split("/").pop() }));
    const kept = moduleAssets.keep(t.code, list);
    if (!kept.ok) return no(kept.status ?? 413, kept.error);
    const ids = { ...kept.ids };
    for (const pid of lint.missing ?? []) { const had = moduleAssets.find(t.code, lines[pid]?.sha256); if (had) ids[pid] = had; }
    const { data, dropped: missing } = rewriteAssets(unpacked.data, ids);
    const stored = { alias, hash, manifest: unpacked.manifest, data };
    const back = (status, error, extra) => { moduleAssets.drop(t.code, kept.added); return no(status, error, extra); };
    let action, rb = null;
    if (op === "added") action = { type: "campaign", add: moduleRecord(alias, unpacked, hash) };
    else if (op === "found") action = here.missing ? { type: "campaign", missing: alias, value: false } : null;
    else {
      const old = copies.get(alias);
      rb = old ? rebase(old, stored, here.delta, here) : rebaseOnto(stored, here.delta, here);
      // Without the edition the changes were made on, the newer one is taken only when the DM says so, changes to drop or none.
      if (!old && !accept) return back(409, `${played}. This zip is edition ${mod.version}. Add edition ${here.version} to have it all as it was, and update at the table. Or rebase onto edition ${mod.version} without edition ${here.version}: ${rb.conflicts.length === 0 ? "each change of yours still has its place" : rb.conflicts.length === 1 ? "1 change of yours has no place in it and is dropped" : `${rb.conflicts.length} changes of yours have no place in it and are dropped`}.`, { conflicts: rb.conflicts, gone: rb.gone, without: here.version });
      if (rb.conflicts.length && !accept) return back(409, `Edition ${mod.version} of ${here.title} changes what this table changed: ${rb.conflicts.length === 1 ? "1 change" : `${rb.conflicts.length} changes`} cannot be kept. Send it again with accept=drop to update and drop them.`, { conflicts: rb.conflicts, gone: rb.gone });
      action = { type: "campaign", update: { ...moduleRecord(alias, unpacked, hash), delta: rb.delta } };
    }
    // The module's world joins the table's atlas under its alias, or takes the place of what an older edition joined (A11): `worldIndex { module }` through the
    // engine after the record, with the routes between modules worked out again. Tried first on a copy of the game, so that a refusal (too many places, a journey
    // along a route it would take away) refuses the module before anything is kept.
    // A module whose file was lost and is back joins again too: the routes between it and the other modules could not be worked out without its file.
    const joins = isRecord(data.world) || Object.hasOwn(t.state.world?.atlases ?? {}, alias);
    const withIt = joins ? { ...moduleData(t), [alias]: { manifest: stored.manifest, data } } : null;
    // `nodeMap`: an edition update makes whole the places kept as changes to the old edition's maps, which `copies` still holds here.
    const tableCtx = { ...SERVER_CTX, userId: me.id, nodeMap: (id) => nodeMapOf(t.state, id, atlasOf(t)) };
    if (joins) {
      let r;
      try {
        const trial = structuredClone(t.state);
        r = action ? engine.apply(t, trial, action, tableCtx, lent) : { ok: true };
        if (r.ok) r = engine.apply(t, trial, atlasJoin(alias, withIt, trial.campaign), tableCtx, lent);
      } catch (err) { crashed(t.code, "worldIndex", me.role, err, { table: t, me, action: { type: "worldIndex" } }); r = { ok: false, error: "The table couldn't make sense of that module's world." }; }
      if (!r.ok) return back(409, r.error);
    }
    // The module file, then the record. A refusal after the file is written puts the file back as it was.
    const before = copies.get(alias) ?? null;
    try { moduleFiles.write(t.code, alias, stored); }
    catch (err) { console.error(`Table ${t.code}: module file ${alias} could not be written: ${err.message}`); return back(507, "The module could not be kept on this server."); }
    const unwrite = () => { try { if (before) moduleFiles.write(t.code, alias, before); else moduleFiles.remove(t.code, alias); } catch { /* the restart check marks it missing */ } };
    let res = { ok: true, events: [] };
    if (action) {
      const was = mark(t.state);
      try { res = engine.apply(t, t.state, action, tableCtx, lent); }
      catch (err) { putBack(t.state, was); crashed(t.code, "campaign", me.role, err, { table: t, me, action: { type: "campaign" } }); res = { ok: false, error: "The table couldn't make sense of that module." }; }
      if (!res.ok) { unwrite(); return back(409, res.error); }
    }
    copies.set(alias, stored);
    // The join itself. It passed on the copy a moment ago and nothing has run since, so a refusal here is a fault: the module stays, without its atlas, and the DM is told.
    let joined = null;
    if (joins) {
      const was = mark(t.state);
      try { joined = engine.apply(t, t.state, atlasJoin(alias, withIt, t.state.campaign), tableCtx, lent); }
      catch (err) { putBack(t.state, was); crashed(t.code, "worldIndex", me.role, err, { table: t, me, action: { type: "worldIndex" } }); joined = { ok: false, error: "The table couldn't make sense of that module's world." }; }
      if (!joined.ok) console.error(`Table ${t.code}: the world of module ${alias} did not join the atlas (${joined.error})`);
    }
    // An edition update lets go of the old edition's pictures nothing names any more (no module, the world, the game).
    if (before && op === "updated") {
      const named = JSON.stringify([t.state, t.world?.assets ?? null, [...copies.values()].map((r) => r.data)]);
      // Candidates only: `drop` removes a file of the module room and nothing else, and only one nothing above names.
      const oldIds = new Set(JSON.stringify(before.data).match(/"[A-Za-z0-9_-]{22}"/g)?.map((x) => x.slice(1, -1)) ?? []);
      moduleAssets.drop(t.code, [...oldIds].filter((id) => !named.includes(`"${id}"`)));
    }
    if (action || joined?.ok) journal.reset(t, "module");
    // The atlas changed by a route that is not a step of the game: as with a world pack, no earlier step can be undone across it (a step that put the list of
    // routes back would take the module's away).
    if (joined?.ok) { undoOf(t).clear(); dirtyHistory.add(t.code); }
    touch(t);
    save(t);
    if (joined?.ok) tellUndo(t);
    if (action || joined?.ok) broadcast(t, [...(res.events ?? []), ...(joined?.ok ? joined.events : [])]);
    for (const x of t.members) if (x.role === "dm" && x.approved) tell(x, { t: "module", alias, module: stored });
    return { status: op === "found" ? 200 : 201, body: {
      module: { alias, id: mod.id, title: mod.title, version: mod.version, op },
      missing, unused: [...unused], unsupported: [...(lint.unsupported ?? []).filter((u) => u.section !== "needs"), ...packVersionNotes(unpacked.manifest)], dropped: rb?.conflicts ?? [], gone: rb?.gone ?? [],
      settings: isRecord(data.settings) ? data.settings : null, kept: kept.added.length, reused: kept.reused,
      ...(joined && { atlas: joined.ok ? { places: Object.keys(t.state.world?.nodes ?? {}).filter((id) => id.startsWith(`${alias}/`)).length } : { error: joined.error } }),
    } };
  }
  // One table's packs in use, lent to `fn` for one synchronous call and to no other table (`prepareModule`).
  const lendPacks = (code, fn) => scoped(tableFor(code, { peek: true }), fn);
  // The DM put, replaced or removed the table's model pack (modelpack-http.js): each member of the table is sent their sheet if it is not what they were sent.
  const modelsChanged = (code) => { const t = tables.get(code); if (t) for (const m of t.members) tellModels(t, m); };
  // The tables given at start are read in here, once everything a read-in uses is made (a waiting delete is done as each is read).
  for (const t of load()) adopt(t);
  if (index) { for (const { code, active } of index()) if (!tables.has(code)) known.set(code, active); for (const c of archived()) archivedCodes.add(c); }
  return { connect, applyTakedowns, modelsChanged, openSaved, openSavedCheck, setOwner, exportHistory, historyFailed, member, viewOf, keepsAsset, addModule, lendPacks, get: tableFor, has: (code) => taken(code), sweep, evict, size: () => tables.size, savedSize: () => tables.size + known.size, archivedSize: () => archivedCodes.size, activeSize: activeCount, stats, offerReports: () => reportsBuilt };
}
