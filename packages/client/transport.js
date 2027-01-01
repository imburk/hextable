// How the client reaches a game. Both transports expose the same shape, so the UI
// doesn't know whether the rules engine is running in this tab or on a server.
//   { you, send(action), ask(action, run?), undo(), redo(), undoInfo: { undo, redo, pins }, rewind(to) (solo; online, the DM sends {t:'rewind'}),
//   `ask` (#2278, message ids) sends as `send` does and resolves with the answer to that action alone, { ok } or { ok: false, code, error };
//   what `ask` sends is not told to `on.error`. At a table it goes with an `id` on its frame; `send` sends the bytes it always did.
//     on: { update(state, events), error(msg), lobby(info), welcome(you), undoable(info) } }
//   Online only: homebrew packs (docs/specs/homebrew.md, packages/server/README.md "Homebrew packs"): `on.packs(msg)` and `on.packData(msg)` pass the
//   table's messages on as they come (packmanager.js keeps what they carry); `packData(id)` asks for one pack's data; `packOp(msg)` sends a DM's
//   `{t:'pack', ...}` and resolves with the table's `packs` answer or rejects with its error frame ({ error, problems?, blockers? }). While
//   `holdUpdates()` says a pack's data is still on its way, updates wait (in order, at most 4 seconds) so a state never names a spell the page lacks.
//   The world pack (docs/specs/travel.md, Decision 2; W3), both transports: `worldOp(pack)` loads or replaces the game's world (the DM's)
//   and resolves with `{ t:'world', world: { id, name, version, hash, nodes, maps, routes, tables } }` or rejects with { error, problems? };
//   `on.world(msg)` says what world the game has. Solo keeps the pack in IndexedDB (`hextable-world`) and its pictures with the tab's
//   files, and puts the pack's map into an action that needs it (`fillMap`), as the table server does.
//   Online only: `link` (this connection's state: { known, state, label, text, rtt }), `links` (what the table told us of the others':
//   Map userId -> { state, rtt, at }: for the DM every player's, for a player the DM's), `dmAway` (a player's: the server says the DM has no connection, #2418), `on.link()` and `on.links()` when either changes.
import { apply } from './shared/engine.js';
import { newGame } from './shared/scenario.js';
import { createReceiver } from './shared/patch.js';
import { migrate, VERSION } from './shared/migrate.js';
import { lintMap, migrateMap } from './shared/map.js';
import { arrivalSpots } from './shared/places.js';
import { createHistory, describeStep, mark, undoable } from './shared/history.js';
import { capTimeline, TIMELINE_CAP } from './shared/timeline.js';
import { EXPORT_ASSET_BYTES } from './shared/handouts.js';
import { HOMEBREW_LIMITS } from './shared/content/schema.js';
import { PackError } from './shared/content/registry.js';
import { addCarried, cleanPacks, inUse, packsMatch, vetAdd, vetCarried, vetPacks, vetUpdate } from './shared/content/packs.js';
import { fillStage, lintAdventure, moduleRecord, rebase, rebaseOnto, refusal, rewriteAssets, startAdventure, tableFills } from './shared/adventure.js';
import { localAssets, serverAssets } from './assets.js';
import { assetBytesOf, exportFirst, fillMap, indexOf, loadWorld, needsMap, nodeMapOf, picturesShown, storedWorld, worldSummary } from './shared/worldpack.js';
import { deskSays, seatGone, loadAsk } from './startflow.js';
import { sessionKeeper, deskKeeper } from './windowseat.js';
import { LINK, LINK_FAST, start as linkStart, back as linkBack, step as linkStep, explain as linkExplain, average as linkAverage } from './linkquality.js';

export const SOLO_KEY = 'hextable.solo';              // the browser's solo save; a window that plays a copy has its own key (#625)
export const WORKSHOP_KEY = 'hextable.workshop';      // the map made from the start page with no game (start-page.md S3): the solo engine under another key
// The kept Save as module form holds the DM's private notes (adventureexport.js, `table:<code>` or `solo:<save key>`): it goes with its game.
const dropModuleForm = (seat) => { try { localStorage.removeItem(`hextable.savemodule:${seat}`); } catch { /* storage unavailable */ } };
/** A table this device forgets for good. */
export const forgetTableForm = (code) => { if (code) dropModuleForm(`table:${code}`); };
// ---------- the workshop's map, offered when a game starts (#2304) ----------
// Read from the workshop's save as it is on the device: no game is started and its writer is not claimed, so a workshop open in another tab is left alone.
export const OWN_MAP_BYTES = 1024 * 1024;              // the most a `loadMap` may weigh at a hosted table (server tables.js MAX_MAP_ACTION_BYTES; a test pins the two)
/** The map without the workshop's play record: what its heroes saw, and the rooms shown to them (a game's own heroes show theirs as they arrive). */
export function cleanOwnMap(doc) {
  const map = structuredClone(doc);
  delete map.seen;
  for (const r of Array.isArray(map.regions) ? map.regions : []) delete r.revealed;
  return map;
}
/** null when the workshop holds no map; else { name, map, problem, tooBig }: `problem` says why no game can start on it (else null), `tooBig` that no hosted table takes it. Never throws. */
export function workshopMap(storage = globalThis.localStorage, party = 4) {
  let raw; try { raw = storage.getItem(WORKSHOP_KEY); } catch { return null; }
  if (!raw) return null;
  let name = 'Unreadable map';
  try {
    const saved = JSON.parse(raw); delete saved.timelineIn;
    if (!saved?.map || saved.map.holding) return null;
    if (typeof saved.map.name === 'string' && saved.map.name) name = saved.map.name;
    const state = migrate(saved);
    if (state.version !== VERSION) return { name, map: null, problem: 'It was made by a newer version of the game.', tooBig: false };
    const map = migrateMap(cleanOwnMap(state.map));
    const problem = lintMap(map)[0] ?? arrivalSpots(map, party).problem ?? null;
    return { name, map, problem, tooBig: new TextEncoder().encode(JSON.stringify({ type: 'loadMap', map })).length > OWN_MAP_BYTES };
  } catch { return { name, map: null, problem: 'It could not be read.', tooBig: false }; }
}
/** The pictures under a map's levels are files of this device (IndexedDB): each is put up at the table before the map is sent. -> { map, lost } */
export async function carryPictures(doc, to, from = localAssets()) {
  const map = structuredClone(doc), sent = new Map();
  let lost = 0;
  for (const level of map.levels) {
    if (!level.image) continue;
    const was = level.image.asset;
    try {
      if (!sent.has(was)) sent.set(was, (await to.upload(await from.blob(was))).id);
      level.image.asset = sent.get(was);
    } catch { delete level.image; lost++; }
  }
  return { map, lost };
}

// Reconnect delay (#1399): equal jitter on the same cap, so seats do not all resume together after a server restart. `rand` is a number in [0, 1).
export function reconnectDelay(retry, rand = Math.random(), base = 500, cap = 8000) {
  const top = Math.min(cap, base * 2 ** Math.min(retry, 30));
  return Math.floor(top / 2 + rand * (top / 2));
}
// `ask` over `send` (#2278): `t.send` takes, first thing, the answer's taker (`take()`); a send that goes later puts it back (`give`). It goes through
// `t.send` as it is at the call, so whatever watches `send` (feedback.js) sees these actions too. `run` is how it is sent, when that is not `t.send`
// itself: a pop-out's action goes through the page's `act()`, which sends it (or does not: `not-sent`).
export function asking(t, waitMs = 15000) {
  let next = null;
  t.ask = (action, run = () => t.send(action)) => new Promise((resolve) => {
    const timer = setTimeout(() => done({ ok: false, code: 'no-answer', error: 'The table did not answer.' }), waitMs);
    timer.unref?.();
    const done = (a) => { clearTimeout(timer); resolve(a); };
    next = done;
    try { run(); } catch { done({ ok: false, code: 'failed', error: "The game couldn't make sense of that action." }); }
    if (next === done) { next = null; done({ ok: false, code: 'not-sent', error: 'That was not sent.' }); }
  });
  return { take() { const r = next; next = null; return r; }, give(r) { next = r; } };
}

// Run `fn` once when the browser is idle (a timer where there is no idle callback; never later than a second).
function whenIdle(fn) {
  const g = globalThis;
  if (g.requestIdleCallback) { const id = g.requestIdleCallback(fn, { timeout: 1000 }); return () => g.cancelIdleCallback?.(id); }
  const id = setTimeout(fn, 250); return () => clearTimeout(id);
}
const pendingWrites = new Map();       // a transport's waiting write -> { key, drop }; it leaves when it has written or been dropped
export function flushSaves() { for (const w of [...pendingWrites.keys()]) w(); }
globalThis.addEventListener?.('pagehide', flushSaves);
globalThis.document?.addEventListener?.('visibilitychange', () => { if (globalThis.document.visibilityState === 'hidden') flushSaves(); });

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

