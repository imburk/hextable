// A table's model pack on the server's disk (docs/specs/model-packs.md, Decision 2; stage M3). No network code: the routes are in modelpack-http.js.
//
//   const models = createModelFiles({ dir, limits });    // dir: DATA_DIR; clears what a crash left, counts every table's files
//   models.manifest(code)                  -> the stored list (the manifest with each file's SHA-256 in it), or null. The same object until it changes
//   models.putManifest(code, manifest)     -> { ok: true, dropped } | { ok: false, status, error }: the list, written whole; the files it no longer names are removed
//   models.putFile(code, sha, bytes, { lint })  -> { ok: true, bytes } | { ok: false, status, error, problems? }
//        the list must name `sha`, the room must be there, the bytes must hash to `sha`, and `lint(bytes)` (the caller's check: a sentence list, or null) must pass; else nothing is stored
//   models.has(code, sha) / models.pathOf(code, sha) -> { path, bytes } | null / models.held(code) -> [sha] / models.named(code) -> [sha] the list names
//   models.room(code)                      -> { bytes, files, reason: "table" | "server" | "files" }: the most one more file may weigh
//   models.usage(code) / models.totalUsage() / models.remove(code) (= removeTable) / models.release(code) / models.adopt(code) / models.codes()
//
// On disk: <dir>/<code>.models/manifest.json and <dir>/<code>.models/<sha256>.glb, beside the table's save, so archiving (store.js moves every `<code>.*`) and
// a table's deletion take them. Nothing else is ever in that folder: at start anything else, a .tmp, a file the list does not name, a list that does not pass
// the checks, is removed (the DM's browser holds the pack and sends again what is missing). Every path is built here from a checked code and a 64-letter hash,
// and checked again to lie inside the folder; no part of a path comes from a request unchecked.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { canonical } from "../../rules/src/content/packs.js";
import { lintManifest } from "../../rules/src/modelpack.js";
import { CODE } from "./assets.js";
import { DEFAULT_LIMITS } from "./limits.js";

export const SHA = /^[0-9a-f]{64}$/;
const NO_SPACE = new Set(["ENOSPC", "EDQUOT"]);
const GLB = /^([0-9a-f]{64})\.glb$/;
const MANIFEST = "manifest.json";
export const MODELS_FULL = "The server has no room left for model files. Ask whoever runs it.";
const isRec = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const mb = (n) => `${Math.floor(n / 1048576 * 10) / 10} MB`;

// The hashes a stored list names: each model's own `sha256` and each shared rig's `rigHashes` line. Only these may be stored.
export function namedHashes(manifest) {
  const out = new Set();
  if (!isRec(manifest)) return out;
  if (isRec(manifest.models)) for (const id of Object.keys(manifest.models)) { const h = manifest.models[id]?.sha256; if (typeof h === "string" && SHA.test(h)) out.add(h); }
  if (isRec(manifest.rigHashes)) for (const r of Object.keys(manifest.rigHashes)) { const h = manifest.rigHashes[r]; if (typeof h === "string" && SHA.test(h)) out.add(h); }
  return out;
}

// What a saved table keeps of a pack (docs/specs/model-packs.md, Decision 2): its id, name, version and the SHA-256 of the canonical list with the file hashes in it. No file, no list.
export function savedRecord(manifest) {
  if (!isRec(manifest) || typeof manifest.id !== "string" || typeof manifest.name !== "string") return null;
  return { id: manifest.id, name: manifest.name, version: Number.isFinite(manifest.version) ? manifest.version : 1, hash: createHash("sha256").update(canonical(manifest)).digest("hex") };
}

