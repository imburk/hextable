// A DM's model pack on the table server: the HTTP side (docs/specs/model-packs.md, Decisions 2 to 4; stage M3a, #1841). Routes, all under /modelpack/<code>:
//
//   PUT    /modelpack/<code>          the list (models.json with each file's SHA-256 in it, JSON, 256 KB at most); the DM only.   -> 200 { named, held, missing, dropped }
//   GET    /modelpack/<code>          the list and the hashes the server holds; the DM only.                                      -> 200 { manifest, held, missing, usage, limits }
//   DELETE /modelpack/<code>          the whole pack; the DM only.                                                                -> 204
//   PUT    /modelpack/<code>/<sha>    one GLB, the raw bytes; the DM only. The list must name <sha> and the bytes must hash to it. -> 201 { sha, bytes } (200 if held already)
//   GET    /modelpack/<code>/<sha>    one file, to a member allowed to see it.                                                    -> 200 the bytes
//
// Who is asking is the session token of the socket's welcome, in the X-Hextable-Token header; never in a URL. A change needs a live seat and a request
// from this site, as for table files (assets-http.js). A refusal of a change says why (422 with the sentence, 413, 409, 415...) to the DM; to anyone who is not
// the DM it is one 403 whatever the pack holds. Every refusal to READ is the one 404 of assets-http.js, the same bytes whether the table, the token, the pack,
// the hash or the permission was wrong, and the permission is worked out before the file is looked for, so a hidden file costs what a missing one costs.
//
// What a player may read (Decision 4): the files in the sheet (`sheetOf`) of that player's own view, worked out once per change of the table as `mayRead` of
// assets-http.js does. A pending member is no member (`tables.member`). The list never leaves the server but to the DM.
//
// Bodies are bounded as the pictures' are: slots, a deadline and a pace (limits.js); room is checked from Content-Length before a body is read and again as it arrives.
import { createReadStream } from "node:fs";
import { CONTENT } from "../../rules/src/content/index.js";
import { hbId } from "../../rules/src/homebrew.js";
import { MODEL_LIMITS, lintGlb, lintManifest, sheetOf } from "../../rules/src/modelpack.js";
import { CODE } from "./assets.js";
import { TOKEN_HEADER } from "./assets-http.js";
import { LIMIT_MESSAGE } from "./limits.js";
import { MODELS_FULL, SHA, namedHashes, savedRecord } from "./modelfiles.js";

export const GLB_TYPES = ["model/gltf-binary", "application/octet-stream"];
const NOT_FOUND = "Not found";
const TABLE_BUSY = "Another upload to this table is in progress. Wait for it to finish and try again.";
const TOO_SLOW = "The upload was too slow. Try again on a better connection.";
const mb = (n) => `${Math.floor(n / 1048576 * 10) / 10} MB`;
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The raw path, never decoded: an encoded slash or dot is not part of any code or hash, so it simply fails to match. Null for anything that is not
// under /modelpack, else { code, sha, bad } with code or sha null when malformed (sha undefined: the route of the whole pack).
export function modelpackRoute(rawUrl) {
  const path = String(rawUrl ?? "").split("?")[0];
  if (path !== "/modelpack" && !path.startsWith("/modelpack/")) return null;
  const m = /^\/modelpack\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  if (!m) return { code: null, sha: null, bad: true };
  const code = CODE.test(m[1]) ? m[1] : null;
  const sha = m[2] === undefined ? undefined : SHA.test(m[2]) ? m[2] : null;
  return { code, sha, bad: code === null || sha === null };
}

// The creature type of a monster id, for the order of Decision 5 (`byType`), answered from what this viewer was sent. The standard rules' monsters are known to
// everyone. A homebrew monster's block is never sent to a player (PLAYER_PACK_KINDS has no monsters), so a player's answer for one is null: the sheet
// can then never say more of a creature than the player's own browser could work out. The DM is sent the whole pack, so the DM's answer is the pack's.
export function typeOfFor(table, member) {
  const dm = member?.role === "dm";
  let homebrew = null;
  const fromPacks = (id) => {
    if (!homebrew) {
      homebrew = new Map();
      for (const p of Array.isArray(table?.packs) ? table.packs : []) for (const m of Array.isArray(p?.data?.monsters) ? p.data.monsters : []) if (typeof m?.id === "string" && typeof m.type === "string" && !homebrew.has(m.id)) homebrew.set(m.id, m.type);
    }
    return homebrew.get(id) ?? null;
  };
  return (id) => {
    if (typeof id !== "string") return null;
    if (hbId(id)) return dm ? fromPacks(id) : null;
    const m = hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : null;
    return typeof m?.type === "string" ? m.type : null;
  };
}

// The sheet of models one member is told of: from that member's own view and nothing else (tables.viewOf runs inside the table's homebrew). `view`, when it is given, is
// the state that member was just sent (tables.js builds it for the update), so the table does not build a second one; it must be that member's own and nothing wider.
export function sheetFor(tables, table, member, manifest, view = null) {
  if (!manifest) return { models: [], rigs: [], by: {}, objects: {} };
  return sheetOf(manifest, view ?? tables.viewOf(table, member), typeOfFor(table, member), { foes: member?.role === "dm" });       // held items: a player's sheet has the party's alone
}

