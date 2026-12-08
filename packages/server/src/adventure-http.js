// Adventure modules on the table server (docs/specs/adventure-module.md, Decisions 5, 7 and 11; build row A3).
//
//   POST /adventure/<code>[?alias=<kebab>&accept=drop]    the DM only, with a live seat. Body: the module's zip itself (application/zip).
//     -> 201 { module: { alias, id, title, version, op }, missing, unused, unsupported, dropped, gone, settings, kept, reused }
//        op: "added" (a module new to the campaign), "updated" (a higher edition of one here), "found" (the file of one the table had lost)
//     -> 409 { error, alias? }        the campaign says no: the alias is another module's (`alias` proposes a free one), the same module is here,
//                                     an older or a different copy of the edition here; or { error, conflicts, gone } for an edition update
//                                     whose rebase cannot keep some of the table's changes (sent again with accept=drop, those are dropped)
//     -> 422 { error, problems }      the zip or the module is refused (passes 1 to 4), in the linter's sentences
//     -> 403, 405, 408, 413, 415, 429, 503 as the file routes (assets-http.js) answer them
//
// Who is asking is the session token of the socket's welcome in the X-Hextable-Token header, as for files. The zip is read whole (at most
// LIMIT_MODULE_BYTES) and unpacked here with the client's own wrapper (packages/client/modulezip.js, as the build copies it into dist/), which
// holds every check of pass 1 and its time limit; then the budget and the linter (passes 2 to 4, rules adventure.js); then the table (tables.js,
// `addModule`) checks the module against its campaign (pass 5), keeps the pictures and the module file, and sends `campaign` through apply().
// A refusal at any step keeps nothing. Nothing of a module is ever sent to a player: the DM is told it ({t:"modules"} and {t:"module"}).
//
// Also here: the module files beside a table (`createModuleFiles`) and the pictures' way into its file store (`moduleAssets`).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { budget, canonical, lintAdventure, refusal } from "../../rules/src/adventure.js";
import { CODE } from "./assets.js";
import { TOKEN_HEADER } from "./assets-http.js";
import { LIMIT_MESSAGE } from "./limits.js";

export const ADVENTURE_TYPE = "application/zip";
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const aliasOk = (v) => typeof v === "string" && v.length <= 40 && KEBAB.test(v);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isRec = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const mb = (n) => `${Math.floor(n / 1048576 * 10) / 10} MB`;

// The raw path, never decoded. Null for anything not under /adventure, else { code, alias, accept, bad }.
export function adventureRoute(rawUrl) {
  const [path, query = ""] = String(rawUrl ?? "").split("?");
  if (path !== "/adventure" && !path.startsWith("/adventure/")) return null;
  const m = /^\/adventure\/([^/]+)$/.exec(path);
  if (!m || !CODE.test(m[1])) return { code: null, bad: true };
  const q = new URLSearchParams(query);
  const alias = q.get("alias");
  return { code: m[1], alias: alias === null || alias === "" ? undefined : alias, accept: q.get("accept") === "drop", bad: alias !== null && alias !== "" && !aliasOk(alias) };
}

// ---------- the module files: DATA_DIR/<code>.modules/<alias>.json, each { alias, hash, manifest, data } with the table's picture ids ----------
// Written once on an add and on an update, read when the table is read (a restart, a table evicted and read again). Beside the table's own
// files, so archiving (store.js moves every `<code>.*`) and backups carry them.
export const moduleShape = (r) => isRec(r) && aliasOk(r.alias) && typeof r.hash === "string" && /^sha256:[0-9a-f]{64}$/.test(r.hash) && isRec(r.manifest) && isRec(r.data);
export function createModuleFiles({ dir }) {
  const root = resolve(dir);
  const folder = (code) => { if (typeof code !== "string" || !CODE.test(code)) return null; const p = join(root, `${code}.modules`); return p.startsWith(root + sep) ? p : null; };
  const fileOf = (code, alias) => { const d = folder(code); if (!d || !aliasOk(alias)) return null; const p = join(d, `${alias}.json`); return p.startsWith(d + sep) ? p : null; };
  return {
    // The module kept under this alias, or null (none, or a file that cannot be read or is not one).
    read(code, alias) {
      const p = fileOf(code, alias);
      if (!p || !existsSync(p)) return null;
      try { const r = JSON.parse(readFileSync(p, "utf8")); return moduleShape(r) && r.alias === alias ? r : null; } catch { return null; }
    },
    // Throws when the file cannot be written (the caller keeps nothing then).
    write(code, alias, record) {
      const p = fileOf(code, alias);
      if (!p) throw new Error("not a module file");
      mkdirSync(join(p, ".."), { recursive: true });
      try { writeFileSync(p + ".tmp", JSON.stringify(record)); renameSync(p + ".tmp", p); }
      catch (err) { rmSync(p + ".tmp", { force: true }); throw err; }
    },
    remove(code, alias) { const p = fileOf(code, alias); if (p) rmSync(p, { force: true }); },
    // Codes with a module folder, for clearing away those of tables that are gone (index.js, at start).
    codes: () => { try { return readdirSync(root).map((n) => /^([A-Z0-9]{6})\.modules$/.exec(n)?.[1]).filter((c) => c && CODE.test(c)); } catch { return []; } },
    removeTable(code) { const d = folder(code); if (d) rmSync(d, { recursive: true, force: true }); },
  };
}