export function createModelFiles({ dir, limits = {}, writeFile = writeFileSync }) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  const folder = (code) => {
    if (typeof code !== "string" || !CODE.test(code)) return null;
    const p = join(root, `${code}.models`);
    return p.startsWith(root + sep) ? p : null;
  };
  const fileOf = (code, sha) => {
    const d = folder(code);
    if (!d || typeof sha !== "string" || !SHA.test(sha)) return null;
    const p = join(d, `${sha}.glb`);
    return p.startsWith(d + sep) ? p : null;
  };
  const manifestOf = (code) => { const d = folder(code); return d ? join(d, MANIFEST) : null; };

  // code -> { manifest, files: Map(sha -> bytes) }, read from disk the first time a table is asked about. A folder that does not pass is cleared as it is read.
  const index = new Map();
  function readFolder(code) {
    const d = folder(code), out = { manifest: null, files: new Map() };
    if (!d || !existsSync(d)) return out;
    let names = [];
    try { names = readdirSync(d); } catch { return out; }
    try {
      const raw = readFileSync(manifestOf(code), "utf8");
      const m = JSON.parse(raw);
      if (lintManifest(m).ok) out.manifest = m;
    } catch { /* no list, or one that does not read: the folder is cleared below */ }
    const want = namedHashes(out.manifest);
    for (const name of names) {
      const g = GLB.exec(name);
      const keep = name === MANIFEST ? out.manifest !== null : g !== null && want.has(g[1]);
      if (!keep) { try { rmSync(join(d, name), { recursive: true, force: true }); } catch { /* best effort */ } continue; }
      if (g) { try { const st = statSync(join(d, name)); if (st.isFile() && st.size <= lim.modelBytes) out.files.set(g[1], st.size); else rmSync(join(d, name), { force: true }); } catch { /* gone */ } }
    }
    if (out.manifest === null) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
    return out;
  }
  const entry = (code) => {
    if (!folder(code)) return { manifest: null, files: new Map() };
    let e = index.get(code);
    if (!e) { e = readFolder(code); index.set(code, e); }
    return e;
  };
  const bytesOf = (e) => { let n = 0; for (const b of e.files.values()) n += b; return n; };
  const codes = () => { try { return readdirSync(root).map((n) => /^([A-Z0-9]{6})\.models$/.exec(n)?.[1]).filter((c) => c && CODE.test(c)); } catch { return []; } };

  // At start: every table's folder is read, cleared of what it should not hold, and counted towards the server's total.
  let total = 0;
  for (const code of codes()) total += bytesOf(entry(code));

  const room = (code) => {
    const e = entry(code), used = bytesOf(e);
    const table = lim.tableModelBytes - used, server = lim.totalModelBytes - total;
    const files = lim.tableModels - e.files.size;
    const bytes = files <= 0 ? 0 : Math.max(0, Math.min(table, server, lim.modelBytes));
    return { bytes, files: Math.max(0, files), reason: files <= 0 ? "files" : server < table ? "server" : "table" };
  };

  return {
    manifest: (code) => entry(code).manifest,
    has: (code, sha) => !!fileOf(code, sha) && entry(code).files.has(sha),
    pathOf(code, sha) {
      const path = fileOf(code, sha), bytes = path ? entry(code).files.get(sha) : undefined;
      return bytes === undefined ? null : { path, bytes };
    },
    held: (code) => [...entry(code).files.keys()].sort(),
    named: (code) => [...namedHashes(entry(code).manifest)].sort(),
    room,
    // The list as the DM's browser sends it (parsed, and passed by lintManifest: the caller checks). The files it no longer names are removed, once the list is down.
    putManifest(code, manifest) {
      const d = folder(code), p = manifestOf(code);
      if (!d || !isRec(manifest)) return { ok: false, status: 404, error: "Not found" };
      const text = JSON.stringify(manifest);
      try {
        mkdirSync(d, { recursive: true });
        writeFile(p + ".tmp", text); renameSync(p + ".tmp", p);
      } catch (err) {
        try { rmSync(p + ".tmp", { force: true }); } catch { /* best effort */ }
        return NO_SPACE.has(err?.code) ? { ok: false, status: 507, error: MODELS_FULL } : { ok: false, status: 500, error: "Could not save the list." };
      }
      const e = entry(code);
      e.manifest = JSON.parse(text);              // what is on disk, as a new object: a reader that cached the old list sees it has changed
      const want = namedHashes(e.manifest);
      let dropped = 0;
      for (const [sha, bytes] of [...e.files]) {
        if (want.has(sha)) continue;
        try { rmSync(fileOf(code, sha), { force: true }); } catch { /* best effort */ }
        e.files.delete(sha); total -= bytes; dropped++;
      }
      return { ok: true, dropped };
    },
    putFile(code, sha, bytes, { lint = null } = {}) {
      const path = fileOf(code, sha);
      if (!path) return { ok: false, status: 404, error: "Not found" };
      const e = entry(code);
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) return { ok: false, status: 400, error: "The file is empty." };
      if (!namedHashes(e.manifest).has(sha)) return { ok: false, status: 409, error: "The pack's list does not name that file. Send the list first." };
      if (bytes.length > lim.modelBytes) return { ok: false, status: 413, error: `A model file can be at most ${mb(lim.modelBytes)}.` };
      if (!e.files.has(sha)) {
        if (e.files.size >= lim.tableModels) return { ok: false, status: 413, error: `A table can keep at most ${lim.tableModels} model files.` };
        if (bytesOf(e) + bytes.length > lim.tableModelBytes) return { ok: false, status: 413, error: `This table has no room left for model files (${mb(Math.max(0, lim.tableModelBytes - bytesOf(e)))} left).` };
        if (total + bytes.length > lim.totalModelBytes) return { ok: false, status: 507, error: MODELS_FULL };
      }
      if (createHash("sha256").update(bytes).digest("hex") !== sha) return { ok: false, status: 422, error: "The file's SHA-256 is not the one in its name." };
      if (typeof lint === "function") {
        const problems = lint(bytes);
        if (problems?.length) return { ok: false, status: 422, error: `The model was refused. ${problems.slice(0, 3).join(" ")}`, problems };
      }
      if (e.files.has(sha)) return { ok: true, bytes: bytes.length, held: true };
      try {
        writeFile(path + ".tmp", bytes); renameSync(path + ".tmp", path);
      } catch (err) {
        for (const q of [path + ".tmp", path]) { try { rmSync(q, { force: true }); } catch { /* best effort */ } }
        return NO_SPACE.has(err?.code) ? { ok: false, status: 507, error: MODELS_FULL } : { ok: false, status: 500, error: "Could not save the file." };
      }
      e.files.set(sha, bytes.length);
      total += bytes.length;
      return { ok: true, bytes: bytes.length };
    },
    remove(code) {
      const d = folder(code);
      if (!d) return false;
      const had = existsSync(d);
      total -= bytesOf(entry(code));
      index.delete(code);
      try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
      return had;
    },
    removeTable(code) { return this.remove(code); },
    // A table's folder was moved out of (release) or back into (adopt) the store by archiving (store.js): the counts follow it.
    release(code) { if (!folder(code)) return; total -= bytesOf(entry(code)); index.delete(code); },
    adopt(code) { if (!folder(code)) return; index.delete(code); total += bytesOf(entry(code)); },
    codes,
    usage: (code) => { const e = entry(code); return { files: e.files.size, bytes: bytesOf(e) }; },
    totalUsage: () => ({ bytes: total }),
  };
}