// What an export looks like, and how it reaches the DM's disk: a JSON file named hextable-<code>-<date>.json.
export function downloadTable(table) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(table, null, 1)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `hextable-${table.code}-${table.exportedAt.slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// A saved table (the file Export table made) opened as a NEW table (docs/specs/dm-desks.md, "Opening a saved table"; POST ./table-import, the table server's
// table-import.js). The file goes up as it is, as a Blob: the browser streams it from disk, and `onProgress({ sent, total })` says how far it is. The desk key, if this
// browser holds one, rides in a header (never in the URL); the server answers { code, token, ... } and this window is then seated with `{ t: 'resume', code, token }`.
// Resolves { status, body } as the server answered (a network failure is status 0). On 201 the new table is remembered for this window and a desk key the server made is kept.
export function openSavedTable(file, { name = '', onProgress = () => {}, make = () => new XMLHttpRequest() } = {}) {
  return new Promise((resolve) => {
    const x = make();
    const fail = (error) => resolve({ status: 0, body: { error } });
    x.open('POST', './table-import');
    x.setRequestHeader('content-type', 'application/json');
    if (desk.has()) x.setRequestHeader('x-hextable-desk', desk.get());
    if (name) x.setRequestHeader('x-hextable-name', encodeURIComponent(name));
    if (file.name) x.setRequestHeader('x-hextable-file', encodeURIComponent(file.name));
    if (x.upload) {
      x.upload.onprogress = (e) => onProgress({ sent: e.loaded, total: e.lengthComputable ? e.total : file.size });
      x.upload.onload = () => onProgress({ sent: file.size, total: file.size, done: true });
    }
    x.onerror = x.ontimeout = x.onabort = () => fail('The server could not be reached, so nothing was opened. Check the connection and try again.');
    x.onload = () => {
      let body = null; try { body = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (!body || typeof body !== 'object') body = { error: `The server answered ${x.status} and nothing was opened.` };
      if (x.status === 201 && typeof body.code === 'string' && typeof body.token === 'string') {
        keeper.remember({ code: body.code, token: body.token, name: String(body.name ?? name), dm: true });
        if (typeof body.deskKey === 'string') desk.set(body.deskKey);
        delete body.deskKey;                                   // kept, never shown or passed on
      }
      resolve({ status: x.status, body });
    };
    x.send(file);
  });
}

// ---------- solo: the homebrew packs this browser keeps (docs/specs/homebrew.md, "pack vetting moves into the rules package"; DEBT T51) ----------
// The packs are the browser's, kept beside the saved game under `hextable.solo.packs` as a list of `{ id, version, hash, data }`. What storage holds is NEVER
// trusted: it is size-checked before it is parsed, and every record goes through `cleanPacks` (the registry's budget and strict lint, the hash, the
// cross-pack rules) each time it is read; what fails is dropped and the player is told why. This mirrors what the table server does with a table's file.
export const SOLO_PACKS_KEY = 'hextable.solo.packs';
// The most the key may hold, in characters (a character is at least a byte, so more than this is more than the packs may be): four packs at their limit.
export const SOLO_PACKS_MAX = HOMEBREW_LIMITS.packs * (HOMEBREW_LIMITS.packBytes + 1024) + 1024;
const PACK_TEXT_MAX = 2 * HOMEBREW_LIMITS.packBytes;           // a pack sent as text is read up to twice its limit (as the table does); the rules' budget then bounds the pack itself
const PACK_PROBLEMS_SHOWN = 20;
const SHOWN_DROPS = 8;

// What storage holds of the packs: `{ packs: [records that pass], dropped: [{ id, reason, held? }], held: [{ id, record }] }`. Never throws, whatever the key holds.
// A record that is shaped like a stored pack (an id, a version, a hash and the pack) but does not pass is DROPPED (never installed, never parsed beyond what the check does)
// and also HELD: the browser goes on keeping it, untouched, through later writes, until the player removes it or adds the same pack again from a file. What is not even a
// record (nonsense, not a list, a value that is not an object) is dropped with its message and not kept.
export function readSoloPacks(storage = globalThis.localStorage) {
  let raw;
  try { raw = storage.getItem(SOLO_PACKS_KEY); } catch { return { packs: [], dropped: [], held: [] }; }       // storage is off: there is nothing to read
  if (raw === null || raw === undefined) return { packs: [], dropped: [], held: [] };
  const lost = (reason) => ({ packs: [], dropped: [{ id: null, reason }], held: [] });
  if (typeof raw !== 'string') return lost('what this browser kept was not text');
  if (raw.length > SOLO_PACKS_MAX) return lost(`what this browser kept is ${Math.round(raw.length / 1024)} KB, more than four packs can be; it was not read`);
  let list;
  try { list = JSON.parse(raw); } catch { return lost('what this browser kept was not readable (it is not JSON)'); }
  const r = cleanPacks(list);
  const shaped = (Array.isArray(list) ? list : []).filter((p) => p && typeof p === 'object' && !Array.isArray(p) && typeof p.id === 'string' && Object.keys(p).sort().join() === 'data,hash,id,version'
    && !r.packs.some((g) => g.id === p.id && g.version === p.version && g.hash === p.hash));
  const held = [], dropped = [];
  for (const d of r.dropped.slice(0, SHOWN_DROPS)) {
    const at = d.id === null ? -1 : shaped.findIndex((p) => p.id.slice(0, 60) === d.id);
    if (at < 0) { dropped.push(d); continue; }
    held.push({ id: d.id, record: shaped.splice(at, 1)[0] });
    dropped.push({ ...d, held: true });
  }
  if (r.dropped.length > SHOWN_DROPS) dropped.push({ id: null, reason: `and ${r.dropped.length - SHOWN_DROPS} more records that were not packs; they are not kept` });
  return { packs: r.packs, dropped, held };
}
// Keeps the packs (and, untouched, the records that could not be loaded: `held`), and says how it went: null when the browser has them, 'room' when together they would
// pass the limit of what the key may hold (nothing is written), 'storage' when the browser would not keep them (a full or switched-off storage throws, and a store that took
// it quietly is read back).
export function writeSoloPacks(records, held = [], storage = globalThis.localStorage) {
  try {
    const text = JSON.stringify([...records.map(({ id, version, hash, data }) => ({ id, version, hash, data })), ...held.map((h) => h.record)]);
    if (text.length > SOLO_PACKS_MAX) return 'room';
    storage.setItem(SOLO_PACKS_KEY, text);
    return storage.getItem(SOLO_PACKS_KEY) === text ? null : 'storage';
  } catch { return 'storage'; }
}
// A saved game's packs against the packs this browser holds: the sentences the player is told when the game was played with packs that are not here
// (or are another version), with a word on what in the game still names a pack that is gone. Pure.
export function soloPackNotes(state, held) {
  const notes = [];
  for (const need of state?.packs ?? []) {
    const have = held.find((p) => p.id === need.id);
    if (!have) {
      let uses = []; try { uses = inUse(state, need.id); } catch { /* nothing to add */ }
      notes.push({ id: need.id, reason: `this game was saved with it (version ${need.version}), but this browser no longer has it, so the game opens without it${uses.length ? `. These still name it and will show as missing until the pack is added again: ${uses.slice(0, 3).join('; ')}` : ''}` });
    } else if (have.version !== need.version || have.hash !== need.hash) notes.push({ id: need.id, reason: `this game was saved with ${have.version !== need.version ? `version ${need.version}` : 'other contents'} of it, but this browser holds ${have.version !== need.version ? `version ${have.version}` : 'a different copy'}, which the game now uses` });
  }
  return notes;
}

// ---------- solo: the world pack this browser keeps (docs/specs/travel.md, Decision 2, "Solo play keeps it in IndexedDB with the device's assets") ----------
// One record, `{ id, version, hash, data, assets }` as the table server keeps it: `data` the pack without its pictures' bytes (they are
// the tab's files, packages/client/assets.js) and `assets` the files' ids by the pack's picture keys. What IndexedDB gives back is checked
// for that shape before it is used; anything else is let go.
const WORLD_DB = 'hextable-world';
const worldDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(WORLD_DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('world');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(new Error('This browser will not keep a world.'));
});
async function worldStore(mode, fn) {
  const d = await worldDb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('world', mode), out = fn(tx.objectStore('world'));
    tx.oncomplete = () => resolve(out.result);
    tx.onerror = tx.onabort = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? 'This browser has no room left for the world.' : 'This browser could not keep the world.'));
  });
}
const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const soloWorldShape = (w) => isRec(w) && typeof w.id === 'string' && Number.isInteger(w.version) && typeof w.hash === 'string' && isRec(w.data)
  && isRec(w.data.world) && Array.isArray(w.data.nodes) && (w.data.maps === undefined || isRec(w.data.maps)) && isRec(w.assets);
// ---------- solo: the timeline, kept apart from the saved game (DEBT T182) ----------
// The solo save is one string in localStorage; the timeline (up to 5,000 entries) is most of it. It lives in IndexedDB instead, one record `{ v: 1, timeline }` per save key,
// and the string holds the game with an empty timeline and the flag `timelineIn`. A save without the flag is an old one: its timeline is in the string and is moved over on
// the next write. Where IndexedDB is missing or refuses, the string holds the whole game as before.
const TL_DB = 'hextable-solo-timeline', TL_STORE = 'timeline', TL_FLAG = 'timelineIn', TL_WAIT = 4000;      // TL_WAIT: how long (ms) the first update waits for the read (T192)
let tlDb = null;
const timelineDb = () => (tlDb ??= new Promise((resolve, reject) => {
  if (typeof indexedDB === 'undefined') return reject(new Error('This browser has no IndexedDB.'));
  let req; try { req = indexedDB.open(TL_DB, 1); } catch (err) { return reject(err); }
  req.onupgradeneeded = () => req.result.createObjectStore(TL_STORE);
  req.onsuccess = () => resolve(req.result);
  req.onerror = req.onblocked = () => reject(new Error('This browser will not keep the timeline.'));
}).catch((err) => { tlDb = null; throw err; }));
async function timelineStore(mode, fn) {
  const d = await timelineDb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(TL_STORE, mode), out = fn(tx.objectStore(TL_STORE));
    tx.oncomplete = () => resolve(out.result);
    tx.onerror = tx.onabort = () => reject(new Error('This browser could not keep the timeline.'));
  });
}
const timelineOf = (rec) => (isRec(rec) && Array.isArray(rec.timeline) ? rec.timeline : null);
const forgotten = new Map();           // save key -> how many times it was forgotten; a write still waiting on IndexedDB does not bring a forgotten game back
const forgottenCount = (k) => forgotten.get(k) ?? 0;
async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- solo: the adventure modules this browser keeps (docs/specs/adventure-module.md, Decision 7, build row A4) ----------
// A module read from a zip is kept in IndexedDB (`hextable-modules`) by its hash, as `{ hash, alias, manifest, data }` with the device's own picture ids in `data` (the zip
// itself is not kept); its pictures are files of the modules' room in the device's asset store (assets.js). The saved game holds only the small record in `s.campaign`, and a
// module is found again by that record's hash: a reload goes on with the game. What IndexedDB gives back is checked for its shape before it is used.
const MODULES_DB = 'hextable-modules';
const modulesDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(MODULES_DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('modules');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(new Error('This browser will not keep adventure modules.'));
});
async function moduleStore(mode, fn) {
  const d = await modulesDb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('modules', mode), out = fn(tx.objectStore('modules'));
    tx.oncomplete = () => resolve(out.result);
    tx.onerror = tx.onabort = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? 'This browser has no room left for adventure modules.' : 'This browser could not keep the adventure module.'));
  });
}
export const soloModuleShape = (r) => isRec(r) && typeof r.hash === 'string' && typeof r.alias === 'string' && isRec(r.manifest) && isRec(r.data);
const MODULE_KEY = (hash) => (String(hash).startsWith('sha256:') ? String(hash) : `sha256:${hash}`);
// The modules this browser keeps, by hash ("sha256:...").
async function readModules() {
  const out = new Map();
  try { for (const r of await moduleStore('readonly', (st) => st.getAll())) if (soloModuleShape(r)) out.set(MODULE_KEY(r.hash), r); } catch { /* none kept, or storage is off */ }
  return out;
}
const MODULE_ASSET_ID = /^[A-Za-z0-9_-]{8,64}$/;

// A module read by `readModuleZip` (client/modulezip.js), checked and kept: the pictures into the modules' room (one the device already has, byte for byte, is used again),
// the record into IndexedDB. `others` are the aliases the game already has. Resolves { ok, problems } or { ok: true, unpacked, hash, alias, ids, added, record, lint }.
// `added` are the files this call wrote, `before` the record this browser already had of the module (a saved game may be playing from it): `forgetModule(prepared)`
// takes the files back out and puts `before` back, or removes the record this call made, if the game then refuses the module. Nothing is kept on a refusal.
export async function keepModule(read, { assets = localAssets(), others = [], alias: asked, progress } = {}) {
  const unpacked = { manifest: read.manifest, data: read.data, found: read.found };
  const lint = lintAdventure(unpacked, { found: read.found });
  if (!lint.ok) return { ok: false, problems: refusal(lint) };
  const { hashOf } = await import('./adventureimport.js');       // the dialog's file, loaded when a module is opened (it names the zip wrapper, which no page load does)
  const hash = await hashOf(unpacked);
  const id = read.manifest.module.id;
  let alias = asked ?? id;
  if (!asked) for (let n = 2; others.includes(alias); n++) alias = `${id}-${n}`;
  const have = new Map();
  try { for (const a of (await assets.list({ room: 'module' })).assets) if (a.sha256) have.set(a.sha256, a.id); } catch { /* no files yet */ }
  const ids = {}, added = [];
  const takeBack = async () => { for (const a of added) { try { await assets.remove(a); } catch { /* best effort */ } } };
  let done = 0;
  for (const pid of read.found ?? []) {
    progress?.(done++, read.found.length);       // a big module's pictures take a while on a phone: the dialog says how far it is
    const line = read.manifest.pictures?.[pid], bytes = read.pictures?.[pid];
    if (!line || !bytes) continue;
    if (have.has(line.sha256) && MODULE_ASSET_ID.test(have.get(line.sha256))) { ids[pid] = have.get(line.sha256); continue; }
    try {
      const rec = await assets.upload(new File([bytes], String(line.file).split('/').pop(), { type: line.mime }), { room: 'module', sha256: line.sha256 });
      added.push(rec.id); have.set(line.sha256, rec.id); ids[pid] = rec.id;
    } catch (err) { await takeBack(); return { ok: false, problems: [`Picture "${pid}" could not be kept: ${err.message}`] }; }
  }
  // A lean copy's missing picture is the device's own file when the device holds one with the same SHA-256 (as the table server matches it).
  for (const pid of lint.missing ?? []) { const sha = read.manifest.pictures?.[pid]?.sha256; if (sha && have.has(sha) && MODULE_ASSET_ID.test(have.get(sha))) ids[pid] = have.get(sha); }
  const data = rewriteAssets(read.data, ids).data;
  const record = { hash, alias, manifest: structuredClone(read.manifest), data };
  let before;
  try {
    before = await moduleStore('readonly', (st) => st.get(hash));
    await moduleStore('readwrite', (st) => st.put(record, hash));
    try { await navigator.storage?.persist?.(); } catch { /* the browser decides */ }
  } catch (err) { await takeBack(); return { ok: false, problems: [err.message] }; }
  return { ok: true, unpacked, hash, alias, ids, added, before, record, lint, assets };
}
// Takes back what `keepModule` kept for a module that was then not used (the record, and the pictures this call wrote; a picture another module also uses was not written by it).
export async function forgetModule(kept, { keepRecord = false } = {}) {
  if (!keepRecord) { try { await moduleStore('readwrite', (st) => (kept.before ? st.put(kept.before, kept.hash) : st.delete(kept.hash))); } catch { /* best effort */ } }
  for (const a of kept.added) { try { await kept.assets.remove(a); } catch { /* best effort */ } }
}

// The homebrew packs a module carries become the game's with it, as the table server takes them (tables.js, `addModule`): vetted and counted together with those this
// browser keeps. -> null for a module with none, or `addCarried`'s answer ({ ok, packs, added, reused } or { ok: false, problems }).
function carriedPlan(data, have) {
  const carried = vetCarried(data?.homebrew ?? []).records;
  return carried.length ? addCarried(have, carried) : null;
}
// Keeps the plan's packs in this browser (one it kept unloaded under an added id is replaced): { held } when it has them, else { problem }.
function keepCarried(plan, held) {
  const rest = held.filter((h) => !plan.added.some((p) => p.id === h.id)), bad = writeSoloPacks(plan.packs, rest);
  if (!bad) return { held: rest };
  return { problem: bad === 'room' ? "With the module's homebrew packs this browser would keep more than the packs may take, so the module was not added. Remove a pack first."
    : "This browser could not keep the module's homebrew packs (its storage is full or turned off), so the module was not added." };
}

// A new solo game from a module (Decision 7, "Solo"): the module kept, `startAdventure` for the party, and the state held back until the next solo transport takes it
// (`localTransport` starts from it in place of the saved game, once, and then keeps it as its save). Nothing is written to the save or to the browser's packs here, so
// a window that is refused the save (another window plays it) has not touched them: the module's packs are kept by the transport that takes the game. Resolves { ok, problems } or { ok: true, title }.
let pending = null;
const PENDING_MS = 60000;
// `alias` is the name the module is added under (its id without it); `then(state)` gives actions taken as the DM once the game is made (millstart.js), a refusal of one refusing the start.
export async function startFromModule(read, { party, seed = (Math.random() * 1e9) | 0, progress, alias, then = () => [] } = {}) {
  pending = null;
  // Packs that cannot be taken are said before anything is kept.
  const plan = carriedPlan(read?.data, readSoloPacks().packs);
  if (plan && !plan.ok) return { ok: false, problems: plan.problems };
  const kept = await keepModule(read, { progress, alias });
  if (!kept.ok) return kept;
  let state;
  try {
    state = startAdventure(kept.unpacked, seed, { hash: kept.hash, party, alias: kept.alias, assets: kept.ids });
    for (const a of then(state)) { const r = apply(state, a, { role: 'dm', userId: 'local' }); if (!r.ok) throw new Error(r.error); }
  }
  catch (err) { await forgetModule(kept); return { ok: false, problems: [String(err?.message ?? err).slice(0, 300)] }; }
  pending = { state, kept, at: Date.now() };
  return { ok: true, title: read.manifest.module.title };
}
const takePending = () => { const p = pending; pending = null; return p && Date.now() - p.at < PENDING_MS ? p : null; };
// The held game as a transport takes it: the module's packs go to the browser first, counted against what it keeps now. -> { state }, or { refused: sentence }
// (the module is forgotten again, and the saved game is played).
function takeGame() {
  const p = takePending();
  if (!p) return {};
  const got = readSoloPacks(), plan = carriedPlan(p.kept.unpacked.data, got.packs);
  const refused = plan && !plan.ok ? plan.problems[0] : plan?.added.length ? keepCarried(plan, got.held).problem : undefined;
  if (!refused) return { state: p.state };
  forgetModule(p.kept);
  return { refused };
}
// The solo game being played in this window, so a button outside this file can add a module to it (`currentSolo()?.addModule(read)`).
let soloNow = null;
export const currentSolo = () => soloNow;
// The table this window is seated at, so the DM's Add a module can send its zip (`currentTable()?.addModule(zip)`).
let tableNow = null;
export const currentTable = () => tableNow;

// The valley's options for a grid and a party: squares if asked, a party if given (newGame's `party`, scenario.js), otherwise the hex valley with the four starters.
// Every new solo game starts with the party following the first hero (`follow`, #671).
const valleyOptions = (grid, party, heroless) => ({ follow: true, ...(grid === 'square' && { grid: 'square' }), ...(party && { party }), ...(heroless && { heroless }) });

// Solo: the engine runs here and you are the DM and every hero.
// `grid` is the grid a NEW game's valley is on ('square', or anything else for hexes); a saved game keeps its own.
// `party` is the heroes of a NEW game (see `partyProblems` in scenario.js); a saved game keeps its own.
// `heroless` starts a NEW game with nobody in it (the workshop, #2316); a saved game keeps its own.
// `saveKey` is the save this window plays (the browser's one by default; a copy has its own, #625). `readOnly` looks at a save another window is playing and
// writes nothing. `copyOf` is the save a NEW copy starts from (read once; the copy keeps its own from the first change).
export function localTransport({ timelineCap = TIMELINE_CAP, timelineWait = TL_WAIT, grid, party, saveKey = SOLO_KEY, readOnly = false, copyOf = null, heroless = false } = {}) {
  const taken = readOnly ? {} : takeGame(), fresh = taken.state ?? null;   // a game started from a module (startFromModule) is played in place of the saved one
  let untold = taken.refused;                                          // why it could not be, said once the page listens (start)
  const own = fresh ? null : store.get(saveKey), src = own ?? (copyOf && !fresh ? store.get(copyOf) : null);
  const tlFrom = src?.[TL_FLAG] ? (own ? saveKey : copyOf) : null;       // the save whose timeline is in IndexedDB, not in the string (a copy reads its source's)
  if (src) delete src[TL_FLAG];
  let state = fresh ?? migrate(src);       // a saved solo game may predate the current content ids
  if (fresh) store.del(`${saveKey}.pins`);                  // the copies kept to go back to belong to the game that was there
  if (!readOnly && (fresh || !own)) dropModuleForm(`solo:${saveKey}`);       // a new game: the last one's Save as module form is not its own
  let readsTimeline = !!tlFrom;
  if (!state || state.version !== VERSION) { state = newGame((Math.random() * 1e9) | 0, valleyOptions(grid, party, heroless)); readsTimeline = false; }
  // (a flagged string holds no timeline, or only the tail written while IndexedDB had not answered: the saved one joins in front when it answers, below)
  capTimeline(state.timeline, timelineCap);       // a game saved before the cap, or under a larger one
  // The browser's packs, checked again now (storage is not trusted): `records` are the packs that passed, `dropped` what did not and what the saved game
  // lost, told to the DM (the player) until the next change to the packs. The page's pack store installs them in the content lookups (start() hands them over).
  const got = readSoloPacks();
  let records = got.packs, dropped = got.dropped, held = got.held, loaded;
  const vet = (list) => { try { return vetPacks(list); } catch (err) { return { ok: false, problems: [`the packs could not be checked (${String(err?.message).slice(0, 100)})`] }; } };
  { const v = vet(records);
    if (!v.ok) { dropped = [...dropped, ...records.map((p) => ({ id: p.id, reason: `the packs cannot be used together: ${v.problems.slice(0, 2).join('; ')}`, held: true }))]; held = [...held, ...records.map((p) => ({ id: p.id, record: p }))]; records = []; loaded = []; } else loaded = v.loaded; }
  dropped = [...dropped, ...soloPackNotes(state, records)];
  const names = (list) => list.map(({ id, version, hash }) => ({ id, version, hash }));
  // `state.packs` says what is installed. After a load, a new game, an undo or a rewind (which put whole trees back) it is made to say so again, through the
  // engine as the DM and outside the undo history.
  const resync = () => {
    const want = names(records);
    if (packsMatch(state.packs ?? [], want) === true && JSON.stringify(state.packs) === JSON.stringify(want)) return;
    const r = apply(state, { type: 'setPacks', packs: want }, { role: 'dm', userId: 'local' });
    if (!r.ok) console.error(`solo: could not set the game's packs (${r.error})`);
  };
  resync();
  // The world pack (W3): read from IndexedDB once, at start. Until it has been read, an action that may need one of its maps waits for it
  // (it is refused with a sentence, as the table would never play a client's map where the pack has one).
  let world = null, worldRead = false;
  const worldReady = (async () => {
    try { const w = await worldStore('readonly', (st) => st.get('current')); world = soloWorldShape(w) ? w : null; }
    catch { world = null; }
    finally { worldRead = true; }
    if (world) t.on.world?.({ t: 'world', world: worldSummary(world.data, world.hash) });
  })();
  // The adventure modules (A4): read from IndexedDB once, at start, by the hash each campaign record names. A `stage` waits for them (as an action that needs the world waits).
  let modules = new Map(), modulesRead = false;
  const modulesReady = readModules().then((m) => { modules = m; }).finally(() => { modulesRead = true; });
  const aliasData = () => {
    const out = {};
    for (const [alias, rec] of Object.entries(state.campaign?.modules ?? {})) { const m = modules.get(MODULE_KEY(rec?.hash)); if (m) out[alias] = { manifest: m.manifest, data: m.data }; }
    return out;
  };
  // The undo history lives in this tab only: a reload starts it afresh. The pins for rewind (the start of
  // the last fight, the last rest) are kept in this browser beside the game, since the history is not;
  // `pinsError` says why there are none if the browser refused the space.
  const history = createHistory();
  const PINS = `${saveKey}.pins`;
  let pinsError = null;
  const saved = store.get(PINS);
  // A saved copy to go back to is let go if it was taken with other packs than this browser holds now: it could bring back what a missing pack made.
  if (saved && Object.values(saved).every((p) => !p || (p.tree?.version === VERSION && packsMatch(p.tree.packs ?? [], names(records)) === true))) history.restore({ v: 2, undos: [], redos: [], pins: saved });
  const keepPins = () => {
    if (readOnly) return;
    try { localStorage.setItem(PINS, JSON.stringify(history.dump().pins)); pinsError = null; }
    catch { history.clear(); store.del(PINS); pinsError = 'This browser has no room left to keep a copy of the table to go back to.'; }
  };
  const told = () => { t.undoInfo = { undo: history.list(), redo: history.listRedo(), pins: history.pins(), ...(pinsError && { pinsError }) }; t.on.undoable?.(t.undoInfo); };
  // Keeping the game. A refusal (the browser's storage is full or off) is SAID, once until a save works again, never swallowed (review R17): the page shows `on.saveError`.
  let saveFailing = false;
  // Writes are coalesced (#1399): a burst of actions writes once, when the browser is idle; `pagehide` and a hidden tab write at once (`flushSaves`).
  let dirty = false, queued = false, cancelIdle = null;
  // The timeline (T182): `joined` is false until it has been read from IndexedDB; a write waits for that. `confirmed` is true once IndexedDB holds this save's timeline, after which
  // the string is written without it. `idbOff` is set when IndexedDB refused: the string then holds the whole game, as it did before.
  let joined = !readsTimeline, confirmed = false, idbOff = readOnly || typeof indexedDB === 'undefined';
  // T192 (4): the read has a deadline. Past it `waiting` is true and the game starts with what the string holds; until the read answers, the string is written with the new
  // entries only (still flagged, so a reload reads the record again) and IndexedDB is not written. When it answers late, the old timeline is kept in `older`, in front of
  // the live one in every write (the live timeline is not changed: undo's steps count its entries). `on.older(entries)` tells the page, which keeps them apart too (T196).
  let waiting = false, older = [], toldOld = false;
  const sayOld = () => { if (toldOld || readOnly) return; toldOld = true; t.on.note?.('This browser would not keep the timeline apart, so it stays in the saved game, which grows as you play.'); };       // T192 (1)
  const persisted = () => (older.length ? (() => { const all = [...older, ...state.timeline]; capTimeline(all, timelineCap); return all; })() : state.timeline);
  const arrive = (r) => {
    if (r.err) { idbOff = true; waiting = false; sayOld(); if (joined && !readOnly) keep(); return; }       // unreadable: the game goes on with what the string holds, and is written whole from now on
    const got = r.got; if (got) capTimeline(got, timelineCap);
    if (!waiting) { state.timeline = [...(got ?? []), ...state.timeline]; confirmed = !!got && tlFrom === saveKey; return; }
    waiting = false; confirmed = false;
    if (!got) return void (readOnly || keep());
    if (readOnly) { state.timeline = [...got, ...state.timeline]; t.on.update?.(state, [], true); } else { older = got; keep(); t.on.older?.(got); }       // T196: the page shows them in front of the live ones (a copy: the page may not change what is written)
  };
  const timelineReady = readsTimeline ? new Promise((resolve) => {
    const read = timelineStore('readonly', (st) => st.get(tlFrom)).then((rec) => ({ got: timelineOf(rec) }), () => ({ err: true }));
    const timer = setTimeout(() => { waiting = true; joined = true; resolve(); }, timelineWait); timer.unref?.();
    read.then((r) => { clearTimeout(timer); arrive(r); joined = true; resolve(); });
  }) : Promise.resolve();
  const sayFailing = () => {
    if (saveFailing) return;
    saveFailing = true;
    t.on.saveError?.('This browser could not save your game: its storage is full or turned off. You can go on playing, but what you do now is lost if this window closes. Free some space, or use Export in the menu to keep a copy.');
  };
  const wholeString = () => { if (store.set(saveKey, older.length ? { ...state, timeline: persisted() } : state)) saveFailing = false; else sayFailing(); };      // today's single string, timeline in it
  const writeNow = () => {
    if (queued) { queued = false; cancelIdle?.(); }
    pendingWrites.delete(writeNow);
    if (!dirty) return;
    if (!joined) return void timelineReady.then(writeNow);       // the timeline is not back yet: writing now would save the game without it
    dirty = false;
    if (soloNow !== t) return;       // a transport that was replaced never writes over its successor's save
    if (idbOff || !Array.isArray(state.timeline)) { if (idbOff) sayOld(); return wholeString(); }
    if (waiting) { try { localStorage.setItem(saveKey, JSON.stringify({ ...state, [TL_FLAG]: true })); saveFailing = false; } catch { sayFailing(); } return; }
    const light = JSON.stringify({ ...state, timeline: [], [TL_FLAG]: true }), forgot = forgottenCount(saveKey);
    const lightString = () => { try { localStorage.setItem(saveKey, light); saveFailing = false; return true; } catch { return false; } };
    let put;
    try { put = timelineStore('readwrite', (st) => st.put({ v: 1, timeline: persisted() }, saveKey)); } catch { put = Promise.reject(new Error('no store')); }       // put copies the timeline now, so what is kept is this moment's
    if (confirmed) { if (!lightString()) sayFailing(); }            // IndexedDB already holds this save's timeline: the string goes at once, small
    else wholeString();                                             // not yet (a new or an old save): the whole string stays the safe copy until IndexedDB has kept the timeline
    put.then(() => {
      if (soloNow !== t || forgottenCount(saveKey) !== forgot) return;
      confirmed = true;
      if (!lightString()) sayFailing();
    }, () => {
      idbOff = true; confirmed = false; sayOld();
      if (soloNow === t && forgottenCount(saveKey) === forgot) wholeString();
    });
  };
  const drop = () => { dirty = false; if (queued) { queued = false; cancelIdle?.(); } pendingWrites.delete(writeNow); };
  const keep = () => {
    if (readOnly) return;
    dirty = true;
    if (!queued) { queued = true; cancelIdle = whenIdle(() => { queued = false; writeNow(); }); }
    pendingWrites.set(writeNow, { key: saveKey, drop });
  };
  const step = (kind, done) => {
    const s = history[kind](state);
    if (!s) return t.on.error(`Nothing to ${kind}.`);
    resync();
    keep();
    told();
    t.on.update(state, [{ type: done, label: s.label }]);
  };
  const packsMsg = (changed) => ({ t: 'packs', packs: records.map((p) => ({ id: p.id, name: p.data.pack.name, version: p.version, hash: p.hash })), ...(dropped.length && { dropped }), ...(changed && { changed }) });
  const dataMsg = (p) => ({ t: 'packData', id: p.id, version: p.version, hash: p.hash, data: p.data });
  const announce = (msg = packsMsg(), only = null, data = true) => { t.on.packs?.(msg); if (data) for (const p of only ? [only] : records) t.on.packData?.(dataMsg(p)); };
  // Which game this save holds, for the pop-out windows' seat (popchannel.js, #2354): kept with the save, new with a new game or copy. A window that only looks names none.
  const gameKey = `${saveKey}.game`, newGameId = () => { const id = Math.random().toString(36).slice(2, 10); if (!readOnly) store.set(gameKey, id); return id; };
  const gameId = readOnly ? null : (own && store.get(gameKey)) || newGameId();
  let answers;
  const t = {
    solo: true, you: { role: 'dm', userId: 'local', name: 'You', save: gameId }, on: {}, undoInfo: { undo: [], redo: [] }, assets: localAssets(),
    // The first update waits for the timeline (a moment, from this browser): the page builds its log and groups from what it is first given.
    start() { if (!joined) return void timelineReady.then(() => t.start()); announce(); told(); t.on.update(state, []); if (untold) { t.on.error(untold); untold = undefined; } if (world) t.on.world?.({ t: 'world', world: worldSummary(world.data, world.hash) }); },
    // The packs, as the table would say them to the DM, so the page's store builds and installs the overlay (packmanager.js): the list, then each pack's data.
    // Asked for again (the store does when it lacks one), the data comes at once.
    packData(id) { const r = records.find((p) => p.id === id); if (r) queueMicrotask(() => t.on.packData?.(dataMsg(r))); },
    // The DM's pack message, as the table server does it (packages/server/src/tables.js, handlers.pack), in the same order: the size of text, its parse,
    // the rules' checks (vetAdd / vetUpdate), what is in use (a removal), `setPacks` through the engine, and only when that has worked is the pack kept.
    // Resolves to the `packs` message, or rejects with { error, problems?, blockers? }. A refusal changes nothing: not the browser, not the overlay, not the game.
    packOp(msg) {
      return new Promise((resolve, reject) => {
        const refuse = (problems, extra = {}) => { const list = problems.slice(0, PACK_PROBLEMS_SHOWN).map((x) => String(x).slice(0, 300)); return reject({ error: new PackError(list).message, problems: list, ...extra }); };
        try {
          const op = msg?.op;
          if (op !== 'add' && op !== 'update' && op !== 'remove' && op !== 'discard') return reject({ error: 'Say what to do with the pack: add, update or remove.' });
          let id, record = null;
          if (op === 'discard') {                          // the player removes a pack this browser kept but could not load (nothing of it was ever in the game)
            id = msg.id;
            if (typeof id !== 'string' || !held.some((h) => h.id === id)) return reject({ error: 'That pack is not kept in this browser.' });
            const rest = held.filter((h) => h.id !== id), bad = writeSoloPacks(records, rest);
            if (bad) return reject({ error: 'This browser could not keep the change (its storage is full or turned off), so nothing was removed.' });
            held = rest; dropped = dropped.filter((d) => !(d.held && d.id === id));
            const answer = packsMsg({ op: 'remove', id });
            announce(answer, null, false);
            return resolve(answer);
          }
          if (op === 'remove') {
            id = msg.id;
            if (typeof id !== 'string' || !records.some((p) => p.id === id)) return reject({ error: 'That pack is not in this game.' });
            const uses = inUse(state, id);
            if (uses.length) return refuse([`The pack "${id}" is in use and cannot be removed yet: ${uses.join('; ')}.`], { blockers: uses });
          } else {
            let data = msg.pack;
            if (typeof data === 'string') {
              if (data.length > PACK_TEXT_MAX || new TextEncoder().encode(data).length > PACK_TEXT_MAX) return reject({ error: `That pack is too large: a pack may be at most ${HOMEBREW_LIMITS.packBytes} bytes.` });
              try { data = JSON.parse(data); } catch (err) { return refuse([`pack: is not JSON (${err.message})`]); }
            } else if (data === null || typeof data !== 'object') return reject({ error: 'Give the pack as a JSON document.' });
            const v = (op === 'add' ? vetAdd : vetUpdate)(records, data, { loaded });
            if (!v.ok) return v.form === 'error' ? reject({ error: v.problems[0] }) : refuse(v.problems);
            id = v.pack.id; record = v.record;
          }
          const next = op === 'remove' ? records.filter((p) => p.id !== id) : op === 'update' ? records.map((p) => (p.id === id ? record : p)) : [...records, record];
          // A pack added again from a file replaces the record of the same id this browser kept unloaded; the others stay as they are.
          const keptHeld = op === 'remove' ? held : held.filter((h) => h.id !== id);
          const was = names(records);
          const res = apply(state, { type: 'setPacks', packs: names(next) }, { role: 'dm', userId: 'local' });
          if (!res.ok) return reject({ error: res.error });
          const bad = writeSoloPacks(next, keptHeld), done = op === 'remove' ? 'removed' : op === 'update' ? 'updated' : 'added';
          if (bad) {                                      // the browser would not keep it: the game is put back as it was, and the player is told
            apply(state, { type: 'setPacks', packs: was }, { role: 'dm', userId: 'local' });
            const room = `This browser also keeps ${keptHeld.length} pack${keptHeld.length === 1 ? '' : 's'} it could not load (${keptHeld.map((h) => `“${h.id}”`).join(', ')}), and with them this change would take more room than the packs may. Nothing was ${done}. Remove those packs from the list of packs that could not be loaded first.`;
            return reject({ error: bad === 'room' ? room : `This browser could not keep the packs (its storage is full or turned off), so nothing was ${done}.` });
          }
          records = next; held = keptHeld; dropped = dropped.filter((d) => d.held && held.some((h) => h.id === d.id));
          const v2 = vet(records); loaded = v2.ok ? v2.loaded : undefined;
          // A removed pack's creatures are gone, but an undo step (or a copy kept to go back to) could bring one back: the history is cleared.
          if (op === 'remove') { history.clear(); store.del(PINS); pinsError = null; told(); }
          keep();
          const answer = packsMsg({ op, id, ...(record && { version: record.version }) });
          announce(answer, record);
          t.on.update?.(state, []);
          resolve(answer);
        } catch { reject({ error: "The game couldn't make sense of that pack message." }); }
      });
    },
    send(sent) {
      const reply = answers.take(), no = (words) => (reply ? reply({ ok: false, code: 'refused', error: words }) : t.on.error(words));      // #2278: an asked action is answered to its asker alone
      if (sent?.type === 'setPacks') return no("A game's packs are changed with the pack message.");     // which packs there are is the browser's to say, not an action's
      if (sent?.type === 'worldIndex') return no("A game's world is loaded with the world message.");
      if (sent?.type === 'campaign') return no('Modules are added with Add a module.');         // the table's own action: only the transport sends it (ctx.server)
      if (tableFills(sent) && !modulesRead && Object.keys(state.campaign?.modules ?? {}).length) return void modulesReady.then(() => { answers.give(reply); t.send(sent); });      // the modules are still being read from this browser: the action goes when they are
      // The fill (as the table server does it): a map put in an action that may enter a place of the world is dropped, and the pack's put in.
      if (!worldRead && state.world && (needsMap(state, sent, null).touch || (state.effects ?? []).some((x) => x?.portal))) return no('The world is still being read from this browser. Try again in a moment.');
      let action;
      try { action = fillMap(state, sent, world?.data ?? null); } catch { return no("The game couldn't make sense of that action."); }
      if (tableFills(action)) { try { action = fillStage(state, aliasData(), action); } catch (err) { return no(String(err?.message ?? err)); } }      // the module's maps, encounters and scene are the table's to put in, never the client's
      const before = undoable(action) ? mark(state) : null;
      const res = apply(state, action, { role: 'dm', userId: 'local', nodeMap: (id) => nodeMapOf(state, id, world?.data ?? null) });   // a crossing into a place nobody has visited reads the pack's map (spec C4, decision 7)
      if (!res.ok) return no(res.error);
      if (before) {
        history.record(before, state, describeStep(action, res.events, before, state), capTimeline(state.timeline, timelineCap));
        if (history.track(action, res.events, before, state)) keepPins();
        told();
      }
      keep();
      t.on.update(state, res.events);
      reply?.({ ok: true });
    },
    // Adds a module (the result of `readModuleZip`) to the game in play, without touching the party (Decision 7, 11): checked and kept, then the table's `campaign { add }`,
    // or `campaign { update }` for a higher edition of a module the game has (the delta rebased as the table server does it). `alias` is the DM's choice when the id is
    // already in the game; `accept` drops the changes an update cannot keep. Adding cannot be undone (it is outside the undo set); the DM can retire the module.
    // Resolves { ok: true, title, alias, op, dropped, gone, missing } or { ok: false, problems, alias? (a free one), conflicts?, gone? }.
    async addModule(read, { alias: asked, accept = false, progress } = {}) {
      await modulesReady;
      const game = state, others = Object.keys(state.campaign?.modules ?? {});
      const unpacked = { manifest: read?.manifest, data: read?.data, found: read?.found };
      const lint = lintAdventure(unpacked, { found: read?.found });
      if (!lint.ok) return { ok: false, problems: refusal(lint) };
      const { hashOf, passFive } = await import('./adventureimport.js');
      const mod = read.manifest.module, five = passFive(state.campaign, mod, await hashOf(unpacked), asked);
      if (five.refuse) return { ok: false, problems: [five.refuse], ...(five.alias && { alias: five.alias }) };
      const kept = await keepModule(read, { others, alias: five.alias, progress });
      if (!kept.ok) return kept;
      const back = async (extra) => { await forgetModule(kept); return { ok: false, ...extra }; };
      if (state !== game) return back({ problems: ['A new game was started while the module was being added. Add it again.'] });
      const plan = carriedPlan(kept.unpacked.data, records);
      if (plan && !plan.ok) return back({ problems: plan.problems });
      let action = { type: 'campaign', add: moduleRecord(kept.alias, kept.unpacked, kept.hash) }, rb = null;
      if (five.op === 'updated') {
        const here = five.here, stored = { alias: kept.alias, hash: kept.hash, manifest: kept.record.manifest, data: kept.record.data }, old = modules.get(MODULE_KEY(here.hash));
        rb = old ? rebase(old, stored, here.delta, here) : rebaseOnto(stored, here.delta, here);
        if (rb.conflicts.length && !accept) return back({ problems: [`Edition ${mod.version} of ${here.title} changes what you changed here: ${rb.conflicts.length === 1 ? '1 change' : `${rb.conflicts.length} changes`} cannot be kept.`], conflicts: rb.conflicts, gone: rb.gone });
        action = { type: 'campaign', update: { ...moduleRecord(kept.alias, kept.unpacked, kept.hash), delta: rb.delta } };
      }
      // The module's own packs first (the browser, then the game), so a refusal of either, or of the module, can put both back.
      const added = plan?.added ?? [], DM = { role: 'dm', userId: 'local' };
      let k = null;
      if (added.length) {
        k = keepCarried(plan, held);
        if (k.problem) return back({ problems: [k.problem] });
      }
      const unpack = () => { if (!k) return; apply(state, { type: 'setPacks', packs: names(records) }, DM); writeSoloPacks(records, held); };
      if (k) { const set = apply(state, { type: 'setPacks', packs: names(plan.packs) }, DM); if (!set.ok) { unpack(); return back({ problems: [set.error] }); } }
      const res = apply(state, action, { ...DM, server: true });
      if (!res.ok) { unpack(); return back({ problems: [res.error] }); }
      modules.set(kept.hash, kept.record);
      if (k) {
        records = plan.packs; held = k.held; dropped = dropped.filter((d) => d.held && held.some((h) => h.id === d.id));
        const v = vet(records); loaded = v.ok ? v.loaded : undefined;
        // Told before the update, so the page has the packs in its lookups (packmanager.js) before anything names them or a hero is made of them.
        for (const p of added) announce(packsMsg({ op: 'add', id: p.id, version: p.version }), p);
      }
      keep();
      t.on.update(state, res.events);
      return { ok: true, title: mod.title, alias: kept.alias, op: five.op, dropped: rb?.conflicts ?? [], gone: rb?.gone ?? [], missing: lint.missing.filter((pid) => !Object.hasOwn(kept.ids, pid)) };
    },
    // The DM's world pack, as the table server's `world` message does it, in the same order: the rules' budget and linter; the engine's
    // refusals tried on a copy of the game; the pictures into this tab's files (one the last world had, byte for byte, is used again);
    // the record into IndexedDB; `worldIndex` through the engine. A refusal changes nothing: what was stored is taken back out. On success
    // the undo history is cleared and the last world's pictures that nothing shows any more are let go.
    worldOp(pack) { const run = worldChain.then(() => loadOne(pack)); worldChain = run.catch(() => {}); return run; },
  };
  // One world message at a time (worldOp's promises are chained), so two cannot interleave their pictures and records.
  let worldChain = worldReady;
  async function loadOne(pack) {
    {
      const refuse = (problems) => { const list = problems.slice(0, 20).map((x) => String(x).slice(0, 300)); return Promise.reject({ error: `The world pack was refused. ${list.slice(0, 3).join(' ')}${list.length > 3 ? ` (and ${problems.length - 3} more)` : ''}`, problems: list }); };
      await worldReady;
      // The game this world is for: a New game started while the pictures or the record are being kept (`reset`) refuses it, with
      // what was stored taken back out, rather than putting this world into a game it was not loaded for.
      const game = state, moved = () => state !== game;
      const MOVED = 'A new game was started while the world was loading. Load the world again.';
      const r = loadWorld(pack);
      if (!r.ok) return refuse(r.problems);
      const pictures = Object.entries(r.pack.assets ?? {});
      const ctx = { role: 'dm', userId: 'local' };
      const trial = apply(structuredClone(state), { type: 'worldIndex', index: indexOf(storedWorld(r.pack, Object.fromEntries(pictures.map(([k]) => [k, `trial-${k}`]))), r.hash) }, ctx);
      if (!trial.ok) return refuse([trial.error]);
      const had = new Map(), ids = {}, kept = {}, added = [];
      let have = [];
      try { have = (await t.assets.list()).assets.map((a) => a.id); } catch { /* no files yet */ }
      for (const a of Object.values(world?.assets ?? {})) if (have.includes(a?.id)) had.set(a.hash, a.id);
      const takeBack = async () => { for (const id of added) { try { await t.assets.remove(id); } catch { /* best effort */ } } };
      for (const [key, a] of pictures) {
        const bytes = assetBytesOf(a.data), hash = await sha256Hex(bytes);
        if (had.has(hash)) { ids[key] = had.get(hash); kept[key] = { id: ids[key], hash }; continue; }
        let rec;
        try { rec = await t.assets.upload(new File([bytes], a.name ?? key, { type: 'application/octet-stream' })); }
        catch (err) { await takeBack(); return refuse([`Picture "${key}" could not be kept: ${err.message}`]); }
        added.push(rec.id); had.set(hash, rec.id); ids[key] = rec.id; kept[key] = { id: rec.id, hash };
      }
      if (moved()) { await takeBack(); return refuse([MOVED]); }
      const data = storedWorld(r.pack, ids), index = indexOf(data, r.hash), record = { id: index.id, version: index.version, hash: r.hash, data, assets: kept };
      try { await worldStore('readwrite', (st) => st.put(record, 'current')); }
      catch (err) { await takeBack(); return refuse([err.message]); }
      const res = moved() ? { ok: false, error: MOVED } : apply(state, { type: 'worldIndex', index }, ctx);
      if (!res.ok) {
        await takeBack();
        try { await worldStore('readwrite', (st) => (world ? st.put(world, 'current') : st.delete('current'))); } catch { /* the browser keeps the new record; the game names the old world */ }
        return refuse([res.error]);
      }
      const before = world;
      world = record;
      if (before?.assets) {
        const now = new Set(Object.values(kept).map((a) => a.id)), shown = picturesShown(state);
        for (const a of Object.values(before.assets)) if (a?.id && !now.has(a.id) && !shown.has(a.id)) { try { await t.assets.remove(a.id); } catch { /* best effort */ } }
      }
      history.clear(); store.del(PINS); pinsError = null; told();
      keep();
      t.on.update(state, res.events);
      const msg = { t: 'world', world: worldSummary(data, r.hash), ...(r.warnings?.length ? { warnings: r.warnings.slice(0, 20).map((x) => String(x).slice(0, 300)) } : {}) };
      t.on.world?.(msg);
      return msg;
    }
  }
  Object.assign(t, {
    undo: () => step('undo', 'undone'),
    redo: () => step('redo', 'redone'),
    // Go back to the start of the last fight or to the last rest, with new dice; undo takes it back.
    rewind(to) {
      const s = to === 'fight' || to === 'rest' ? history.rewind(state, to) : null;
      if (!s) return t.on.error(to === 'rest' ? 'No rest to go back to.' : 'No fight to go back to.');
      resync();
      keep();
      told();
      t.on.update(state, [{ type: 'rewound', to, label: s.label }]);
    },
    // The state and the files this tab keeps, as the server's export has them. Nothing leaves this tab.
    export: async () => {
      let files = { assets: [], skipped: [], limit: EXPORT_ASSET_BYTES };
      try { files = await t.assets.pack({ first: exportFirst(state, world) }); } catch { /* this browser keeps no files: the export has the game only */ }
      let modelPack = null;           // the model pack's name, never its files (model-packs.md, Decision 2): only when this device holds one
      try { if (prefs.get('hextable.modelpack')) { const ms = await import('./modelstore.js'); modelPack = ms.recordOf(await ms.modelStore().manifest()); } } catch { /* the export goes without it */ }
      return { code: 'solo', exportedAt: new Date().toISOString(), state: structuredClone(state), ...(modelPack && { modelPack }), packs: records.map(({ id, version, hash, data }) => ({ id, version, hash, data })), world: world ? structuredClone(world) : null, assets: files.assets, assetsSkipped: files.skipped, assetLimit: files.limit };
    },
    // A new game starts without a world: the record this browser kept and its pictures are let go (in turn with any world message).
    reset({ grid: g = grid, party: p = party } = {}) {
      state = newGame((Math.random() * 1e9) | 0, valleyOptions(g, p, heroless)); resync(); history.clear(); store.del(PINS); dropModuleForm(`solo:${saveKey}`); t.you.save = newGameId(); pinsError = null; told(); keep(); t.on.update(state, [], true);
      worldChain = worldChain.then(dropWorld).catch(() => {});
      return worldChain;
    },
  });
  // The world record and its pictures, let go (a new game). The pictures something else in this tab still shows stay.
  async function dropWorld() {
    if (!world) return;
    const was = world, shown = picturesShown(state);
    world = null;
    try { await worldStore('readwrite', (st) => st.delete('current')); } catch { /* the browser keeps it; it is read again and not used by a game without a world */ }
    for (const a of Object.values(was.assets ?? {})) if (a?.id && !shown.has(a.id)) { try { await t.assets.remove(a.id); } catch { /* best effort */ } }
  }
  t.readOnly = readOnly; t.saveKey = saveKey; t.flushSaves = writeNow;
  answers = asking(t);
  // Until the timeline has joined the game, nothing that changes the game is applied: the call waits, in order, and runs once it has (a game that has no timeline to wait for is not held).
  if (!joined) for (const k of ['send', 'undo', 'redo', 'rewind', 'reset', 'packOp', 'worldOp', 'addModule']) {
    const run = t[k];
    t[k] = (...a) => {
      if (joined) return run(...a);
      const reply = k === 'send' ? answers.take() : null;
      return timelineReady.then(() => { if (reply) answers.give(reply); return run(...a); });
    };
  }
  if (!readOnly) soloNow = t;
  if (fresh) { queueMicrotask(keep); worldChain = worldChain.then(dropWorld).catch(() => {}); }       // a new game from a module is kept from the start, and has no world but its own
  if (copyOf && !readOnly && store.get(saveKey) == null) queueMicrotask(keep);      // a copy is kept from the start, so a reload goes on with it
  if (readOnly) {
    // A window that only looks: nothing it is asked to change is changed, and it follows the save as the playing window writes it.
    const say = 'This window is read-only: another window is playing this game. Make a copy to play here.';
    for (const k of ['undo', 'redo', 'rewind', 'reset']) t[k] = () => t.on.error?.(say);
    t.send = () => { const reply = answers.take(); return reply ? reply({ ok: false, code: 'refused', error: say }) : t.on.error?.(say); };
    for (const k of ['packOp', 'worldOp', 'addModule']) t[k] = () => Promise.reject({ error: say });
    globalThis.addEventListener?.('storage', (e) => {
      if (e.key !== saveKey || !e.newValue) return;
      let next = null; try { next = migrate(JSON.parse(e.newValue)); } catch { /* not readable: keep what is shown */ }
      if (next && next.version === VERSION) {
        const from = next[TL_FLAG]; delete next[TL_FLAG];
        if (!from) { state = next; t.on.update(state, [], true); return; }
        next.timeline = [];                          // the timeline is in IndexedDB: shown with the game when it has been read (the playing window keeps it first)
        timelineStore('readonly', (st) => st.get(saveKey)).then((r) => timelineOf(r) ?? [], () => []).then((tl) => { if (e.newValue === localStorage.getItem(saveKey)) { next.timeline = tl; state = next; t.on.update(state, [], true); } });
      }
    });
  }
  return t;
}

