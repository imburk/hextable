// Opening a saved table as a new one (docs/specs/dm-desks.md, "Opening a saved table"; #1818).
//
//   POST /table-import          the file the DM's "Export table" saved, as it is (application/json). The sender needs no seat: they become the DM of a NEW table.
//     headers   X-Hextable-Desk   the sender's desk key, if the browser holds one (never in the URL); the new table joins that desk, or a desk is made for it, as `host` does
//               X-Hextable-Name   the DM's name at the new table (URL-encoded, as `host`'s `name`)
//               X-Hextable-File   the file's name, URL-encoded, for the sentence "Opened from <name>"
//     -> 201 { code, token, userId, name, deskKey?, from, savedOn, notice, notes: [sentence], left: [{ name, why }] }   the page then sits down with `{t:"resume", code, token}`
//     -> 400 not a saved table (empty, not JSON, not the right shape)    -> 403 origin, or a desk key that is not recognised
//     -> 404 a path with more after it, 405, 408 too slow, 413 too large, 415 not JSON, 429 too many, 503 full: as the other upload routes answer them
//     -> 422 { error, reason? } the file is refused (reason "newer": a state version or a part this server does not know), with the sentence to show; nothing was made
//     -> 507 the server has no room for the pictures
//
// Why HTTP and not a frame: an export is up to about 56 MB (24 MiB of pictures as 32 MiB of base64, a 4 MiB world pack, the packs and the game), and a
// connection's frame is at most 4 MiB for a DM and 8 KiB before one is seated. The route is the way the adventure modules arrive (adventure-http.js): the
// body is counted as it comes, held to a deadline and a minimum rate, and parsed once, when all of it is here.
//
// THE FILE IS UNTRUSTED. In order, and a refusal at any step makes nothing:
//   1  who and how often: a page of this site (Origin), a desk key that is known (the failure budget of the desk messages), room on the server, the hosting
//      budget (`limits.allowHost`: the same five an hour as `host`), and a few bodies being read at once, one per address;
//   2  the size, from Content-Length before a byte is read and again as the bytes come (`importBytes`); the pace of the body;
//   3  parsed ONCE; closed top-level keys; no key anywhere that is `__proto__`, `constructor` or `prototype`; nesting and the number of values bounded;
//      the game's own size (`importStateBytes`) taken from its JSON (`readSaved`, here);
//   4  the pictures (`readPictures`, here): each is decoded from base64 strictly, its type read from its bytes (`sniff`), its size and SHA-256 checked; one that is
//      too large, over the table's count or room, damaged or not a picture is LEFT OUT and named, never stored;
//   5  the rest (tables.js `openSaved`, where the rules are read): the state version, the packs through the loader a DM's upload goes through, the world
//      through `loadWorld`, the state through `migrate`, and a try on a copy (views, a few actions through apply()) within a time budget, all before the
//      pictures are stored, a desk joined or the table exists. Any throw, a version this server does not know or a wrong shape is a plain refusal.
// Nothing of the file's members, tokens, owner, desk, reseat codes, invitations or undo history is read: an export has none, and a part this code does not
// name is a refusal. The dice get a new key.
//
// This file reads no rules (packs.test.js: only tables.js may), so what needs the rules is done in tables.js.
import { createHash } from "node:crypto";
import { ID, sniff } from "./assets.js";
import { LIMIT_MESSAGE } from "./limits.js";

export const IMPORT_PATH = "/table-import";
export const DESK_HEADER = "x-hextable-desk";
export const NAME_HEADER = "x-hextable-name";
export const FILE_HEADER = "x-hextable-file";
// What the file may have at its top: the export's own parts (tables.js `export`).
export const TOP_KEYS = Object.freeze(["code", "exportedAt", "state", "integrity", "packs", "world", "assets", "assetsSkipped", "assetLimit"]);
// 24 MiB of pictures as base64 (32 MiB), a 4 MiB world pack, four packs of 256 KB, the game (IMPORT_STATE_BYTES) and the notes: under 64 MiB.
export const IMPORT_BYTES = 64 * 1024 * 1024;
export const IMPORT_STATE_BYTES = 16 * 1024 * 1024;
export const IMPORT_VALUES = 4_000_000;            // JSON values in the file (each element of a list and each field of a record counts as one; a picture's text is one)
export const IMPORT_DEPTH = 48;
export const MAX_FILE_PICTURES = 1000;             // records read from the file at all; the table keeps at most `tableAssets` of them
// A name every object has (`toString`, `hasOwnProperty`, `__proto__`, `constructor`, ...) is no key of a saved table: the engine looks creatures and the like up by key (#1401, DEBT T176).
const BAD_KEYS = { has: (k) => k === "prototype" || Reflect.has(Object.prototype, k) };
const isRec = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const mb = (n) => `${Math.floor(n / 1048576 * 10) / 10} MB`;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
// A one-pixel picture a world's picture stands for while the world is checked, when the file does not hold the picture itself.
export const PLACEHOLDER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