// What index.js gives createTables (`modelHooks`): the sheet of a member from the stored list, and the record a saved table keeps. `getTables()` is the table server (made after this).
export function modelHooks(getTables, models) {
  return {
    sheet: (t, m, view) => { const list = models.manifest(t.code); return list ? sheetFor(getTables(), t, m, list, view) : null; },
    saved: (code) => savedRecord(models.manifest(code)),
  };
}

// What a member may fetch: the DM, every file the server holds; a player, the files of the sheet of their own view (each model and each shared rig).
// Worked out once per change of the table (its `seq`, its state, and the stored list), not once per request. The view is built for every member the
// first time, whether or not the table has a pack, so a table with a pack and one without cost the same to ask.
const readable = new WeakMap();          // table -> { seq, state, manifest, byMember: Map(member id -> Set of hashes) }
export function mayRead(tables, models, table, member, sha) {
  if (member.role === "dm") return true;
  const manifest = models.manifest(table.code);
  let c = readable.get(table);
  if (!c || c.seq !== (table.seq ?? 0) || c.state !== table.state || c.manifest !== manifest) readable.set(table, (c = { seq: table.seq ?? 0, state: table.state, manifest, byMember: new Map() }));
  let refs = c.byMember.get(member.id);
  if (!refs) {
    refs = new Set();
    try {
      const sheet = sheetFor(tables, table, member, manifest);
      for (const m of sheet.models) refs.add(m.ref);
      for (const r of sheet.rigs) refs.add(r);
    } catch (err) { console.error(`Model sheet for table ${table.code} failed: ${String(err?.message ?? err).slice(0, 200)}`); refs = new Set(); }       // fail closed: nothing is readable
    c.byMember.set(member.id, refs);
  }
  return refs.has(sha);
}

const send = (res, status, body, headers = {}) => {
  const json = typeof body === "string" ? JSON.stringify({ error: body }) : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }).end(json);
};

// Reads a body into one buffer, within `max` bytes, by the deadline and at the pace of limits.js. The slot is given back when the body is done, cut or dropped.
// `done(buffer)` runs once, synchronously, when it has all come.
function readBody(req, res, { limits, slot, max, tooLarge, done }) {
  const parts = [], c = limits.config, started = Date.now();
  let size = 0, over = false;
  const pace = setInterval(() => {
    if (!limits.uploadPace(Date.now() - started, size)) return;
    finish(() => { send(res, 408, TOO_SLOW, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); });
  }, Math.max(25, Math.min(1000, c.uploadGraceMs / 4, c.uploadBodyMs / 4)));
  pace.unref();
  const finish = (fn) => { if (over) return; over = true; clearInterval(pace); parts.length = 0; slot.release(); fn(); };
  req.on("data", (chunk) => {
    if (over) return;
    size += chunk.length;
    if (size > max) { finish(() => { send(res, 413, tooLarge, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); }); return; }
    parts.push(chunk);
  });
  req.on("end", () => { if (over) return; const body = Buffer.concat(parts); finish(() => done(body)); });
  req.on("error", () => finish(() => res.destroy()));
  req.on("aborted", () => finish(() => {}));
  req.on("close", () => finish(() => {}));               // dropped before the end: give the place back
}

