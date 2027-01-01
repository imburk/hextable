// The table server: serves the built game, answers /api/ping, and runs tables
// over a WebSocket at /ws. Start it with `npm start` from the repo root.
//
//   PORT       port to listen on (default 8080; 0 picks a free one, and the start-up line says which)
//   DATA_DIR   where tables are saved between restarts (default ./data)
//   TIMELINE_CAP  timeline entries kept besides chronicle entries (default 5000)
//   HEXTABLE_CONTACT   the address for take-down requests, shown as text in About (unset: About says there is none)
//   OPS_CHECK_MS       how often the server looks for the operator's pack delete, scripts/ops.mjs (default 5000)
//   TRUST_PROXY, CLIENT_IP_HEADER   how to find the client address behind a proxy (default: socket address only)
//   DESK_LOCALHOST_RESCUE=1   opt in to the localhost last resort for DM desks (docs/specs/dm-desks.md); always off when TRUST_PROXY or CLIENT_IP_HEADER is set. `node scripts/desk-rescue.mjs` is the way back in on a hosted server.
//   LIMIT_*    abuse and size limits, see limits.js and the README (defaults are the production values)
//   FEEDBACK_GITHUB_REPO, FEEDBACK_GITHUB_TOKEN   optional: also file player feedback (POST /feedback) as GitHub issues, see feedback.js; the same pair files engine crashes (label `crash`), see crashes.js
//   Crash bundles are kept in DATA_DIR/crashes (the last 100; never served), the kinds of crash filed in DATA_DIR/crash-issues.json.
//   Player feedback is kept in DATA_DIR/feedback.jsonl (five files of 5 MB: FEEDBACK_MAX_BYTES and FEEDBACK_FILES change that; when full, new reports are refused and nothing is deleted).
//   LIMIT_FEEDBACK_FORWARD_HOUR / _DAY   the whole server's cap on feedback issues filed on GitHub (20 an hour, 100 a day)
//   JOURNAL=off, JOURNAL_FILE_BYTES (5 MB), JOURNAL_FILES (5), JOURNAL_TOTAL_BYTES (500 MB)   the per-table action journal beside the table saves (DATA_DIR/ABC123.journal.*), see the README
//   IDLE_EVICT_MINUTES (30; 0 = never)   a table with nobody connected for this long is saved and dropped from memory; the next join loads it. Tables are read lazily: only an index is kept at start.
//   ARCHIVE_DAYS (90; 0 = never)   a table untouched this long moves, files and all, to DATA_DIR/archive/<code>/; joining its code brings it back. Nothing is deleted.
//   BACKUP_DIR (unset = no backups), BACKUP_KEEP (7), BACKUP_HOUR (3, UTC), BACKUP_ARCHIVE (auto | yes | no), BACKUP_ARCHIVE_MAX_MB (500)   a dated copy of DATA_DIR once a night, see the README and scripts/backup.mjs
//   A saved table's file (the DM's Export table) is opened as a new table by POST /table-import (table-import.js).
//   This server's signing key is DATA_DIR/server-key.json (identity.js, owner only, never backed up or served; GET /api/server gives the public half), and the newest
//   block it signed for each travelling character DATA_DIR/char-heads.json (chars.js). See "Character histories" in the README.
//   The operator may list other servers' key ids in DATA_DIR/TRUSTED_KEYS, read at start-up.
//   Files DMs upload are kept under DATA_DIR/assets/<table code>/; adventure modules (POST /adventure/<code>, adventure-http.js) in DATA_DIR/<table code>.modules/, their pictures with the files.
//   A DM's own 3D models (PUT/GET/DELETE /modelpack/<code>, modelpack-http.js) in DATA_DIR/<table code>.models/ (manifest.json and <sha256>.glb); LIMIT_MODEL_* and LIMIT_TABLE_MODEL* set their limits, see the README.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { clientAddress, createLimits, limitsFromEnv, proxyFromEnv, proxyReport, LIMIT_MESSAGE } from "./limits.js";
import { createTables, MAX_ACTION_BYTES, MAX_MAP_ACTION_BYTES, WORLD_FRAME_BYTES, worldAssets } from "./tables.js";
import { assetRefs } from "../../rules/src/handouts.js";
import { createAssets } from "./assets.js";
import { assetRoute, handleAssets } from "./assets-http.js";
import { createModelFiles } from "./modelfiles.js";
import { handleModelpack, modelHooks, modelpackRoute } from "./modelpack-http.js";
import { adventureRoute, createModuleFiles, handleAdventure, moduleAssets } from "./adventure-http.js";
import { handleImport, importRoute } from "./table-import.js";
import { acceptWebSocket } from "./ws.js";
import { createFeedback, feedbackRoute } from "./feedback.js";
import { createJournal, journalFromEnv } from "./journal.js";
import { clientErrorRoute, createCrashes } from "./crashes.js";
import { createStore } from "./store.js";
import { createDesks, rescueAllowed } from "./desks.js";
import { backupDue, backupRunning, realish, runBackup } from "./backup.js";
import { loadIdentity, serverInfo } from "./identity.js";
import { createCharRecords, createHeads, readTrusted } from "./chars.js";
import { buildInfo } from "./build-info.js";