// A name the page may show: no control characters, nothing that is markup, at most `most` letters.
export const cleanLabel = (v, most = 80, fallback = "") => String(v ?? "").replace(/[\u0000-\u001f\u007f<>"'`\\/]/g, "").trim().slice(0, most) || fallback;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// "15 December 2026" from the date the file says; null when it is not one. The text of the file is never shown, only this.
export function savedOn(exportedAt) {
  if (typeof exportedAt !== "string" || exportedAt.length > 40) return null;
  const d = new Date(exportedAt);
  if (!Number.isFinite(d.getTime())) return null;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// The raw path, never decoded. Null for anything not under /table-import, else { bad } (a path with more after it, or a query, is bad).
export function importRoute(rawUrl) {
  const [path, query = ""] = String(rawUrl ?? "").split("?");
  if (path !== IMPORT_PATH && !path.startsWith(`${IMPORT_PATH}/`)) return null;
  return { bad: path !== IMPORT_PATH || query !== "" };
}

// ---------- step 3: the file as parsed ----------
// One iterative walk over the parsed file (a recursion would run out of stack on a nesting bomb JSON.parse itself accepts): no key that names what every object
// has, nesting and the count of values within the bounds. Returns a sentence, or null.
function walk(root) {
  let values = 0;
  const stack = [[root, 1]];
  while (stack.length) {
    const [v, depth] = stack.pop();
    if (depth > IMPORT_DEPTH) return "It nests deeper than a saved table does.";
    if (Array.isArray(v)) {
      values += v.length + 1;
      if (values > IMPORT_VALUES) return "It holds more than a saved table can.";
      for (let i = 0; i < v.length; i++) { const x = v[i]; if (x !== null && typeof x === "object") stack.push([x, depth + 1]); }
    } else {
      const keys = Object.keys(v);
      values += keys.length + 1;
      if (values > IMPORT_VALUES) return "It holds more than a saved table can.";
      for (const k of keys) {
        if (BAD_KEYS.has(k)) return `It has a name, "${k}", that a saved table never has.`;
        if (k.length > 1000) return "It has a name that is far longer than a saved table has.";
        const x = v[k];
        if (x !== null && typeof x === "object") stack.push([x, depth + 1]);
      }
    }
  }
  return null;
}

const NOT_A_TABLE = "This is not a saved table. Choose a file the game saved with Export table (it is called hextable-….json).";
const refusal = (status, error, extra = {}) => ({ ok: false, status, error, ...extra });

// The bytes of the body as the file's parts. Never throws. -> { ok: true, file } | { ok: false, status, error, reason? }
// file: { state, packs, world, assets: [{ record, data }], skipped, exportedAt, savedOn, edited, stateBytes }
export function readSaved(bytes, { stateBytes = IMPORT_STATE_BYTES } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return refusal(400, "The file is empty.");
  let text = bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!/^\s*\{/.test(text.slice(0, 64))) return refusal(400, NOT_A_TABLE);
  let top;
  try { top = JSON.parse(text); } catch { return refusal(400, "This is not a saved table: the file could not be read (it is damaged, or it is not JSON). Choose a file the game saved with Export table."); }
  text = null;
  if (!isRec(top)) return refusal(400, NOT_A_TABLE);
  const stray = Object.keys(top).filter((k) => !TOP_KEYS.includes(k));
  if (stray.length) return refusal(422, `This is not a saved table this game can open: it has a part, "${cleanLabel(stray[0], 40)}", that this game does not know. It may be from a newer version of the game.`, { reason: "newer" });
  const problem = walk(top);
  if (problem) return refusal(422, `This is not a saved table. ${problem}`);
  const { state, packs = [], world = null, assets = [], assetsSkipped = [] } = top;
  if (!isRec(state)) return refusal(400, NOT_A_TABLE);
  if (!Number.isInteger(state.version) || state.version < 1 || !isRec(state.entities) || !isRec(state.map)) return refusal(400, NOT_A_TABLE);
  if (!Array.isArray(packs) || !Array.isArray(assets) || !Array.isArray(assetsSkipped) || !(world === null || isRec(world))) return refusal(400, NOT_A_TABLE);
  if (assets.length > MAX_FILE_PICTURES) return refusal(422, `This file holds ${assets.length} pictures; a saved table holds at most ${MAX_FILE_PICTURES}.`);
  // The game's own size: measured from what it writes as JSON, once. Skipped when the rest of the file cannot be small enough to leave it room.
  const pictureChars = assets.reduce((n, a) => n + (typeof a?.data === "string" ? a.data.length : 0), 0);
  if (bytes.length - pictureChars > stateBytes + 8 * 1024 * 1024) return refusal(413, `The game in this file is larger than a saved table can be (${mb(stateBytes)}).`);
  let stateText;
  try { stateText = JSON.stringify(state); } catch { return refusal(400, NOT_A_TABLE); }
  const size = Buffer.byteLength(stateText);
  if (size > stateBytes) return refusal(413, `The game in this file is larger than a saved table can be (${mb(stateBytes)}).`);
  // The export's own note of the game, when it has one: told to the DM if it does not match, never a reason to refuse (a file may be edited on purpose).
  const note = top.integrity;
  const edited = isRec(note) && typeof note.state === "string" && /^[0-9a-f]{64}$/.test(note.state) && note.state !== sha256(stateText);
  return { ok: true, file: { state, packs, world, assets, skipped: assetsSkipped.length, exportedAt: typeof top.exportedAt === "string" ? top.exportedAt : null, savedOn: savedOn(top.exportedAt), edited, stateBytes: size } };
}

// ---------- step 4: the pictures ----------
// The pictures of the file that this table may keep: { ok: true, keep: [{ id, data, name, bytes, sha256 }], left: [{ id, name, why }] }. `lim` is the table's limits
// (limits.config: assetBytes, tableAssetBytes, tableAssets). A record that is not shaped like the export's (an id of 22 letters, a data text), or a repeated id,
// refuses the file; a picture that is too large, beyond the count or the room, damaged or not a picture is left out and named. Never stores, never throws.
export function readPictures(list, lim) {
  const keep = [], left = [], seen = new Set(), shas = new Set();
  let total = 0;
  for (const a of list) {
    if (!isRec(a) || !isRec(a.record) || typeof a.record.id !== "string" || !ID.test(a.record.id) || typeof a.data !== "string") return { ok: false, error: "A picture in this file is not as the game saves them, so the file cannot be trusted." };
    const id = a.record.id, name = cleanLabel(a.record.name, 80, "a picture");
    if (seen.has(id)) return { ok: false, error: "Two pictures in this file have the same number, so the file cannot be trusted." };
    seen.add(id);
    const out = (why) => { left.push({ id, name, why }); };
    const tooBig = `it is larger than the ${mb(lim.assetBytes)} one picture may be`;
    if (a.data.length > Math.ceil(lim.assetBytes / 3) * 4 + 4) { out(tooBig); continue; }
    if (a.data.length % 4 !== 0 || !B64.test(a.data)) { out("it is damaged"); continue; }
    const bytes = Buffer.from(a.data, "base64");
    if (bytes.length === 0) { out("it is empty"); continue; }
    if (bytes.length > lim.assetBytes) { out(tooBig); continue; }
    if (sniff(bytes) === null) { out("it is not a PNG, JPEG or WebP picture"); continue; }
    const sha = sha256(bytes);
    if ((typeof a.record.sha256 === "string" && a.record.sha256 !== sha) || (typeof a.record.bytes === "number" && a.record.bytes !== bytes.length)) { out("it is damaged"); continue; }
    // Count and room are of the table's own files; a picture the table already holds by its bytes is kept once (the store does that), so it costs nothing more.
    if (!shas.has(sha)) {
      if (shas.size >= lim.tableAssets) { out(`a table keeps at most ${lim.tableAssets} files`); continue; }
      if (total + bytes.length > lim.tableAssetBytes) { out("the table has no room for it"); continue; }
      shas.add(sha); total += bytes.length;
    }
    keep.push({ id, data: a.data, name, bytes: bytes.length, sha256: sha });
  }
  return { ok: true, keep, left };
}

// ---------- the world, as a pack ----------
// A table keeps its world's pictures in its store, and the pack it keeps has their ids where the pack the DM sent had keys (worldpack.js `storedWorld`). To check it as
// `loadWorld` checks any pack, the keys go back in: `world.assets` says which id each key was, `files` (a Map by id) has the pictures this file holds, and a picture it
// does not hold is stood for by the placeholder (its id stays as it is, and it is among those left out). -> { pack, keys: { id: key }, missing: [key] } | { problem }
export function worldPack(world, files) {
  if (!isRec(world.data) || (world.assets !== undefined && !isRec(world.assets))) return { problem: "The world in this file is not as the game saves it." };
  const keyOf = new Map(), assets = {}, missing = [];
  for (const [key, a] of Object.entries(world.assets ?? {})) {
    if (!isRec(a) || typeof a.id !== "string") return { problem: "The world in this file names a picture the game cannot find." };
    keyOf.set(a.id, key);
    const f = files.get(a.id);
    if (!f) missing.push(key);
    const name = f ? cleanLabel(f.name, 60) : "";
    assets[key] = { kind: "image", data: f ? f.data : PLACEHOLDER_PNG, ...(name ? { name } : {}) };
  }
  const pack = structuredClone(world.data);
  const swap = (id) => (typeof id === "string" && keyOf.has(id) ? keyOf.get(id) : id);
  for (const n of Array.isArray(pack.nodes) ? pack.nodes : []) if (isRec(n) && typeof n.image === "string") n.image = swap(n.image);
  for (const m of Object.values(isRec(pack.maps) ? pack.maps : {})) for (const l of Array.isArray(m?.levels) ? m.levels : []) if (isRec(l?.image) && typeof l.image.asset === "string") l.image.asset = swap(l.image.asset);
  pack.assets = assets;
  return { pack, keys: Object.fromEntries(keyOf), missing };
}

// Every text in `root` that is a key of `map` becomes its value, in place; the number changed. Iterative. Texts only, never names of fields.
export function rewriteIds(root, map) {
  if (!map.size || root === null || typeof root !== "object") return 0;
  let n = 0;
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    for (const k of Array.isArray(v) ? v.keys() : Object.keys(v)) {
      const x = v[k];
      if (typeof x === "string") { const to = map.get(x); if (to !== undefined) { v[k] = to; n++; } }
      else if (x !== null && typeof x === "object") stack.push(x);
    }
  }
  return n;
}

// ---------- the words ----------
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// What the DM is told once the table is open: the sentence, then what is not as it was. `left`: pictures left out; `modules`: titles of adventure modules whose files must be added again.
export function sentences({ from, savedOn: on, code, left = [], skipped = 0, modules = [], worldMissing = false, edited = false }) {
  const notice = `Opened from ${from}${on ? `, saved on ${on}` : ""}. New code: ${code}`;
  const notes = [];
  if (left.length) {
    const shown = left.slice(0, 5).map((l) => `${l.name} (${l.why})`).join("; ");
    notes.push(`${plural(left.length, "picture was", "pictures were")} left out: ${shown}${left.length > 5 ? `; and ${left.length - 5} more` : ""}.`);
  }
  if (skipped) notes.push(`${plural(skipped, "picture was", "pictures were")} not in the file when it was saved (over the size an export may hold), so ${skipped === 1 ? "it is" : "they are"} missing.`);
  if (modules.length) notes.push(`${modules.length === 1 ? "The adventure module" : "The adventure modules"} ${modules.slice(0, 3).join(", ")}${modules.length > 3 ? ` and ${modules.length - 3} more` : ""} ${modules.length === 1 ? "is" : "are"} marked missing: a saved table does not hold the module's own file. Add the zip again from the adventure panel.`);
  if (worldMissing) notes.push("The saved table's world pack was not in the file. Load it again from the travel panel.");
  if (edited) notes.push("This file was changed after it was saved (it no longer matches the game's own checksum). It was opened all the same.");
  return { notice, notes };
}

// ---------- the route ----------
const send = (res, status, body, headers = {}) => {
  const json = typeof body === "string" ? JSON.stringify({ error: body }) : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }).end(json);
};
const TOO_SLOW = "The upload was too slow. Try again on a better connection.";
const decoded = (v) => { try { return decodeURIComponent(String(v ?? "")); } catch { return ""; } };
const settle = () => new Promise((r) => setImmediate(r));

