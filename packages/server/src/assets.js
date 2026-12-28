// Files a DM uploads to a table: handout pictures and level backgrounds. No network code here;
// the HTTP side is in assets-http.js. This is the first place the server keeps bytes that people
// send it, so it trusts nothing about them: the type comes from the bytes, the id from
// crypto.randomBytes, and no part of a path ever comes from the client unchecked.
//
//   const assets = createAssets({ dir, limits });   // dir: DATA_DIR/assets; clears leftovers of a crash
//   assets.put(code, bytes, { name, room, id })  -> { ok: true, record } | { ok: false, status, error }
//     id: only one the table is waiting for, and only with the bytes that have its SHA-256 (below); otherwise the store makes the id.
//   assets.expect(code, [{ id, sha256 }]) -> boolean, assets.awaited(code) -> Map(id -> sha256) of those not held, assets.held(code) -> the same
//     with every module picture: the pictures a saved table named and did not carry (table-import.js; adventure-module.md, A14 build notes),
//     kept in <dir>/<code>/awaited.json.
//     room "module": a picture of an adventure module (adventure-http.js), counted in the table's module room (tableModuleBytes,
//     tableModuleFiles) instead of its room for play; the server's total counts both.
//   assets.findSha(code, sha256)       -> the id of a file of this table with those bytes, or null (a module's edition keeps only what changed)
//   assets.get(code, id)               -> { record, path } | null
//   assets.list(code, { room }) / assets.remove(code, id) / assets.removeTable(code)   list: the files for play, or with room "module" a module's
//   assets.room(code, { room })        -> { bytes, reason: "table" | "server" }: the most one more file may weigh
//   assets.usage(code) / assets.totalUsage()
//   assets.pack(code, { limit, first }) -> { assets: [{ record, data }], skipped: [record], limit }   (for a table export; module pictures are
//     not carried: the export names them by SHA-256 in its integrity note, docs/specs/adventure-module.md, Decision 11)
//
// On disk: <dir>/<code>/<id> holds the bytes and <dir>/<code>/<id>.json the record
// { id, kind, mime, bytes, name, when, sha256, room? } (a record written before #1525 has no sha256 and is never matched by it). Disk is bounded per file, per table (bytes and count) and
// for the whole server (totalAssetBytes), so tables left idle cannot fill it over time.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { EXPORT_ASSET_BYTES } from "../../rules/src/handouts.js";
import { DEFAULT_LIMITS } from "./limits.js";

export const ASSET_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const CODE = /^[A-HJKMNP-Z2-9]{6}$/;           // the table code alphabet (tables.js)
export const ID = /^[A-Za-z0-9_-]{22}$/;              // 16 random bytes, base64url
const makeId = () => randomBytes(16).toString("base64url");
const cleanName = (name) => String(name ?? "").replace(/[\u0000-\u001f\u007f<>"'`\\/]/g, "").trim().slice(0, 80) || "image";

// What the bytes say they are, or null. Only the three image formats the game shows; anything else,
// SVG and HTML included, is null whatever it claims to be.
export function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.toString("latin1", 12, 16) === "IHDR") return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff && buf[3] >= 0xc0) return "image/jpeg";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP" && /^VP8[ LX]$/.test(buf.toString("latin1", 12, 16))
    && buf.readUInt32LE(4) + 8 <= buf.length + 1) return "image/webp";
  return null;
}

// Names of what may sit in a table's folder: a file and its record.
const FILE = /^([A-Za-z0-9_-]{22})(\.json)?$/;
const AWAITED = "awaited.json", SHA = /^[0-9a-f]{64}$/;
const NO_SPACE = new Set(["ENOSPC", "EDQUOT"]);
export const SERVER_FULL = "The server has no room left for files. Delete some, or ask whoever runs it.";