// The desk key rides only in the `host` frame (as the hello) and the frames below; it is read here and nowhere else.
const desk = deskKeeper();
export const deskKey = { has: () => desk.has(), clear: () => desk.clear() };
const withDeskKey = (h) => (h?.t === 'host' && !h.key && desk.has() ? { ...h, key: desk.get() } : h);
// The DM's tables, from the desk this browser holds: one short socket of its own, so the start screen can list them with no seat. Resolves
// { tables } or rejects { error } (the server's refusal, or a plain line if it could not be reached). Nothing is kept and nothing is logged.
export function askDesk(opts = {}) { return oneShot({ t: 'desk' }, 'desk', (msg) => ({ tables: msg.tables }), opts); }
// One short socket for one desk frame: sends `frame` (with the desk key added unless `keyless`), waits for a frame of type `want`, and resolves what `pick` makes of it.
// A refusal rejects { error, said }: `error` is plain words for the page (deskSays), `said` is the server's sentence. Nothing is kept or logged.
function oneShot(frame, want, pick, { timeout = 8000, WS = globalThis.WebSocket, where = globalThis.location, keyless = false } = {}) {
  return new Promise((resolve, reject) => {
    const key = keyless ? null : desk.get();
    if (!keyless && !key) return reject({ error: '' });
    let done = false, ws;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws?.close(); } catch { /* closing */ } fn(v); };
    const timer = setTimeout(() => end(reject, { error: deskSays('') }), timeout);
    try {
      ws = new WS(`${where.protocol === 'https:' ? 'wss' : 'ws'}://${where.host}/ws`);
      ws.onopen = () => ws.send(JSON.stringify(keyless ? frame : { ...frame, key }));
      ws.onmessage = (m) => { let msg; try { msg = JSON.parse(m.data); } catch { return; } if (msg.t === want) { let v; try { v = pick(msg); } catch { return end(reject, { error: deskSays('') }); } end(resolve, v); } else if (msg.t === 'error') end(reject, { error: deskSays(msg.error), said: String(msg.error ?? '') }); };
      ws.onerror = () => end(reject, { error: deskSays('') });
      ws.onclose = () => end(reject, { error: deskSays('') });
    } catch { end(reject, { error: deskSays('') }); }
  });
}
// Devices (dm-desks.md, step 4). Each is one short socket. The keys in `paired` and `signedOut` are stored here and go no further: the answers carry none.
// A signed-in device asks for a 6-digit code for a new one: { code, expires }.
export const askPair = (opts) => oneShot({ t: 'pair' }, 'pair', (m) => ({ code: String(m.code ?? ''), expires: Number(m.expires) || 0 }), opts);
// A new device types the code and is given a key of its own: resolves {} once it is kept.
export const usePair = (code, label, opts) => oneShot({ t: 'pairUse', code, label }, 'paired', (m) => { if (!desk.set(m.key)) throw new Error('bad key'); return {}; }, { ...opts, keyless: true });
// The desk's devices: { devices: [{ id, label, added, seen, via, current }] }.
export const askDevices = (opts) => oneShot({ t: 'devices' }, 'devices', (m) => ({ devices: Array.isArray(m.devices) ? m.devices : [] }), opts);
// Every other device is signed out; this one keeps working (a desk-key holder is given the replacement key, kept here): { removed }.
export const signOutOthers = (opts) => oneShot({ t: 'signOut' }, 'signedOut', (m) => { if (typeof m.key === 'string') desk.set(m.key); return { removed: Number(m.removed) || 0 }; }, opts);
// Remove one other device by the id the list gave (never a key): resolves {} when its key has been ended.
export const removeDevice = (device, opts) => oneShot({ t: 'removeDevice', device: String(device ?? '') }, 'deviceRemoved', () => ({}), opts);
// The localhost rescue path (dm-desks.md). `rescueOpen` asks whether the server marked THIS connection as local (false for anything else, or if it cannot be reached);
// `rescueDesks` lists the desks by their tables; `rescueSignIn` makes a pairing code for one and types it at once, so this device is given a key of its own.
export const rescueOpen = (opts) => oneShot({ t: 'rescue', ask: true }, 'rescue', (m) => m.open === true, { ...opts, keyless: true }).catch(() => false);
export const rescueDesks = (opts) => oneShot({ t: 'rescue' }, 'rescue', (m) => (Array.isArray(m.desks) ? m.desks : []), { ...opts, keyless: true });
export const rescueSignIn = (deskId, label, opts) => oneShot({ t: 'rescue', desk: String(deskId ?? '') }, 'pair', (m) => String(m.code ?? ''), { ...opts, keyless: true }).then((code) => usePair(code, label, opts));
// A DM opens one of the desk's tables in this window: the first message of a serverTransport.
export const openMessage = (code) => ({ t: 'open', code, key: desk.get() });