// tables: createTables' result (`openSavedCheck`, `openSaved`). The route holds no secret of its own: the desk key, if any, is read from its header and handed to
// tables.js, and the token it answers with is the new DM's, made there.
export function handleImport(req, res, route, { tables, limits, addr }) {
  const refuse = (status, body) => send(res, status, body, { connection: "close" });
  if (req.method !== "POST") return send(res, 405, "Method not allowed.", { allow: "POST" });
  if (req.headers.origin !== undefined) {
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* "null" and the like */ }
    if (from === null || from !== req.headers.host) return refuse(403, "Forbidden");
  }
  if (route.bad) return refuse(404, "Not found");
  const c = limits.config, max = c.importBytes;
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "Send the saved table as it was saved (a .json file).");
  const tooLarge = `This file is larger than a saved table can be (${mb(max)}). Pictures are the usual reason: save the table again, and the game leaves out what is over its own limit.`;
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) return refuse(413, tooLarge);
  const key = typeof req.headers[DESK_HEADER] === "string" ? req.headers[DESK_HEADER] : null;
  // Who may ask, before a byte of the body is taken: the room on the server and the desk key (a wrong one is counted as `host` counts it), then the hosting budget.
  const pre = tables.openSavedCheck({ key, addr });
  if (pre) return refuse(pre.status, pre.error);
  if (!limits.allowHost(addr)) return refuse(429, LIMIT_MESSAGE);
  const slot = limits.importSlot(addr);
  if (slot.refused) return refuse(429, LIMIT_MESSAGE);
  const parts = [];
  let size = 0, done = false;
  const started = Date.now();
  const pace = setInterval(() => {
    if (!limits.uploadPace(Date.now() - started, size, c.importBodyMs)) return;
    cut(() => { send(res, 408, TOO_SLOW, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); });
  }, Math.max(25, Math.min(1000, c.uploadGraceMs / 4, c.importBodyMs / 4)));
  pace.unref();
  // The body is cut off (too large, too slow, gone): the slot is given back now. Once the body has all come, the slot is held until the table is made or refused.
  const cut = (fn) => { if (done) return; done = true; clearInterval(pace); parts.length = 0; slot.release(); fn(); };
  req.on("data", (chunk) => {
    if (done) return;
    size += chunk.length;
    if (size > max) { cut(() => { send(res, 413, tooLarge, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); }); return; }
    parts.push(chunk);
  });
  req.on("end", () => {
    if (done) return;
    done = true; clearInterval(pace);
    const bytes = Buffer.concat(parts);
    parts.length = 0;
    (async () => {
      // Each stage is its own turn of the event loop, so other tables' messages are answered between them.
      const read = readSaved(bytes, { stateBytes: c.importStateBytes });
      if (!read.ok) return send(res, read.status, { error: read.error, ...(read.reason && { reason: read.reason }) });
      await settle();
      const r = tables.openSaved(read.file, { key, addr, name: decoded(req.headers[NAME_HEADER]), from: cleanLabel(decoded(req.headers[FILE_HEADER]), 80, "the saved file"), limits: c });
      send(res, r.status, r.body);
    })().catch((err) => { console.error(`Opening a saved table failed: ${err?.stack ?? err}`); if (!res.headersSent) send(res, 500, "The saved table could not be opened. Nothing was made."); else res.destroy(); })
      .finally(() => slot.release());
  });
  req.on("error", () => cut(() => res.destroy()));
  req.on("aborted", () => cut(() => {}));
  req.on("close", () => { if (!done) cut(() => {}); });
}