// Nothing the server runs may change what every object inherits (#1401, review of 2026-12-06, A1; #1411, DEBT T183 (2)): `Object.prototype`,
// `Function.prototype` and `Array.prototype` are frozen before the first table is made. A write to a name on them (`toString`, `constructor`, `push`,
// `__proto__`'s accessor) then throws in strict mode, where it once changed every object in the process, on every table. Imports run first (they only
// define functions), and nothing in the rules or the server assigns such a name to a plain object or an array. A test that forces an engine throw
// defines `push` on the one timeline (`Object.defineProperty(timeline, "push", { value, configurable: true })`): a plain assignment would meet the
// "override mistake" on a frozen Array.prototype. server/test/frozen-proto.test.js holds all this.
Object.freeze(Object.prototype);
Object.freeze(Function.prototype);
Object.freeze(Array.prototype);
const SITE = fileURLToPath(new URL("../../../dist", import.meta.url));
const DATA = process.env.DATA_DIR || join(process.cwd(), "data");
const PORT = /^\d+$/.test(process.env.PORT ?? "") ? Number(process.env.PORT) : 8080;
// TIMELINE_CAP: how many timeline entries other than chronicle entries a table keeps (default 5000).
const capEnv = process.env.TIMELINE_CAP;
const timelineCap = capEnv !== undefined && /^\d+$/.test(capEnv) ? Number(capEnv) : undefined;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
};
// Text files of the built game are sent gzipped to a client that accepts it (the vendored Three.js is over 2 MB raw).
// Only these types, and only files over a kilobyte. Each file is compressed once and kept until it changes on disk.
// Uploads and served table files are not here: they go through assets-http.js, which this does not touch.
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg"]);
const GZIP_MIN = 1024;
const gzipAsync = promisify(gzip);
const siteCache = new Map();                 // target path -> { key: "mtimeMs:size", raw: Promise<Buffer>, gz: Promise<Buffer> | null, tag: string | null }