// ---------- a module's pictures into the table's file store (assets.js), in its module room ----------
// `keep(code, list)`: list is [{ pid, bytes, sha256, name }]. A picture the table already holds, byte for byte (by SHA-256, this table's files only:
// hostile case 29), is used again, so a new edition keeps only what changed. All or nothing: room is checked for the whole set first, and if one is
// refused those this call stored are removed. -> { ok: true, ids: { pid: table id }, added: [ids], reused } | { ok: false, status, error }.
// `find(code, sha)`: the table's file with those bytes, for a lean copy's picture. `drop(code, ids)`: removes module pictures only (never a file for play).
export function moduleAssets(store) {
  return {
    keep(code, list) {
      const assets = store(), ids = {}, added = [];
      let reused = 0, need = 0;
      for (const p of list) if (!assets.findSha(code, p.sha256)) need += p.bytes.length;
      const room = assets.room(code, { room: "module" });
      if (need > room.bytes) return { ok: false, status: room.reason === "server" ? 507 : 413, error: room.reason === "server" ? "The server has no room left for this module's pictures. Ask whoever runs it." : `This module's new pictures are ${mb(need)}; the table has ${mb(room.bytes)} left for adventure modules' pictures.` };
      for (const p of list) {
        const had = assets.findSha(code, p.sha256);
        if (had) { ids[p.pid] = had; reused++; continue; }
        const r = assets.put(code, Buffer.from(p.bytes.buffer, p.bytes.byteOffset, p.bytes.byteLength), { name: p.name, room: "module" });
        if (!r.ok) { for (const id of added) assets.remove(code, id); return { ok: false, status: r.status, error: `pictures/${p.pid}: ${r.error}` }; }
        added.push(r.record.id); ids[p.pid] = r.record.id;
      }
      return { ok: true, ids, added, reused };
    },
    find: (code, sha) => store().findSha(code, sha),
    drop(code, ids) { const assets = store(); for (const id of ids) if (assets.get(code, id)?.record?.room === "module") assets.remove(code, id); },
  };
}

// ---------- passes 1 to 4, on the zip's bytes ----------
// The wrapper's checks (pass 1, with its time limit), the manifest's budget before anything else is inflated, the data file against the size and
// fingerprint the manifest gives it (build notes A7: the import's own check), the budget and the linter over the whole module (passes 2 to 4), and
// the module's hash (Decision 4). -> { ok: true, unpacked, read, lint, hash } | { ok: false, problems }.
export async function prepareModule(bytes, { readZip, fileBytes } = {}) {
  const checkManifest = (manifest) => budget({ manifest, data: {} });
  const read = await readZip(bytes, { sha256, checkManifest, ...(fileBytes && { limits: { fileBytes } }) });
  if (!read.ok) return { ok: false, problems: read.problems };
  const ref = read.manifest.data;
  if (isRec(ref) && read.dataBytes) {
    if (Number.isInteger(ref.bytes) && ref.bytes !== read.dataBytes.length) return { ok: false, problems: [`adventure.json: The file in the zip is ${read.dataBytes.length} bytes, not the ${ref.bytes} that module.json names; the zip was changed or is damaged.`] };
    if (typeof ref.sha256 === "string" && ref.sha256 !== sha256(read.dataBytes)) return { ok: false, problems: ["adventure.json: The file in the zip is not the one module.json names (its fingerprint differs); the zip was changed or is damaged."] };
  }
  const unpacked = { manifest: read.manifest, data: read.data, found: read.found };
  const lint = lintAdventure(unpacked, { found: read.found });
  if (!lint.ok) return { ok: false, problems: refusal(lint) };
  return { ok: true, unpacked, read, lint, hash: `sha256:${sha256(canonical(unpacked))}` };
}