export function createAssets({ dir, limits = {}, writeFile = writeFileSync }) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  // Every path is built here from a checked code and id, and checked again to lie inside root.
  const tableDir = (code) => {
    if (typeof code !== "string" || !CODE.test(code)) return null;
    const p = join(root, code);
    return p.startsWith(root + sep) ? p : null;
  };
  const fileOf = (code, id) => {
    const d = tableDir(code);
    if (!d || typeof id !== "string" || !ID.test(id)) return null;
    const p = join(d, id);
    return p.startsWith(d + sep) ? p : null;
  };

  // code -> Map(id -> record), read from disk the first time a table is asked about.
  const index = new Map();
  function records(code) {
    if (index.has(code)) return index.get(code);
    const d = tableDir(code), out = new Map();
    if (d && existsSync(d)) {
      for (const name of readdirSync(d)) {
        const m = /^([A-Za-z0-9_-]{22})\.json$/.exec(name);
        if (!m || !existsSync(join(d, m[1]))) continue;
        try {
          const r = JSON.parse(readFileSync(join(d, name), "utf8"));
          if (r?.id === m[1] && ASSET_TYPES.includes(r.mime)) out.set(r.id, r);
        } catch { /* an unreadable record: the file is not served */ }
      }
    }
    index.set(code, out);
    return out;
  }
  // The pictures a saved table named and did not carry: code -> Map(id -> sha256), all of them; those with no file yet are awaited.
  const listed = new Map(), NONE = new Map();
  const shaped = (id, sha) => typeof id === "string" && ID.test(id) && typeof sha === "string" && SHA.test(sha);
  function waits(code) {
    if (listed.has(code)) return listed.get(code);
    const d = tableDir(code);
    let out = NONE;
    try { if (d) out = new Map(Object.entries(JSON.parse(readFileSync(join(d, AWAITED), "utf8"))).filter(([id, sha]) => shaped(id, sha)).slice(0, lim.tableModuleFiles)); }
    catch { /* none: nothing is awaited */ }
    listed.set(code, out);
    return out;
  }
  const awaited = (code) => {
    const all = waits(code);
    if (!all.size) return NONE;
    const have = records(code);
    return new Map([...all].filter(([id]) => !have.has(id)));
  };
  const isModule = (r) => r.room === "module";
  // The bytes of a table's files: every one (`all`), or those of one room (for play, or "module").
  const used = (code, room = "all") => { let bytes = 0; for (const r of records(code).values()) if (room === "all" || isModule(r) === (room === "module")) bytes += r.bytes; return bytes; };
  const count = (code, room) => { let n = 0; for (const r of records(code).values()) if (isModule(r) === (room === "module")) n++; return n; };
  const codes = () => readdirSync(root).filter((n) => CODE.test(n));

  // At start: clear what a crash or a failed write left in a table's folder (a .tmp, bytes with no
  // record, a record with no bytes, anything else), then count every table's files towards the total.
  for (const code of codes()) {
    const d = tableDir(code);
    let names;
    try { names = readdirSync(d); } catch { continue; }
    const have = new Set(names);
    for (const name of names) {
      const m = FILE.exec(name);
      const keep = name === AWAITED || (m && (m[2] ? have.has(m[1]) : have.has(`${m[1]}.json`)));
      if (!keep) rmSync(join(d, name), { recursive: true, force: true });
    }
  }
  let total = 0;
  for (const code of codes()) total += used(code);
  const room = (code, { room: which = "play" } = {}) => {
    const table = (which === "module" ? lim.tableModuleBytes : lim.tableAssetBytes) - used(code, which), server = lim.totalAssetBytes - total;
    return { bytes: Math.max(0, Math.min(table, server)), reason: server < table ? "server" : "table" };
  };

  return {
    put(code, bytes, { name, room: which, id: wanted } = {}) {
      const d = tableDir(code);
      if (!d) return { ok: false, status: 404, error: "Not found" };
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) return { ok: false, status: 400, error: "The file is empty." };
      if (bytes.length > lim.assetBytes) return { ok: false, status: 413, error: `A file can be at most ${Math.floor(lim.assetBytes / 1048576 * 10) / 10} MB.` };
      const mime = sniff(bytes);
      if (!mime) return { ok: false, status: 415, error: "That file is not a PNG, JPEG or WebP picture." };
      const recs = records(code), mod = which === "module";
      if (mod) {
        if (count(code, "module") >= lim.tableModuleFiles) return { ok: false, status: 413, error: `A table can keep at most ${lim.tableModuleFiles} pictures of its adventure modules.` };
        if (used(code, "module") + bytes.length > lim.tableModuleBytes) return { ok: false, status: 413, error: `This table has no room left for adventure modules' pictures (${Math.max(0, Math.floor((lim.tableModuleBytes - used(code, "module")) / 1048576 * 10) / 10)} MB left).` };
      } else {
        if (count(code, "play") >= lim.tableAssets) return { ok: false, status: 413, error: `A table can keep at most ${lim.tableAssets} files. Delete some first.` };
        if (used(code, "play") + bytes.length > lim.tableAssetBytes) return { ok: false, status: 413, error: "This table has no room left for files. Delete some first." };
      }
      if (total + bytes.length > lim.totalAssetBytes) return { ok: false, status: 507, error: SERVER_FULL };
      const sha = createHash("sha256").update(bytes).digest("hex");
      // An id from a saved table is taken only while this table waits for it, and only by the bytes it was saved with.
      if (wanted !== undefined && awaited(code).get(wanted) !== sha) return { ok: false, status: 409, error: "That is not the picture this table is waiting for." };
      let id = wanted ?? makeId();
      while (wanted === undefined && (recs.has(id) || waits(code).has(id))) id = makeId();
      const record = { id, kind: "image", mime, bytes: bytes.length, name: cleanName(name), when: new Date().toISOString(), sha256: sha, ...(mod && { room: "module" }) };
      const file = fileOf(code, id);
      try {
        mkdirSync(d, { recursive: true });
        writeFile(file + ".tmp", bytes); renameSync(file + ".tmp", file);
        writeFile(file + ".json.tmp", JSON.stringify(record)); renameSync(file + ".json.tmp", file + ".json");
      } catch (err) {
        // Nothing half-written stays: not the bytes, not a record, not a .tmp.
        for (const p of [file + ".tmp", file, file + ".json.tmp", file + ".json"]) { try { rmSync(p, { force: true }); } catch { /* best effort */ } }
        return NO_SPACE.has(err?.code) ? { ok: false, status: 507, error: SERVER_FULL } : { ok: false, status: 500, error: "Could not save the file." };
      }
      recs.set(id, record);
      total += record.bytes;
      return { ok: true, record };
    },
    awaited,
    expect(code, list) {
      const d = tableDir(code);
      if (!d) return false;
      const out = new Map(list.filter((p) => shaped(p?.id, p?.sha256) && !records(code).has(p.id)).slice(0, lim.tableModuleFiles).map((p) => [p.id, p.sha256]));
      try { mkdirSync(d, { recursive: true }); writeFile(join(d, AWAITED), JSON.stringify(Object.fromEntries(out))); }
      catch { try { rmSync(join(d, AWAITED), { force: true }); } catch { /* best effort */ } return false; }
      listed.set(code, out);
      return true;
    },
    held(code) {
      if (!tableDir(code)) return new Map();
      const out = new Map(awaited(code));
      for (const r of records(code).values()) if (isModule(r) && r.sha256) out.set(r.id, r.sha256);
      return out;
    },
    get(code, id) {
      const path = fileOf(code, id);
      const record = path ? records(code).get(id) : undefined;
      return record ? { record, path } : null;
    },
    list: (code, { room: which = "play" } = {}) => (tableDir(code) ? [...records(code).values()].filter((r) => isModule(r) === (which === "module")) : []),
    findSha(code, sha) {
      if (!tableDir(code) || typeof sha !== "string" || !/^[0-9a-f]{64}$/.test(sha)) return null;
      for (const r of records(code).values()) if (r.sha256 === sha) return r.id;
      return null;
    },
    remove(code, id) {
      const path = fileOf(code, id);
      if (!path || !records(code).has(id)) return false;
      rmSync(path, { force: true }); rmSync(path + ".json", { force: true });
      total -= records(code).get(id).bytes;
      records(code).delete(id);
      return true;
    },
    removeTable(code) {
      const d = tableDir(code);
      if (!d) return;
      total -= used(code);
      rmSync(d, { recursive: true, force: true });
      index.delete(code);
      listed.delete(code);
    },
    // The table's files as base64 with their records, for the DM's export, up to `limit` bytes of
    // files. Those in `first` (the ids the game refers to) are taken first, then the rest oldest
    // first; a file that would pass the limit is left out (its record is returned in `skipped`, with
    // no bytes) and later, smaller ones may still go in. A file that cannot be read is skipped too.
    pack(code, { limit = EXPORT_ASSET_BYTES, first = new Set() } = {}) {
      const recs = tableDir(code) ? [...records(code).values()].filter((r) => !isModule(r)) : [];
      recs.sort((a, b) => (first.has(b.id) - first.has(a.id)) || String(a.when).localeCompare(String(b.when)));
      const assets = [], skipped = [];
      let bytes = 0;
      for (const record of recs) {
        if (bytes + record.bytes > limit) { skipped.push(record); continue; }
        let buf;
        try { buf = readFileSync(fileOf(code, record.id)); } catch { skipped.push(record); continue; }
        if (bytes + buf.length > limit) { skipped.push(record); continue; }
        bytes += buf.length;
        assets.push({ record, data: buf.toString("base64") });
      }
      return { assets, skipped, limit };
    },
    // A table's folder was moved out of (release) or back into (adopt) the store by archiving (store.js, #662): the counts follow it.
    release(code) { if (!tableDir(code)) return; total -= used(code); index.delete(code); listed.delete(code); },
    adopt(code) { if (!tableDir(code)) return; index.delete(code); listed.delete(code); total += used(code); },
    // Table codes that have a folder of files, for clearing away those of tables that are gone.
    codes,
    usage: (code, { room: which = "play" } = {}) => ({ files: count(code, which), bytes: used(code, which) }),
    totalUsage: () => ({ bytes: total }),
    room,
  };
}