// online(code, token): whether that seat has a live connection. Changing the pack needs one.
export function handleModelpack(req, res, route, { models, tables, limits, addr, online = () => true }) {
  const token = req.headers[TOKEN_HEADER];
  const who = route.code ? tables.member(route.code, typeof token === "string" ? token : "") : null;
  const notFound = () => send(res, 404, NOT_FOUND);
  const c = limits.config;
  // The members of the table are told their sheet if it changed (tables.js); a failure there never changes the answer already sent.
  const changed = (code) => { try { tables.modelsChanged?.(code); } catch (err) { console.error(`Models frame for table ${code} failed: ${String(err?.message ?? err).slice(0, 200)}`); } };

  if (req.method === "GET" || req.method === "HEAD") {
    if (!limits.allowAssetRead(addr)) return send(res, 429, LIMIT_MESSAGE);
    if (route.bad || !who) return notFound();
    if (route.sha === undefined) {                       // the list: the DM's, and nobody else is told there is one
      if (who.member.role !== "dm") return notFound();
      if (!online(route.code, token)) return send(res, 403, "Open the table in the game to change its models.", { connection: "close" });
      const named = models.named(route.code), held = models.held(route.code), have = new Set(held);
      return send(res, 200, {
        manifest: models.manifest(route.code), held, missing: named.filter((h) => !have.has(h)), usage: models.usage(route.code),
        limits: { file: c.modelBytes, table: c.tableModelBytes, files: c.tableModels },
      });
    }
    // The permission first, then the file: a file the player may not have costs what a file that is not there costs.
    const allowed = mayRead(tables, models, who.table, who.member, route.sha);
    const found = models.pathOf(route.code, route.sha);
    if (!allowed || !found) return notFound();
    res.writeHead(200, {
      "content-type": "model/gltf-binary", "content-length": found.bytes, "x-content-type-options": "nosniff", "content-disposition": "attachment; filename=\"model.glb\"",
      "cache-control": "private, max-age=31536000, immutable", "cross-origin-resource-policy": "same-origin",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    if (req.method === "HEAD") return res.end();
    return void createReadStream(found.path).on("error", () => res.destroy()).pipe(res);
  }

  // Changing the pack: the DM of this table, from this site.
  if (req.method !== "PUT" && req.method !== "DELETE") return send(res, 405, "Method not allowed.", { allow: "GET, HEAD, PUT, DELETE" });
  if (req.headers.origin !== undefined) {
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* "null" and the like */ }
    if (from === null || from !== req.headers.host) return send(res, 403, "Forbidden", { connection: "close" });
  }
  if (route.bad || !who || who.member.role !== "dm") return send(res, 403, "Only the DM of this table can change its models.", { connection: "close" });
  if (!online(route.code, token)) return send(res, 403, "Open the table in the game to change its models.", { connection: "close" });
  if (!limits.allowModelUpload(addr)) return send(res, 429, LIMIT_MESSAGE, { connection: "close" });
  const code = route.code;

  if (req.method === "DELETE") {
    if (route.sha !== undefined) return notFound();
    if (!models.remove(code)) return notFound();
    res.writeHead(204, { "cache-control": "no-store" }).end();
    return changed(code);
  }

  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  const declared = req.headers["content-length"] === undefined ? NaN : Number(req.headers["content-length"]);

  // ----- the list -----
  if (route.sha === undefined) {
    if (type !== "application/json") return send(res, 415, "Send the list as JSON (application/json).", { connection: "close" });
    const max = MODEL_LIMITS.manifestBytes, tooLarge = `The list can be at most ${mb(max)}.`;
    if (Number.isFinite(declared) && declared > max) return send(res, 413, tooLarge, { connection: "close" });
    const slot = limits.uploadSlot(addr, code);
    if (slot.refused) return send(res, 429, slot.refused === "table" ? TABLE_BUSY : LIMIT_MESSAGE, { connection: "close" });
    return readBody(req, res, { limits, slot, max, tooLarge, done(body) {
      let parsed;
      try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); } catch { return send(res, 422, { error: "The list was refused. It is not JSON.", problems: ["It is not JSON."] }); }
      const lint = lintManifest(parsed);
      if (!lint.ok) return send(res, 422, { error: `The list was refused. ${lint.problems.slice(0, 3).join(" ")}`, problems: lint.problems });
      const r = models.putManifest(code, parsed);
      if (!r.ok) return send(res, r.status, r.error);
      const named = models.named(code), held = models.held(code), have = new Set(held);
      send(res, 200, { named: named.length, held, missing: named.filter((h) => !have.has(h)), dropped: r.dropped });
      changed(code);
    } });
  }

  // ----- one file -----
  const sha = route.sha;
  if (!GLB_TYPES.includes(type)) return send(res, 415, "Send the model as its GLB file (model/gltf-binary).", { connection: "close" });
  if (!namedHashes(models.manifest(code)).has(sha)) return send(res, 409, "The pack's list does not name that file. Send the list first.", { connection: "close" });
  if (models.has(code, sha)) return send(res, 200, { sha, held: true }, { connection: "close" });         // nothing to read: the file is here
  const room = models.room(code);
  const full = room.reason === "server" ? [507, MODELS_FULL] : [413, room.reason === "files" ? `A table can keep at most ${c.tableModels} model files.` : "This table has no room left for model files."];
  const tooLarge = `A model file can be at most ${mb(c.modelBytes)}.`;
  if (room.bytes <= 0) return send(res, full[0], full[1], { connection: "close" });
  if (Number.isFinite(declared) && declared > c.modelBytes) return send(res, 413, tooLarge, { connection: "close" });
  if (Number.isFinite(declared) && declared > room.bytes) return send(res, full[0], full[1], { connection: "close" });
  const slot = limits.uploadSlot(addr, code);
  if (slot.refused) return send(res, 429, slot.refused === "table" ? TABLE_BUSY : LIMIT_MESSAGE, { connection: "close" });
  const lint = (bytes) => { const r = lintGlb(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), { glbBytes: c.modelBytes }); return r.ok ? null : r.problems; };
  readBody(req, res, { limits, slot, max: Math.min(c.modelBytes, room.bytes), tooLarge: room.bytes < c.modelBytes ? full[1] : tooLarge, done(body) {
    const r = models.putFile(code, sha, body, { lint });
    if (!r.ok) return send(res, r.status, r.problems ? { error: r.error, problems: r.problems } : r.error);
    send(res, r.held ? 200 : 201, { sha, bytes: r.bytes, ...(r.held && { held: true }) });
  } });
}