// The wrapper, as the build copies it beside the game (dist/modulezip.js, with dist/vendor/zip.js), loaded the first time a module is sent. The
// server's image carries dist/ (Dockerfile) and `npm start` builds it first; a server started without a build answers 503.
let wrapper = null;
export async function readZipFromBuild(bytes, opts) {
  wrapper ??= import("../../../dist/modulezip.js").catch((err) => { wrapper = null; throw err; });
  return (await wrapper).readModuleZip(bytes, opts);
}

const send = (res, status, body, headers = {}) => {
  const json = typeof body === "string" ? JSON.stringify({ error: body }) : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }).end(json);
};
const TOO_SLOW = "The upload was too slow. Try again on a better connection, or send a copy without the pictures the table has.";
const TABLE_BUSY = "Another module is being added to this table. Wait for it to finish and try again.";

// online(code, token): whether that seat has a live connection. readZip(bytes, opts): the wrapper's readModuleZip (tests give the client's own).
export function handleAdventure(req, res, route, { tables, limits, addr, online = () => true, readZip = readZipFromBuild }) {
  if (req.method !== "POST") return send(res, 405, "Method not allowed.", { allow: "POST" });
  if (req.headers.origin !== undefined) {
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* "null" and the like */ }
    if (from === null || from !== req.headers.host) return send(res, 403, "Forbidden", { connection: "close" });
  }
  const token = req.headers[TOKEN_HEADER];
  const who = route.code ? tables.member(route.code, typeof token === "string" ? token : "") : null;
  if (!who || who.member.role !== "dm") return send(res, 403, "Only the DM of this table can add an adventure module.", { connection: "close" });
  if (route.bad) return send(res, 400, "An alias is lower-case letters and digits joined by single hyphens, at most 40 letters.", { connection: "close" });
  if (!online(route.code, token)) return send(res, 403, "Open the table in the game to add a module.", { connection: "close" });
  if (!limits.allowUpload(addr)) return send(res, 429, LIMIT_MESSAGE, { connection: "close" });
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== ADVENTURE_TYPE) return send(res, 415, "Send the module as its zip file (application/zip).", { connection: "close" });
  const c = limits.config, max = c.moduleBytes;
  const tooLarge = `A module may be at most ${mb(max)}.`;
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) return send(res, 413, tooLarge, { connection: "close" });
  const slot = limits.moduleSlot(route.code);
  if (slot.refused) return send(res, 429, slot.refused === "table" ? TABLE_BUSY : LIMIT_MESSAGE, { connection: "close" });
  const parts = [];
  let size = 0, done = false;
  const started = Date.now();
  const pace = setInterval(() => {
    if (!limits.uploadPace(Date.now() - started, size, c.moduleBodyMs)) return;
    cut(() => { send(res, 408, TOO_SLOW, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); });
  }, Math.max(25, Math.min(1000, c.uploadGraceMs / 4, c.moduleBodyMs / 4)));
  pace.unref();
  // The body is cut off (too large, too slow, gone): the slot is given back now. Once the body has all come, the slot is held until the unpack is over.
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
      let prepared;
      try { prepared = await prepareModule(bytes, { readZip, fileBytes: max }); }
      catch (err) {
        console.error(`Adventure module for table ${route.code} could not be read: ${String(err?.message ?? err).slice(0, 200)}`);
        return send(res, 503, "This server cannot read adventure modules (it was started without a build of the game).");
      }
      if (!prepared.ok) return send(res, 422, { error: `The module was refused. ${prepared.problems.slice(0, 3).join(" ")}`, problems: prepared.problems });
      const r = tables.addModule(route.code, typeof token === "string" ? token : "", prepared, { alias: route.alias, accept: route.accept });
      send(res, r.status, r.body);
    })().catch((err) => { console.error(`Adventure module for table ${route.code} failed: ${err?.stack ?? err}`); if (!res.headersSent) send(res, 500, "The module could not be added."); else res.destroy(); })
      .finally(() => slot.release());
  });
  req.on("error", () => cut(() => res.destroy()));
  req.on("aborted", () => cut(() => {}));
  req.on("close", () => { if (!done) cut(() => {}); });
}