// Online: a table server owns the state. `first` is {t:'host'|'join'|'resume', ...}.
// What a person is told when a first connection is given up on (#2085): the lobby shows it, with its buttons live again.
export const UNREACHED = 'Could not connect to the table. Check your connection and try again.';
export const UNANSWERED = 'The table did not answer. Check your connection and try again.';
// How long after a "no longer available" answer the seat is asked for once more (#2104): a server that has just started may not have its tables yet.
export const AGAIN_MS = 4000;
// `?link=fast` in the address shortens the link thresholds (linkquality.js, LINK_FAST) for tests and smoke passes.
const linkConfig = () => { try { return new URLSearchParams(location.search).get('link') === 'fast' ? LINK_FAST : LINK; } catch { return LINK; } };
// Whether a table's error frame answers a pack message: the table's refusals of one carry the checker's `problems` or the `blockers`, or say so in words
// (the DM-only refusal, the four-pack limit, an unknown operation, the budget of pack messages). Any other error (a refused action, a packData rate limit)
// is not the pack's answer and goes on to the page as it always did.
export const answersPack = (msg) => Array.isArray(msg.problems) || Array.isArray(msg.blockers) || /pack|homebrew|Too many requests|add, update or remove|could.?n.t make sense/i.test(String(msg.error ?? ''));
// A table's model files over HTTP (docs/specs/model-packs.md, Decisions 2 and 4; packages/server/README.md "Model packs"), with the session token in a header, never in a URL.
// `session()` gives { code, token } or null. `file(sha)` is every member's: the bytes, or it throws with a sentence (the page draws the pawn, and does not say why). The rest are the
// DM's: each answers { status, body } as the server did (status 0: the table could not be reached), and never throws.
export const MODEL_FILE_MOST = 4 * 1024 * 1024;
// The body of a response, at most `most` bytes: it stops reading at the cap (a body with no Content-Length is not read whole first). An ArrayBuffer.
async function readCapped(res, most) {
  const reader = res.body?.getReader?.();
  if (!reader) { const all = await res.arrayBuffer(); if (all.byteLength > most) throw new Error('The file is larger than a model may be.'); return all; }
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > most) { try { await reader.cancel(); } catch { /* it is being dropped */ } throw new Error('The file is larger than a model may be.'); }
    parts.push(value);
  }
  const out = new Uint8Array(n); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out.buffer;
}
export function modelpackClient(session, fetcher = (...a) => fetch(...a)) {
  const path = (s, sha) => `./modelpack/${s.code}${sha ? `/${sha}` : ''}`;
  const call = async (method, sha, body, type) => {
    const s = session();
    if (!s) return { status: 0, body: { error: 'This window is not seated at a table.' } };
    let res;
    try { res = await fetcher(path(s, sha), { method, headers: { 'x-hextable-token': s.token, ...(type && { 'content-type': type }) }, ...(body !== undefined && { body }), cache: 'no-store' }); }
    catch { return { status: 0, body: { error: 'The table could not be reached.' } }; }
    let json = null; try { json = await res.json(); } catch { /* no body, or not JSON */ }
    return { status: res.status, body: json && typeof json === 'object' ? json : {} };
  };
  return {
    async file(sha) {
      const s = session();
      if (!s || !/^[0-9a-f]{64}$/.test(String(sha))) throw new Error('No table to ask.');
      const res = await fetcher(path(s, sha), { headers: { 'x-hextable-token': s.token } });
      if (!res.ok) throw new Error(`The table did not give the file (${res.status}).`);
      if (Number(res.headers.get('content-length')) > MODEL_FILE_MOST) throw new Error('The file is larger than a model may be.');
      const bytes = await readCapped(res, MODEL_FILE_MOST);
      // The file is named by its SHA-256: bytes that are not those of the name asked for are not used (where this page has crypto.subtle; a page without it relies on lintGlb).
      const subtle = globalThis.crypto?.subtle;
      if (subtle) {
        const got = Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
        if (got !== sha) throw new Error('The file is not the one that was asked for.');
      }
      return bytes;
    },
    list: () => call('GET'),
    putList: (manifest) => call('PUT', null, JSON.stringify(manifest), 'application/json'),
    putFile: (sha, bytes) => call('PUT', sha, bytes, 'model/gltf-binary'),
    remove: () => call('DELETE'),
  };
}