// Validators (#646). Every file of the game is sent with a strong ETag (a hash of its bytes, taken once per read of the file, so a file
// changed on disk, which the cache above notices by mtime and size on every request, gets a new tag) and `Cache-Control: no-cache`: the browser
// keeps its copy and asks each time, and an unchanged file is answered 304 with no body. The gzipped form is other bytes, so its tag ends `-gzip`.
const tagOf = (raw) => `"${createHash("sha256").update(raw).digest("base64url").slice(0, 27)}"`;
// Does an If-None-Match header match this tag? The weak comparison of RFC 9110: `W/` is ignored, and `*` matches any file that exists.
export function noneMatch(header, tag) {
  if (typeof header !== "string") return false;
  return header.split(",").some((x) => { const t = x.trim().replace(/^W\//, ""); return t === "*" || t === tag; });
}

// Does an Accept-Encoding header allow gzip? A listed q of 0 refuses it; "*" allows it unless gzip is listed.
function acceptsGzip(header) {
  if (typeof header !== "string") return false;
  let star = null;
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((x) => /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(x)).find(Boolean);
    const ok = q ? Number(q[1]) > 0 : true;
    if (name === "gzip" || name === "x-gzip") return ok;
    if (name === "*") star = ok;
  }
  return star === true;
}

async function siteFile(target, compress) {
  const st = await stat(target);
  if (!st.isFile()) throw new Error("not a file");
  const key = `${st.mtimeMs}:${st.size}`;
  let e = siteCache.get(target);
  if (!e || e.key !== key) {
    e = { key, raw: readFile(target), gz: null, tag: null };
    siteCache.set(target, e);
    e.raw.catch(() => { if (siteCache.get(target) === e) siteCache.delete(target); });
  }
  const raw = await e.raw;
  e.tag ??= tagOf(raw);
  const tag = e.tag;
  if (!compress || raw.length < GZIP_MIN) return { body: raw, gzipped: false, etag: tag };
  e.gz ??= gzipAsync(raw, { level: 9 });
  try { return { body: await e.gz, gzipped: true, etag: `${tag.slice(0, -1)}-gzip"` }; }
  catch { e.gz = null; return { body: raw, gzipped: false, etag: tag }; }
}

// A frame is an action plus a little envelope. Until someone is seated as the DM, frames are small:
// only the DM may send a whole map document. The DM's frame limit, 1 MiB plus the envelope, is also what bounds a pack message before
// it is parsed: a pack is at most 256 KB of JSON, which as text inside a message is at most twice that once its quotes are escaped,
// well inside 1 MiB (tables.js then reads a pack text only up to 512 KB and the rules' budget holds the pack to 256 KB).
// A world pack (docs/specs/travel.md, Decision 2) is at most 4 MB of JSON, pictures included, so a seated DM's frame is
// bounded at that and an envelope of 64 KB; an action in it is still held to MAX_MAP_ACTION_BYTES by tables.js.
const FRAME_MAX = MAX_ACTION_BYTES + 4096;
const DM_FRAME_MAX = Math.max(MAX_MAP_ACTION_BYTES + 4096, WORLD_FRAME_BYTES);

const limits = createLimits(limitsFromEnv(process.env));
setInterval(() => limits.sweep(), 60_000).unref();

// The address of whoever is connecting, for the per-address limits. By default the socket's own address:
// x-forwarded-for is ignored because a client can forge it. TRUST_PROXY and CLIENT_IP_HEADER say how to
// read it behind a proxy (see limits.js and the README).
const proxy = proxyFromEnv(process.env);
const addressOf = (req) => clientAddress(req, proxy);

// Scripts and connections only from this origin; Google Fonts for styles and fonts. Inline
// styles are allowed because the UI sets style attributes (colours of tokens and swatches).
// Pictures from this origin, data: and blob: (table files are fetched with the session token and
// shown from a blob: URL, since an <img> cannot send a header).
function securityHeaders(req) {
  const host = /^[\w.\-:\[\]]+$/.test(req.headers.host ?? "") ? req.headers.host : "";
  const sockets = host ? ` ws://${host} wss://${host}` : "";
  return {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "content-security-policy": [
      "default-src 'self'", "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com", "img-src 'self' data: blob:",
      `connect-src 'self'${sockets}`,
      "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
    ].join("; "),
  };
}

// ---------- saving tables: one JSON file each, written shortly after a change ----------
// Refuse to start on a data folder the server cannot write: saving would fail quietly and every table would be lost on restart.
try { mkdirSync(DATA, { recursive: true }); writeFileSync(join(DATA, ".write-test"), ""); rmSync(join(DATA, ".write-test")); }
catch (err) { console.error(`DATA_DIR ${DATA} is not writable (${err.code ?? err.message}): refusing to start, because tables could not be saved. Give the user running the server write access to it.`); process.exit(1); }
const file = (code) => join(DATA, `${code}.json`);
// Tables are not read at start: the store lists the saves by their timestamps and a table is read when its code is first used (tables.js).
// First, finish any archiving a crash cut short, so that the journals and files below are counted where they are.
const store = createStore({ dir: DATA });
// DM desks (desks.js, docs/specs/dm-desks.md): loaded at start and given to the tables, which answer `desk`, `open` and `claim` and let `host` use them.
export const desks = createDesks({ dir: DATA });
for (const code of store.repair()) console.error(`Table ${code}: an archive move that was cut short was put back.`);
// The DM's undo history sits beside the table: ABC123.undo.json. Missing or unreadable, the table
// loads all the same with an empty history.
const historyFile = (code) => join(DATA, `${code}.undo.json`);
function loadHistory(code) {
  let text;
  try { text = readFileSync(historyFile(code), "utf8"); } catch { return null; }      // none saved
  try { return JSON.parse(text); }
  catch (err) { console.error(`Ignoring unreadable undo history for table ${code}: ${err.message}`); return null; }
}
const dirty = new Map();
// A save that fails is tried again (#1745): a full disk or a moment's permission trouble must not leave the table's latest state unwritten
// until someone happens to change it again. At most SAVE_RETRIES more tries, SAVE_RETRY_MS, twice that, four times that... apart (1, 2, 4, 8
// and 16 seconds by default), one timer for a table at a time, `unref`ed so that a server that is stopping is never kept waiting by one.
// The failure is logged once, when it first happens, and once more if the tries run out; the tries in between are quiet. The table stays
// in `dirty` throughout, so the next change, a backup's flush or the server's own shutdown saves it as well.
const SAVE_RETRIES = 5;
const SAVE_RETRY_MS = /^\d+$/.test(process.env.SAVE_RETRY_MS ?? "") && Number(process.env.SAVE_RETRY_MS) > 0 ? Number(process.env.SAVE_RETRY_MS) : 1000;
const retrying = new Map();                 // table code -> { n: tries made so far, timer }
function retryLater(code) {
  let r = retrying.get(code);
  if (!r) retrying.set(code, r = { n: 0, timer: null });
  if (r.timer) return;                      // one is already waiting
  if (r.n >= SAVE_RETRIES) { retrying.delete(code); console.error(`Table ${code} still could not be saved after ${SAVE_RETRIES} more tries: giving up until it changes again or the server stops.`); return; }
  r.timer = setTimeout(() => { r.timer = null; r.n++; try { flushOne(code); } catch (err) { console.error(`Retrying the save of table ${code} failed: ${err?.message ?? err}`); } }, SAVE_RETRY_MS * 2 ** r.n);
  r.timer.unref();
}
// The table's own file, written beside itself and renamed over, so that it is the old one or the new one. Throws when it cannot be.
function writeTable(t) { writeFileSync(file(t.code) + ".tmp", JSON.stringify(t)); renameSync(file(t.code) + ".tmp", file(t.code)); }
// For the send-off, which hands a character's file out only once the table without the hero is on disk (tables.js, `writeNow`).
function writeNow(t) {
  try { writeTable(t); return true; }
  catch (err) { console.error(`Could not save table ${t.code}: ${err.message}`); return false; }
}
// Write one table's save and undo history now. False if the save itself could not be written (the table must then stay in memory).
function flushOne(code) {
  const t = dirty.get(code);
  if (!t) return true;
  dirty.delete(code);
  const again = retrying.has(code);         // a failure that has already been logged and is being retried is not logged again
  let ok = true;
  try { writeTable(t); }
  catch (err) { ok = false; if (!again) console.error(`Could not save table ${code}: ${err.message} (trying again shortly)`); }
  try {
    const h = tables.exportHistory(code);
    if (h) { writeFileSync(historyFile(code) + ".tmp", JSON.stringify(h)); renameSync(historyFile(code) + ".tmp", historyFile(code)); }
  } catch (err) { ok = false; tables.historyFailed(code); if (!again) console.error(`Could not save undo history for table ${code}: ${err.message} (trying again shortly)`); }       // false: a table is not evicted with its undo history unwritten
  if (ok) { const r = retrying.get(code); if (r) { clearTimeout(r.timer); retrying.delete(code); } }
  else { if (!dirty.has(code)) dirty.set(code, t); retryLater(code); }
  return ok;
}
function flush() { for (const code of [...dirty.keys()]) flushOne(code); }
let timer = null;
function save(t) {
  dirty.set(t.code, t);
  timer ??= setTimeout(() => { timer = null; flush(); }, 1000);
}

// A world pack's pictures go into the table's file store (tables.js, worldAssets).
const { importAssets, dropAssets, hasAsset } = worldAssets(() => assets);
// Adventure modules (adventure-http.js): each in its own file beside the table's, its pictures in the table's file store (the module room).
const moduleFiles = createModuleFiles({ dir: DATA });

// The action journal (journal.js, #659): beside each table's save, never in the way of an action.
const journal = createJournal({ dir: DATA, ...journalFromEnv(process.env) });
const whole = (v, dflt) => (/^\d+$/.test(v ?? "") ? Number(v) : dflt);
const evictMinutes = whole(process.env.IDLE_EVICT_MINUTES, 30), archiveDays = whole(process.env.ARCHIVE_DAYS, 90);
// Crash bundles, GitHub crash issues and the browser's error reports (crashes.js, #689). Bundles are in DATA_DIR/crashes, which no route serves.
const crashReports = createCrashes({ dir: DATA, env: process.env, build: () => build.commit });
// Tests only (#691): with HEXTABLE_TEST_CRASH set, an advanceTime of 4242 minutes throws inside the engine call, so the crash path can be tested
// with no malformed action to rely on. Without the variable nothing is hooked.
const crashTest = process.env.HEXTABLE_TEST_CRASH ? (a) => { if (a?.type === "advanceTime" && a.minutes === 4242 /* reserved for this test-only crash hook */) throw new TypeError("test crash (HEXTABLE_TEST_CRASH)"); } : null;
// The operator's pack delete (scripts/ops.mjs): a file beside the table's save. Once done, the journals whose snapshot still holds a
// deleted pack go too (each snapshot is a copy of the table's record).
const takedowns = {
  list: () => store.takedowns(),
  read: (code) => store.takedown(code),
  refuse: (code, why) => store.takedownRefuse(code, why),
  done(code, asked) {
    store.takedownDone(code, asked);
    journal.idle().then(() => dropJournals(code, asked)).catch((err) => console.error(`Table ${code}: its journals with a deleted pack could not all be removed: ${err.message}`));
  },
};
function dropJournals(code, asked) {
  for (const name of readdirSync(DATA)) {
    if (!name.startsWith(`${code}.journal.`) || !name.endsWith(".snapshot.json")) continue;
    let held;
    try { held = JSON.parse(readFileSync(join(DATA, name), "utf8")).packs ?? []; } catch { held = null; }       // unreadable: it may hold anything
    if (held && !held.some((p) => asked === "all" || asked.includes(p?.id))) continue;
    for (const gone of [name, name.replace(".snapshot.json", ".jsonl")]) rmSync(join(DATA, gone), { force: true });
  }
}
// Who this server is (identity.js), made after the data folder is known to be writable, and the histories of characters it signs (chars.js).
const identity = loadIdentity({ dir: DATA });
const records = createCharRecords({ identity, heads: createHeads({ dir: DATA }), operator: readTrusted({ dir: DATA }) });
const tables = createTables({ records, journal, takedowns, crashes: crashReports, crashTest, save, loadHistory, index: () => store.list(), loadOne: (code) => store.read(code), archived: () => store.archived(), flushNow: flushOne, writeNow,
  evictMs: evictMinutes > 0 ? evictMinutes * 60_000 : Infinity, archiveMs: archiveDays > 0 ? archiveDays * 86_400_000 : Infinity,
  // A table's files and journals leave the counts before they move, and come back after they return.
  archive: (code) => { if (backupRunning()) return false; assets.release(code); models.release(code); const ok = store.archive(code); if (ok) journal.forget(code); else { assets.adopt(code); models.adopt(code); } return ok; },
  restore: (code) => { const ok = store.restore(code); if (ok) { assets.adopt(code); models.adopt(code); journal.adopt(code); } return ok; },
  // The model pack is read when it is needed (`models` is made below): the sheet each member is told of, and what a saved table says of it.
  modelHooks: modelHooks(() => tables, { manifest: (code) => models.manifest(code) }),
  importAssets, dropAssets, hasAsset, moduleFiles, moduleAssets: moduleAssets(() => assets), desks, budget: { blocked: (kind, addr) => limits.blocked(kind, addr), failed: (kind, addr) => limits.failed(kind, addr) }, allowPack: (code) => limits.allowPack(code), allowPackData: (id) => limits.allowPackData(id), exportAssets: (code, state, first) => assets.pack(code, { first: first ?? assetRefs(state) }), ...(timelineCap !== undefined && { timelineCap }) });
const archivedAtStart = store.archived();
journal.sweep((code) => existsSync(file(code)) || archivedAtStart.has(code));        // journals of tables whose save file is gone are removed at start; a save that cannot be read still counts as there (its journal is the best evidence)

// Table files. A folder whose table is gone (its file deleted) is cleared away at start.
const assets = createAssets({ dir: join(DATA, "assets"), limits: limits.config });
for (const code of assets.codes()) if (!tables.has(code)) assets.removeTable(code);       // `has`: a table not yet read, or in the archive, still counts as there
for (const code of moduleFiles.codes()) if (!tables.has(code)) moduleFiles.removeTable(code);
// A DM's model pack (modelpack-http.js, modelfiles.js): DATA_DIR/<table code>.models/, beside the save, so archiving and a table's deletion take it. Leftovers are cleared here, and the folder of a table that is gone.
const models = createModelFiles({ dir: DATA, limits: limits.config });
for (const code of models.codes()) if (!tables.has(code)) models.removeTable(code);

// Seats with a live connection: "<code> <token>" -> how many. Changing a table's files needs one, so a
// token alone (kept from an old session) cannot upload.
const live = new Map();
const seatKey = (code, token) => `${code} ${token}`;
const online = (code, token) => typeof token === "string" && live.has(seatKey(code, token));
// Connection quality (issue #246). Each connection can ping the server ({t:"ping",n} -> {t:"pong",n}) to measure its round trip, and a
// seated member reports how their own connection is doing ({t:"link",state,rtt?}). Neither goes near the table: no game state, no
// undo history, no save, no action. The reports are kept here, per table, and relayed by role: a player's goes to the DM (and back to the
// player who sent it), the DM's goes to every player let in. A player is never sent another player's.
const LINK_STATES = new Set(["good", "shaky", "lost"]);
const LINK_MIN_MS = 2000;                   // a connection's reports closer together than this are dropped (the client sends one every 3 s at most)
const peers = new Map();                    // table code -> Set of this server's connections to it: { send, role, userId, approved, report, at }
const linkTo = (peer) => [...(peers.get(peer.code) ?? [])].filter((p) => p === peer || (p.approved && p.role !== peer.role && (peer.role === "dm" || p.role === "dm")));
function relayLink(peer, msg) {
  if (!peer.approved || !LINK_STATES.has(msg.state)) return;
  const t = Date.now();
  if (t - peer.at < LINK_MIN_MS) return;
  peer.at = t;
  const rtt = Number.isFinite(msg.rtt) && msg.rtt >= 0 && msg.rtt <= 60_000 ? Math.round(msg.rtt) : undefined;
  peer.report = { t: "link", from: peer.userId, state: msg.state, ...(rtt !== undefined && { rtt }) };
  const text = JSON.stringify(peer.report);
  for (const p of linkTo(peer)) p.send(text);
}
// A table whose DM has no connection (#2418): the DM's screen plays the monsters, so the players are told, as a `link` with state "away", that
// the turn waits. Only after AWAY_MS (a reload or a phone that locks for a moment says nothing), and once more to anyone let in meanwhile; when
// the DM is back they are sent a `link` "good". Relayed state only: no game state, save or journal.
const AWAY_MS = /^\d+$/.test(process.env.DM_AWAY_MS ?? "") ? Number(process.env.DM_AWAY_MS) : 5000;
const dmAway = new Map();                   // table code -> { from: the DM's id or "dm" (none seen since this server started), timer, told }
const dmHere = (code) => [...(peers.get(code) ?? [])].some((p) => p.role === "dm" && !p.silent);
const waiting = (code) => [...(peers.get(code) ?? [])].filter((p) => p.approved && p.role !== "dm");
const linkText = (from, state) => JSON.stringify({ t: "link", from, state });
const tellAway = (code) => { const away = dmAway.get(code); away.told = true; for (const p of waiting(code)) p.send(linkText(away.from, "away")); };
function dmLeft(code, from = "dm") {
  if (dmHere(code) || dmAway.has(code) || !waiting(code).length) return;
  const away = { from, told: false };
  dmAway.set(code, away);
  away.timer = setTimeout(() => tellAway(code), AWAY_MS);
  away.timer.unref();
}
function dmBack(code, from) {
  const away = dmAway.get(code);
  if (!away) return;
  clearTimeout(away.timer); dmAway.delete(code);
  if (away.told) for (const p of waiting(code)) p.send(linkText(from, "good"));
}
// A DM connection that says nothing (#2422): a phone that locks, or loses its network, often closes nothing. One from which nothing at all has
// arrived for SILENT_MS no longer counts as here; with none left that counts the players are told at once (the wait above is long over), and the
// first thing to arrive from it makes the DM here again. It is not closed, and its seat and powers do not change. A hidden tab's timers may run
// once a minute, so a quiet connection is first sent a ping frame (at two thirds of the time), which the browser answers by itself, and is given
// the last third to answer. One timer for the server; a table with no player waiting is passed over.
const SILENT_MS = Number(/^\d+$/.test(process.env.DM_SILENT_MS ?? "") && process.env.DM_SILENT_MS) || 30_000;
function hushed() {
  const t = Date.now();
  for (const [code, set] of peers) {
    for (const p of set) {
      if (p.role !== "dm" || p.silent || t - p.heard < (SILENT_MS * 2) / 3 || !waiting(code).length) continue;
      if (!p.asked) { p.asked = t; p.ping(); continue; }
      if (t - p.heard < SILENT_MS || t - p.asked < SILENT_MS / 3) continue;       // asked late (a player has only just sat down): it still gets its time to answer
      p.silent = true;
      if (dmHere(code)) continue;
      if (!dmAway.has(code)) dmAway.set(code, { from: p.userId, told: false });
      const away = dmAway.get(code);
      clearTimeout(away.timer);
      if (!away.told) tellAway(code);
    }
  }
}
setInterval(hushed, Math.ceil(SILENT_MS / 15)).unref();
function heard(peer) {
  peer.heard = Date.now(); peer.asked = 0;
  if (!peer.silent) return;
  peer.silent = false;
  if (peer.role === "dm" && peer.code) dmBack(peer.code, peer.userId);
}
// A connection is no longer at table `code`: closed, or welcomed to another.
function unseat(peer, code) {
  const set = peers.get(code); set?.delete(peer);
  if (set && !set.size) peers.delete(code);
  if (peer.role === "dm") dmLeft(code, peer.userId);
  else if (dmAway.has(code) && !waiting(code).length) { clearTimeout(dmAway.get(code).timer); dmAway.delete(code); }       // nobody left to tell
}
// A connection that has just been let in is told what the other side last reported (the DM: each player's; a player: the DM's).
function catchUp(peer) {
  const last = new Map();
  for (const p of linkTo(peer)) if (p !== peer && p.report && (!last.has(p.userId) || p.at > last.get(p.userId).at)) last.set(p.userId, p);
  for (const p of last.values()) peer.send(JSON.stringify(p.report));
}
const sit = (key, by) => { const n = (live.get(key) ?? 0) + by; if (n > 0) live.set(key, n); else live.delete(key); };

// Player feedback (feedback.js): kept beside the tables, optionally filed on GitHub too.
const feedback = createFeedback({ dir: DATA, env: process.env, ...(/^\d+$/.test(process.env.FEEDBACK_MAX_BYTES ?? "") && Number(process.env.FEEDBACK_MAX_BYTES) > 0 && { fileMax: Number(process.env.FEEDBACK_MAX_BYTES) }), ...(/^\d+$/.test(process.env.FEEDBACK_FILES ?? "") && Number(process.env.FEEDBACK_FILES) > 0 && { files: Number(process.env.FEEDBACK_FILES) }) });

// The operator's address for take-down requests (docs/specs/homebrew.md, Operator controls): text the About screen shows, never a link.
const CONTACT = (process.env.HEXTABLE_CONTACT ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);

// Which change this is (build-info.js): from Railway's variables when there are some, else the image's own dist/build.json.
const build = buildInfo({ file: join(SITE, "build.json"), env: process.env });

// ---------- http ----------
// The request's URL as the URL class reads it, or null when it is not one (`//`, `http://[`, a lone `%`-less authority and the like): the
// request is then answered 400 and the server carries on. `new URL` throws on these, and a throw outside a try is an unhandled rejection
// in the async request handler and an uncaught exception in the upgrade handler, which ends the process.
function parseUrl(raw) {
  try { return new URL(raw, "http://x"); } catch { return null; }
}
const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(securityHeaders(req))) res.setHeader(k, v);
  const url = parseUrl(req.url);
  if (!url) { res.writeHead(400, { "content-type": "text/plain" }).end("Bad request"); return; }
  if (feedbackRoute(req.url)) {
    try { return feedback.handle(req, res, { limits, addr: addressOf(req) }); }
    catch (err) { console.error(`Feedback request failed: ${err.message}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  if (clientErrorRoute(req.url)) {
    try { return crashReports.handleHttp(req, res, { addr: addressOf(req) }); }
    catch (err) { console.error(`Client error request failed: ${err.message}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  const adventure = adventureRoute(/^https?:/i.test(req.url) ? url.pathname + url.search : req.url);
  if (adventure) {
    try { return handleAdventure(req, res, adventure, { tables, limits, addr: addressOf(req), online }); }
    catch (err) { console.error(`Adventure request failed: ${err.stack}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  const saved = importRoute(/^https?:/i.test(req.url) ? url.pathname + url.search : req.url);
  if (saved) {
    try { return handleImport(req, res, saved, { tables, limits, addr: addressOf(req) }); }
    catch (err) { console.error(`Saved table request failed: ${err.stack}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  const pack = modelpackRoute(/^https?:/i.test(req.url) ? url.pathname : req.url);
  if (pack) {
    try { return handleModelpack(req, res, pack, { models, tables, limits, addr: addressOf(req), online }); }
    catch (err) { console.error(`Model pack request failed: ${err.stack}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  const route = assetRoute(/^https?:/i.test(req.url) ? url.pathname : req.url);
  if (route) {
    try { return handleAssets(req, res, route, { assets, tables, limits, addr: addressOf(req), online }); }
    catch (err) { console.error(`Asset request failed: ${err.stack}`); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); return; }
  }
  let path;
  try { path = normalize(decodeURIComponent(url.pathname)); }
  catch { res.writeHead(400).end(); return; }
  if (path === `${sep}build.json`) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(build));
    return;
  }
  if (path === `${sep}api${sep}server`) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(serverInfo(identity)));
    return;
  }
  if (path === `${sep}api${sep}about`) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify({ contact: CONTACT }));
    return;
  }
  if (path === `${sep}api${sep}ping`) {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end('{"ok":true}');
    return;
  }
  if (path === `${sep}api${sep}health`) {
    if (!limits.allowHealth(addressOf(req))) { res.writeHead(429, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ ok: false, error: LIMIT_MESSAGE })); return; }
    // Counts only: nothing about any table, member, code or token. `proxy` is about this one request: the address the server sees for the caller.
    const { crashes, crashesByType } = tables.stats();
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({
      ok: true, uptime: Math.round(process.uptime()), tables: { loaded: tables.size(), saved: tables.savedSize(), archived: tables.archivedSize(), active: tables.activeSize() },
      connections: [...peers.values()].reduce((n, set) => n + set.size, 0), crashes, crashesByType, ...crashReports.stats(), build: build.commit,
      proxy: proxyReport(req, proxy),
    }));
    return;
  }
  const target = join(SITE, path.endsWith(sep) ? path + "index.html" : path);
  if (target !== SITE && !target.startsWith(SITE + sep)) { res.writeHead(403).end(); return; }
  try {
    const ext = extname(target);
    const text = COMPRESSIBLE.has(ext);
    const { body, gzipped, etag } = await siteFile(target, text && req.headers.range === undefined && acceptsGzip(req.headers["accept-encoding"]));
    const headers = { "content-type": TYPES[ext] || "application/octet-stream", etag, "cache-control": "no-cache" };
    if (text) headers.vary = "Accept-Encoding";
    if (noneMatch(req.headers["if-none-match"], etag)) { res.writeHead(304, headers).end(); return; }       // the browser's copy is current: no body
    headers["content-length"] = body.length;
    if (gzipped) headers["content-encoding"] = "gzip";
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
});

server.on("upgrade", (req, socket) => {
  const url = parseUrl(req.url);
  if (!url) { socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
  if (url.pathname !== "/ws") { socket.end("HTTP/1.1 404 Not Found\r\n\r\n"); return; }
  // Browsers say where the page came from; refuse a page on another site. No Origin: not a browser.
  if (req.headers.origin !== undefined) {
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* "null" and the like */ }
    if (from === null || from !== req.headers.host) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  }
  const ws = acceptWebSocket(req, socket, { maxPayload: FRAME_MAX });
  if (!ws) return;
  const addr = addressOf(req);
  const release = limits.openConnection(addr);
  if (!release) {
    ws.send(JSON.stringify({ t: "error", error: LIMIT_MESSAGE }));
    ws.close();
    return;
  }
  const bucket = limits.messageBucket();
  // A WebSocket ping or pong frame costs a bucket token as a message does; over the budget the connection is told and closed (ws.js).
  ws.oncontrol = () => { if (bucket.take()) return true; ws.send(JSON.stringify({ t: "error", error: LIMIT_MESSAGE })); ws.close(); return false; };
  // A peer that stopped reading is closed by ws.js once too much is waiting for it; say so, without saying who (no address, no name).
  ws.onbacklog = (waiting, limit) => console.error(JSON.stringify({ event: "ws-backlog", at: new Date().toISOString(), table: peer.code, role: peer.role, waiting, limit }));
  let seat = null;                                         // this connection's seat, for `online`
  let wide = 0;                                            // a player's larger frame while their table takes offered characters (tables.js)
  const peer = { send: (text) => ws.send(text), ping: () => ws.ping(), code: null, role: null, userId: null, approved: false, report: null, at: 0, heard: Date.now(), asked: 0, silent: false };
  ws.onheard = () => heard(peer);
  const session = tables.connect({
    addr,
    close() { try { ws.close(); } catch { /* already closed */ } },      // the table closes an old seat's socket (a reseat, a sign-out)
    frameMax(bytes) { wide = bytes; if (peer.role !== "dm") ws.maxPayload = Math.max(FRAME_MAX, wide); },
    drained: (ms) => ws.drained(ms),               // settles when the kernel has taken what was sent: an export holds its place until then (#1426)
    rescue: rescueAllowed(req, process.env),       // the localhost last resort (dm-desks.md): decided here, from this request alone
    send(msg) {
      if (msg.t === "welcome") {
        if (seat) sit(seat, -1);
        seat = seatKey(msg.code, msg.token); sit(seat, 1);
      }
      // Only a seated DM's frame is large; any other welcome puts it back (travel W3: the DM's frame holds a 4 MB world pack).
      if (msg.t === "welcome") ws.maxPayload = msg.role === "dm" ? DM_FRAME_MAX : Math.max(FRAME_MAX, wide);
      ws.send(JSON.stringify(msg));
      if (msg.t === "welcome") {
        if (peer.code && peer.code !== msg.code) unseat(peer, peer.code);
        Object.assign(peer, { code: msg.code, role: msg.role, userId: msg.userId, approved: !!msg.approved });
        if (!peers.has(msg.code)) peers.set(msg.code, new Set());
        peers.get(msg.code).add(peer);
        if (peer.approved) catchUp(peer);
        if (peer.role === "dm") dmBack(peer.code, peer.userId);
        else if (peer.approved && !dmHere(peer.code)) {
          const away = dmAway.get(peer.code);
          if (!away) dmLeft(peer.code);
          else if (away.told) peer.send(JSON.stringify({ t: "link", from: away.from, state: "away" }));
        }
      }
    },
  });
  ws.onmessage = (text) => {
    if (!bucket.take()) {
      ws.send(JSON.stringify({ t: "error", error: LIMIT_MESSAGE }));
      ws.close();
      return;
    }
    let msg;
    try { msg = JSON.parse(text); } catch { msg = undefined; }
    // A player's larger frame (`wide`) is for an offered character and nothing else.
    if (peer.role !== "dm" && msg?.t !== "offer" && Buffer.byteLength(text) > FRAME_MAX) {
      ws.send(JSON.stringify({ t: "error", error: "That message is too large." }));
      ws.close();
      return;
    }
    if (msg === undefined) return;
    // A ping costs one bucket token like any message (taken above), so a flood of pings is limited and closed like any other flood.
    // It is not exempt: a free message type would be a free way to keep a connection busy. At one every few seconds it costs a
    // legitimate client nothing.
    if (msg?.t === "ping") { ws.send(JSON.stringify({ t: "pong", n: Number.isSafeInteger(msg.n) ? msg.n : 0 })); return; }
    if (msg?.t === "link") { relayLink(peer, msg); return; }
    // A browser's error report touches no table: nothing is sent back, saved or journalled, and a refused or throttled one is dropped silently.
    if (msg?.t === "clientError") { try { crashReports.clientError(msg.report, { conn: peer, table: peer.code }); } catch { /* never in the way of play */ } return; }
    if ((msg?.t === "host" && !limits.allowHost(addr)) || (msg?.t === "join" && !limits.allowJoin(addr))) {
      ws.send(JSON.stringify({ t: "error", error: LIMIT_MESSAGE }));
      return;
    }
    // A handler that throws (a damaged table file, a bug) costs that message an error frame, not the process: the failure is logged
    // with its stack so it is not hidden, and the socket carries on.
    // Leaving puts the socket back to the small frame before anything else runs, so a failure on the way cannot skip it.
    if (msg?.t === "leave") { wide = 0; ws.maxPayload = FRAME_MAX; }
    try { session.receive(msg); }
    catch (err) {
      console.error(`A "${String(msg?.t).slice(0, 20)}" message failed: ${err?.stack ?? err}`);
      try { ws.send(JSON.stringify({ t: "error", error: "The server could not handle that message." })); } catch { /* the socket is gone */ }
    }
  };
  ws.onclose = () => { release(); if (peer.code) unseat(peer, peer.code); if (seat) { sit(seat, -1); seat = null; } session.disconnect(); };
});

server.listen(PORT, () => console.log(`Hextable table server at http://localhost:${server.address().port} (${tables.savedSize()} saved tables, ${identity.keyId ? `server key ${identity.keyId}` : "no server key"})`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { flush(); journal.flushSync(); process.exit(0); });

// A delete the operator asked for while the server was stopped is done at start; one asked for while it runs, within a few seconds.
const takeDowns = () => { try { tables.applyTakedowns(); } catch (err) { console.error(`The operator's pack delete failed: ${err?.stack ?? err}`); } };
takeDowns();
setInterval(takeDowns, Number(process.env.OPS_CHECK_MS) > 0 ? Number(process.env.OPS_CHECK_MS) : 5000).unref();

// Once a minute: tables nobody is at are saved and dropped from memory, long-untouched ones are archived. Never allowed to throw into the timer.
setInterval(() => {
  try {
    const r = tables.sweep();
    if (r.evicted.length || r.archived.length) console.log(`tables: ${r.evicted.length} evicted from memory, ${r.archived.length} archived`);
  } catch (err) { console.error(`Sweep failed: ${err?.stack ?? err}`); }
}, 60_000).unref();

// Nightly backup (backup.js): only when BACKUP_DIR is set. Checked every ten minutes, so a server that was down at 03:00 makes it up when it is back.
const BACKUP_DIR = (process.env.BACKUP_DIR ?? "").trim();
if (BACKUP_DIR) {
  const hour = Math.min(23, whole(process.env.BACKUP_HOUR, 3));
  // On the same disk as the tables a backup guards against a bad save, not against losing the disk: say so once at start.
  Promise.all([realish(DATA), realish(BACKUP_DIR)]).then(async ([d, b]) => {
    const { statSync } = await import("node:fs");
    const dev = (p) => { for (let x = p; ; x = join(x, "..")) { try { return statSync(x).dev; } catch { if (x === join(x, "..")) return null; } } };
    if (dev(d) !== null && dev(d) === dev(b)) console.error(`BACKUP_DIR ${BACKUP_DIR} is on the same disk as DATA_DIR ${DATA}: backups there help against a bad save but not if the disk is lost. Use the host's volume backups or a different disk as well.`);
  }).catch(() => {});
  let failures = 0, notBefore = 0;
  const nightly = async () => {
    try {
      if (Date.now() < notBefore || !(await backupDue(BACKUP_DIR, new Date(), hour))) return;
      flush();
      const r = await runBackup({ dataDir: DATA, backupDir: BACKUP_DIR, keep: whole(process.env.BACKUP_KEEP, 7) || 7, archive: process.env.BACKUP_ARCHIVE || "auto",
        archiveMax: whole(process.env.BACKUP_ARCHIVE_MAX_MB, 500) * 1024 * 1024, log: (l) => console.log(l) });
      if (r.busy) return;
      if (r.ok) { failures = 0; return; }
      // After a failed run, wait before the next: an hour, then two, then four, at most six, so a full disk costs a log line now and then, not a copy every ten minutes.
      notBefore = Date.now() + Math.min(6, 2 ** failures++) * 3600_000;
      console.error(`Backup failed: ${r.error} (next try in ${Math.min(6, 2 ** (failures - 1))} h)`);
    } catch (err) { console.error(`Backup failed: ${err?.message ?? err}`); }
  };
  setInterval(nightly, 10 * 60_000).unref();
  setTimeout(nightly, 60_000).unref();
}