export function serverTransport(first, { link: cfg = linkConfig() } = {}) {
  const t = { solo: false, you: null, on: {}, lobby: { members: [], pending: [] }, undoInfo: { undo: [], redo: [] } };
  let ws, retry = 0, hello = first;
  t.kind = first?.t;                   // what this connection first asked for: 'host', 'join', 'resume' or 'open'
  let claimSent = false, claimWaiting = false, askedAgain = false;
  // Table files are fetched over HTTP with the session token in a header (never in a URL).
  const session = () => (hello?.t === 'resume' ? { code: hello.code, token: hello.token } : null);
  t.assets = serverAssets(session);
  t.modelpack = modelpackClient(session);       // a DM's model pack and every member's model files (modelpackClient)
  tableNow = t;
  // The DM adds an adventure module to this table (docs/specs/adventure-module.md, Decision 7; `POST /adventure/<code>`, the table server's A3): `body` is the zip, as a Blob or
  // bytes. Resolves { status, body } as the server answered (a network failure is status 0); the dialog (adventureimport.js) reads the answer, and nothing here decides anything.
  t.addModule = async (body, { alias, accept = false } = {}) => {
    const s = session();
    if (!s) return { status: 0, body: { error: 'This window is not seated at a table.' } };
    const q = new URLSearchParams(); if (alias) q.set('alias', alias); if (accept) q.set('accept', 'drop');
    let res;
    try { res = await fetch(`./adventure/${s.code}${q.size ? `?${q}` : ''}`, { method: 'POST', headers: { 'content-type': 'application/zip', 'x-hextable-token': s.token }, body, cache: 'no-store' }); }
    catch { return { status: 0, body: { error: 'The table could not be reached, so nothing was added. Check the connection and try again.' } }; }
    let json = null; try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, body: json && typeof json === 'object' ? json : { error: `The table answered ${res.status}.` } };
  };
  // After the first full state the server sends only what changed. The receiver keeps our copy
  // up to date and asks for everything again if an update ever goes missing.
  const receiver = createReceiver(() => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'sync' })); });
  let pendingExport = null;            // { resolve, reject, timer } while an export is awaited
  let pendingPack = null;              // { resolve, reject, timer } while the answer to a DM's `pack` message is awaited
  let pendingSeat = null;              // { resolve, reject, timer } while the answer to the DM's `reseatCode` is awaited
  let pendingWorld = null;             // { resolve, reject, timer } while the answer to a DM's `world` message is awaited
  // Updates held while a pack's data is on its way (t.holdUpdates, set by the page), and the packs message the table sends before the first
  // update after a welcome (a table with no packs sends none: the first update then says the list is empty).
  const held = []; let heldTimer = null, packsSeen = true;
  const onUpdate = (msg) => {
    if (!packsSeen) { packsSeen = true; t.on.packs?.({ t: 'packs', packs: [] }); }
    const u = receiver.receive(msg); if (u) t.on.update(u.state, u.events);
  };
  const flush = (force = false) => {
    while (held.length && (force || !t.holdUpdates?.())) onUpdate(held.shift());
    if (!held.length) { clearTimeout(heldTimer); heldTimer = null; }
  };
  t.flushUpdates = () => flush();

  // Connection quality (linkquality.js judges, this measures). Every cfg.pingMs: if the socket is open, a ping whose answer must come within
  // cfg.pongMs (the round trip is timed here, on the client); if it is not open, or the browser says it is offline, a "down" sample.
  // Reconnects of the last cfg.flapMs are counted too. The state is told to the server (at most every cfg.reportMs, and repeated every
  // cfg.heartbeatMs so a silent player can be told from a steady one), which relays it by role: the DM gets every player's.
  let judged = linkStart(), pingN = 0, waitingPong = null, reconnects = [], everOpen = false, lastReport = { at: 0, state: null };
  t.link = { known: false, state: 'good', ...linkExplain(judged, cfg), rtt: null };
  t.links = new Map(); t.dmAway = false;
  t.linkCfg = cfg;                     // the thresholds in force (the DM's view of a quiet player uses cfg.staleMs)
  const sample = (s) => {
    const now = Date.now();
    reconnects = reconnects.filter((x) => now - x < cfg.flapMs);
    judged = linkStep(judged, { t: now, flaps: reconnects.length, ...s }, cfg);
    t.link = { known: true, state: judged.state, ...linkExplain(judged, cfg), rtt: linkAverage(judged) };
    t.on.link?.(t.link);
  };
  const report = () => {
    const now = Date.now();
    if (ws?.readyState !== 1 || !t.you?.approved) return;
    if (now - lastReport.at < cfg.reportMs || (judged.state === lastReport.state && now - lastReport.at < cfg.heartbeatMs)) return;
    lastReport = { at: now, state: judged.state };
    ws.send(JSON.stringify({ t: 'link', state: judged.state, ...(t.link.rtt !== null && { rtt: Math.round(t.link.rtt) }) }));
  };
  const down = () => sample({ kind: 'down', offline: navigator.onLine === false, attempt: Math.max(1, retry) });
  const tick = () => {
    if (ws?.readyState !== 1 || navigator.onLine === false) { waitingPong = null; down(); return; }
    if (waitingPong) return;                                   // the last ping is still out; its timer decides
    const n = ++pingN, sent = performance.now();
    const timer = setTimeout(() => { if (waitingPong?.n === n) { waitingPong = null; sample({ kind: 'miss' }); report(); } }, cfg.pongMs);
    waitingPong = { n, sent, timer };
    ws.send(JSON.stringify({ t: 'ping', n }));
  };
  const gotPong = (msg) => {
    if (waitingPong?.n !== msg.n) return;                      // late (already counted as missed) or not ours
    clearTimeout(waitingPong.timer);
    const rtt = performance.now() - waitingPong.sent;
    waitingPong = null;
    sample({ kind: 'ok', rtt }); report();
  };
  let pinger = null;
  const goOffline = () => down(), goOnline = () => tick();
  const startLink = () => {
    if (pinger) return;
    pinger = setInterval(() => { tick(); report(); }, cfg.pingMs);
    window.addEventListener('offline', goOffline); window.addEventListener('online', goOnline);
  };
  const stopLink = () => { clearInterval(pinger); pinger = null; clearTimeout(waitingPong?.timer); waitingPong = null; window.removeEventListener('offline', goOffline); window.removeEventListener('online', goOnline); };
  // For tests: shut the socket as a dropped network would (the usual reconnect follows).
  t.dropSocket = () => ws?.close();

  // A first connection (no welcome yet) does not wait for ever (#2085). One that never opened asked nothing of the table and is tried again, as is a rejoin
  // or a desk's table (the same answer twice over); a join, a host or a seat code that was sent and not answered is not sent twice. When the time is
  // up, or it may not be sent again, the page is told in words and nothing more is tried.
  let welcomed = false, refused = false, closed = false, returned = false, since = 0, retryTimer = null, answerTimer = null;
  const firstClosed = (opened) => {
    if (refused) return;                                        // the table's own refusal was shown already
    const again = hello?.t === 'resume' || hello?.t === 'open';
    const wait = reconnectDelay(retry++), most = again ? cfg.resumeMs ?? LINK.resumeMs : cfg.joinMs ?? LINK.joinMs;
    if ((!opened || again) && Date.now() - since + wait < most) { retryTimer = setTimeout(open, wait); return; }
    closed = true; stopLink();
    t.on.error?.(opened ? UNANSWERED : UNREACHED);
  };
  // Ask for the seat once more, on a new socket, a few seconds after the server said it has none. Nothing is told to the page: a game in play shows the link as lost meanwhile.
  const askAgainLater = () => {
    const sock = ws; sock.onopen = sock.onmessage = sock.onclose = null; sock.close();
    clearTimeout(answerTimer); clearTimeout(waitingPong?.timer); waitingPong = null;
    if (pinger) down();
    refused = false; since = 0; if (!welcomed) everOpen = false;
    retryTimer = setTimeout(open, cfg.againMs ?? AGAIN_MS);
  };
  // A refusal that ends this connection's seat or request (#2104). "No longer available" to a resume is also what a server answers that has not loaded its tables, so the
  // seat stays on the device and is asked for once more. Forgotten: a request still waiting to be let in (#1889: the server withdraws it), and a seat the server moved,
  // declined or signed out. A refused join or host had no seat yet, so the one the device holds is not touched.
  const seatRefused = (msg) => {
    const seat = session();
    const kept = !!seat && seatGone(msg.error) && !(t.you ? !t.you.approved : loadAsk(seat));
    if (kept && !askedAgain) { askedAgain = true; askAgainLater(); return; }
    hello = null;
    if (!kept) { if (seat) keeper.forget(); t.on.error(msg.error, true); return; }
    keeper.keepRefused(seat);
    t.on.error(msg.error, true);
    keeper.keepRefused(seat);        // the page drops the device's suggestion after a refused Rejoin (app.js): it is put back
  };
  const open = () => {
    since ||= Date.now();
    let opened = false;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    const sock = ws;
    ws.onopen = () => { opened = true; if (welcomed) retry = 0; if (everOpen) { reconnects.push(Date.now()); returned = true; t.on.reconnected?.(); } everOpen = true; waitingPong = null; startLink(); ws.send(JSON.stringify(withDeskKey(hello))); };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.t === 'welcome' || msg.t === 'error') clearTimeout(answerTimer);
      if (msg.t === 'error' && !welcomed) refused = true;
      if (msg.t === 'welcome') {
        welcomed = true; retry = 0; askedAgain = false;
        t.you = { role: msg.role, userId: msg.userId, name: msg.name, code: msg.code, approved: msg.approved, ...(msg.packCount && { packCount: msg.packCount }) };
        if (msg.role !== 'dm') { t.links.clear(); t.dmAway = false; t.on.links?.(t.links); }       // #2418: what was heard of the DM on the old connection is let go; the table says it again
        const resumed = hello?.t === 'resume';
        hello = { t: 'resume', code: msg.code, token: msg.token };
        keeper.remember({ code: msg.code, token: msg.token, name: msg.name, dm: msg.role === 'dm' });
        if (typeof msg.deskKey === 'string') desk.set(msg.deskKey);        // the host's own welcome, once: kept, never shown or passed on
        // A DM who resumes an old table by token and holds a desk key gives the table to the desk, once. Silent on success (`claimed`).
        const key = desk.get();
        if (resumed && msg.role === 'dm' && !msg.desk && key && !claimSent && ws?.readyState === 1) { claimSent = claimWaiting = true; ws.send(JSON.stringify({ t: 'claim', code: msg.code, token: msg.token, key })); }
        packsSeen = false;
        t.on.welcome?.(t.you);
        // Back after a drop (#2085): the link is good now, not three pings from now (the screen stayed "offline", nothing sent, for 12 s), and the DM
        // hears it at once (a background tab's timers may run once a minute).
        if (returned) {
          returned = false;
          const now = Date.now();
          judged = linkBack(now, reconnects.filter((x) => now - x < cfg.flapMs).length, cfg);
          t.link = { known: true, state: judged.state, ...linkExplain(judged, cfg), rtt: null };
          lastReport = { at: 0, state: null };
          t.on.link?.(t.link); report();
        }
      } else if (msg.t === 'update') {
        if (held.length || t.holdUpdates?.()) { held.push(msg); heldTimer ??= setTimeout(() => { heldTimer = null; flush(true); }, 4000); } else onUpdate(msg);
      }
      else if (msg.t === 'packs') {
        packsSeen = true; t.on.packs?.(msg);
        if (pendingPack && msg.changed) { clearTimeout(pendingPack.timer); const p = pendingPack; pendingPack = null; p.resolve(msg); }
      }
      else if (msg.t === 'packData') t.on.packData?.(msg);
      else if (msg.t === 'ack') answered(msg.re, { ok: true });
      else if (msg.t === 'error' && msg.re !== undefined) answered(msg.re, { ok: false, code: String(msg.code ?? 'refused'), error: String(msg.error ?? '') });       // before the others: it answers one action and nothing else
      else if (msg.t === 'diceClock') t.on.diceClock?.(msg);       // the time left for a question about dice (outside dice, stage O2); outside the numbering of updates
      else if (msg.t === 'packCount') t.on.packCount?.(msg.packs);       // sent only to someone waiting to be let in (B15)
      else if (msg.t === 'models') t.on.models?.(msg);       // this member's own sheet of models (modelpack, Decision 4); outside the numbering of updates
      else if (msg.t === 'modules' || msg.t === 'module') t.on[msg.t]?.(msg);       // the DM's copies of the campaign's modules (adventurepanel.js); only a DM is sent them
      else if (msg.t === 'world') { t.on.world?.(msg); if (pendingWorld) { clearTimeout(pendingWorld.timer); const p = pendingWorld; pendingWorld = null; p.resolve(msg); } }
      else if (msg.t === 'error' && pendingWorld && !msg.expired && (msg.world === true || /world|Too many requests/i.test(String(msg.error ?? '')))) { clearTimeout(pendingWorld.timer); const p = pendingWorld; pendingWorld = null; p.reject(msg); }
      else if (msg.t === 'export') { pendingExport?.resolve(msg.table); }
      else if (msg.t === 'error' && pendingExport && !msg.expired) pendingExport.reject(new Error(msg.error));
      else if (msg.t === 'reseatCode') { if (pendingSeat) { clearTimeout(pendingSeat.timer); const p = pendingSeat; pendingSeat = null; p.resolve({ userId: msg.userId, code: String(msg.code ?? ''), expires: Number(msg.expires) || 0 }); } }
      else if (msg.t === 'error' && pendingSeat && !msg.expired) { clearTimeout(pendingSeat.timer); const p = pendingSeat; pendingSeat = null; p.reject({ error: String(msg.error ?? '') }); }
      else if (msg.t === 'claimed') claimWaiting = false;
      else if (msg.t === 'error' && claimWaiting && /could not be claimed|Too many requests|DM desks/i.test(String(msg.error ?? ''))) { claimWaiting = false; t.on.note?.(deskSays(msg.error)); }
      else if (msg.t === 'pong') gotPong(msg);
      else if (msg.t === 'link') { if (msg.from !== t.you?.userId) { if (t.you?.role !== 'dm') { t.links.clear(); t.dmAway = msg.state === 'away'; } t.links.set(msg.from, { state: msg.state, rtt: msg.rtt ?? null, at: Date.now() }); t.on.links?.(t.links); report(); } }       // the other side's heartbeat is a clock a hidden tab does not slow: it keeps this side's own report fresh (#2085)
      else if (msg.t === 'history') t.on.history?.(msg);
      else if (msg.t === 'undoable') { t.undoInfo = { undo: msg.undo, redo: msg.redo, ...(msg.pins && { pins: msg.pins }) }; t.on.undoable?.(t.undoInfo); }
      else if (msg.t === 'lobby') { t.lobby = msg; t.on.lobby?.(msg); }
      else if (msg.t === 'offerResult') t.on.offerResult?.(msg);       // a character offered to the table: what became of this member's own
      else if (msg.t === 'takeResult') t.on.takeResult?.(msg);       // the send-off: this member's own character, going home
      else if (msg.t === 'error' && pendingPack && !msg.expired && answersPack(msg)) { clearTimeout(pendingPack.timer); const p = pendingPack; pendingPack = null; p.reject(msg); }
      else if (msg.t === 'error') { if (msg.expired) seatRefused(msg); else t.on.error(msg.error, msg.expired); }
    };
    const over = () => {
      clearTimeout(answerTimer); waitingPong = null;
      for (const id of [...asked.keys()]) answered(id, { ok: false, code: 'no-answer', error: 'The connection dropped before the table answered.' });
      if (closed) return;
      if (pinger) down();
      if (!welcomed) firstClosed(opened);
      else if (hello?.t === 'resume') retryTimer = setTimeout(open, reconnectDelay(retry++));
    };
    ws.onclose = over;
    // On a dead network a browser may report the close long after it is asked for, so the socket is let go of here and not waited for.
    if (!welcomed) { answerTimer = setTimeout(() => { sock.onopen = sock.onmessage = sock.onclose = null; sock.close(); over(); }, cfg.answerMs ?? LINK.answerMs); answerTimer.unref?.(); }
  };
  t.start = open;
  // Drop this connection for good (used when the player starts over with a different table).
  t.close = () => { if (tableNow === t) tableNow = null; hello = null; closed = true; clearTimeout(retryTimer); clearTimeout(answerTimer); stopLink(); clearTimeout(pendingSeat?.timer); pendingSeat = null; clearTimeout(heldTimer); held.length = 0; clearTimeout(pendingPack?.timer); pendingPack = null; clearTimeout(pendingWorld?.timer); pendingWorld = null; if (ws) { ws.onmessage = null; ws.close(); } };
  // #2278: an asked action carries a message id on its frame; the table's `ack`, or its error with `re`, answers it (onmessage).
  const answers = asking(t), asked = new Map();
  let messageNo = 0;
  t.send = (action) => {
    const reply = answers.take();
    if (ws?.readyState !== 1) return reply ? reply({ ok: false, code: 'offline', error: 'Reconnecting to the table…' }) : t.on.error('Reconnecting to the table…');
    if (!reply) return ws.send(JSON.stringify({ t: 'act', action }));
    const id = ++messageNo;
    asked.set(id, reply);
    ws.send(JSON.stringify({ t: 'act', id, action }));
  };
  const answered = (id, answer) => { const r = asked.get(id); asked.delete(id); r?.(answer); };
  // A report of an error the page raised (errorreport.js, #689). Nothing comes back and nothing waits; false when there is no open socket.
  t.reportError = (report) => { if (ws?.readyState !== 1) return false; ws.send(JSON.stringify({ t: 'clientError', report })); return true; };
  // Leave the table for good and forget it on this device.
  t.leave = (kept) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'leave', ...(kept === true && { kept: true }) })); forgetTableForm(keeper.mine()?.code ?? t.you?.code); keeper.forget(); t.close(); };
  // Ask for past entries from the table's record: { types, since, limit }. The answer arrives on on.history.
  t.history = (query) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'history', ...query })); };
  // A pack's data, once, by its id (the table sends it unasked when a pack is added or updated). The answer arrives on on.packData.
  t.packData = (id, guest) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'packData', id, ...(guest && { guest: true }) })); };
  // The DM's pack message: { t:'pack', op:'add'|'update', pack } or { t:'pack', op:'remove', id }. One at a time.
  t.packOp = (msg) => new Promise((resolve, reject) => {
    if (ws?.readyState !== 1) return reject({ error: 'Reconnecting to the table…' });
    if (pendingPack) return reject({ error: 'Wait for the table to answer the last pack change.' });
    pendingPack = { resolve, reject, timer: setTimeout(() => { pendingPack = null; reject({ error: 'The table did not answer.' }); }, 20000) };
    ws.send(JSON.stringify({ ...msg, t: 'pack' }));
  });
  // The DM gives a player a new seat (dm-desks.md, step 5): resolves { userId, code, expires }. The code is the DM's alone; it is shown on one screen and kept nowhere.
  t.reseatCode = (userId) => new Promise((resolve, reject) => {
    if (ws?.readyState !== 1) return reject({ error: 'Reconnecting to the table…' });
    if (pendingSeat) return reject({ error: 'Wait for the table to answer.' });
    pendingSeat = { resolve, reject, timer: setTimeout(() => { pendingSeat = null; reject({ error: 'The table did not answer.' }); }, 10000) };
    ws.send(JSON.stringify({ t: 'reseatCode', userId }));
  });
  // The DM's world pack (docs/specs/travel.md, Decision 2): { t:'world', pack }. One at a time; the table answers with `world` or a refusal.
  t.worldOp = (pack) => new Promise((resolve, reject) => {
    if (ws?.readyState !== 1) return reject({ error: 'Reconnecting to the table…' });
    if (pendingWorld) return reject({ error: 'Wait for the table to answer the last world.' });
    pendingWorld = { resolve, reject, timer: setTimeout(() => { pendingWorld = null; reject({ error: 'The table did not answer.' }); }, 60000) };
    ws.send(JSON.stringify({ t: 'world', pack }));
  });
  // The DM asks for the whole table to keep as a file. Resolves to { code, exportedAt, state }.
  t.export = () => new Promise((resolve, reject) => {
    if (ws?.readyState !== 1) return reject(new Error('Reconnecting to the table…'));
    const done = (fn) => (v) => { clearTimeout(pendingExport.timer); pendingExport = null; fn(v); };
    pendingExport = { resolve, reject, timer: setTimeout(() => pendingExport?.reject(new Error('The table did not answer.')), 30000) };
    pendingExport.resolve = done(resolve); pendingExport.reject = done(reject);
    ws.send(JSON.stringify({ t: 'export' }));
  });
  // The DM takes back the last action, or does it again. The server answers with a fresh update.
  t.undo = () => (ws?.readyState === 1 ? ws.send(JSON.stringify({ t: 'undo' })) : t.on.error('Reconnecting to the table…'));
  t.redo = () => (ws?.readyState === 1 ? ws.send(JSON.stringify({ t: 'redo' })) : t.on.error('Reconnecting to the table…'));
  // The DM takes the table back to the start of the last fight (to: 'fight') or to the last rest (to: 'rest'). The server answers
  // with a whole update, or with its own refusal ("No fight to go back to.") on on.error.
  t.rewind = (to) => (ws?.readyState === 1 ? ws.send(JSON.stringify({ t: 'rewind', to })) : t.on.error('Reconnecting to the table…'));
  t.approve = (userId, ok) => ws.send(JSON.stringify({ t: 'approve', userId, ok }));
  // A character offered to the table (docs/specs/portable-characters.md, P8): the player's file (its text), and the DM's answer to one.
  t.offer = (character) => (ws?.readyState === 1 ? ws.send(JSON.stringify({ t: 'offer', character })) : t.on.error('Reconnecting to the table…'));
  t.offerResult = (msg) => (ws?.readyState === 1 ? ws.send(JSON.stringify({ ...msg, t: 'offerResult' })) : t.on.error('Reconnecting to the table…'));
  // The send-off (stage P9): the player's `take`, and the DM's ticks.
  t.take = (msg) => (ws?.readyState === 1 ? ws.send(JSON.stringify({ ...msg, t: 'take' })) : t.on.error('Reconnecting to the table…'));
  t.takeResult = (msg) => (ws?.readyState === 1 ? ws.send(JSON.stringify({ ...msg, t: 'takeResult' })) : t.on.error('Reconnecting to the table…'));
  return t;
}
// The table this WINDOW sits at (sessionStorage: a reload keeps it, another window has its own, #625) and, for a window with none, the one the device used last.
const keeper = sessionKeeper();
export const savedSession = () => keeper.mine();
export const lastSession = () => keeper.suggestion();
export const forgetSession = () => keeper.forget();
export const forgetLastSession = () => keeper.forgetSuggestion();
// Does this device hold a solo game, or a table it remembers? (The lobby offers Continue / Rejoin from these.)
export const hasSoloGame = (key = SOLO_KEY) => !!store.get(key);
export const forgetSolo = (key = SOLO_KEY) => { for (const w of [...pendingWrites.values()]) if (w.key === key) w.drop(); store.del(key); store.del(`${key}.pins`); store.del(`${key}.game`); dropModuleForm(`solo:${key}`); forgotten.set(key, forgottenCount(key) + 1); timelineStore('readwrite', (st) => st.delete(key)).catch(() => {}); };
// Which solo save this window plays: its own copy if it made one (kept for the window in sessionStorage, so a reload goes on with it), else the browser's.
const WINDOW_SOLO = 'hextable.solo.window';
export const windowSoloKey = () => { try { const k = sessionStorage.getItem(WINDOW_SOLO); return typeof k === 'string' && k.startsWith(`${SOLO_KEY}.copy.`) ? k : SOLO_KEY; } catch { return SOLO_KEY; } };
export const setWindowSoloKey = (key) => { try { if (key === SOLO_KEY) sessionStorage.removeItem(WINDOW_SOLO); else sessionStorage.setItem(WINDOW_SOLO, key); } catch { /* storage unavailable */ } };
export const newCopyKey = () => `${SOLO_KEY}.copy.${Math.random().toString(36).slice(2, 10)}`;
export const prefs = store;
