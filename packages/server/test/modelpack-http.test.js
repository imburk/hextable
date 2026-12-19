// A DM's model pack on the table server (#1841; docs/specs/model-packs.md, Decisions 2 to 4): the store, the routes, the limits, the archive and the backup.
// The store is tested directly; the routes against the real server. What a player may read, per creature, is twin-modelpack.test.js's.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runBackup } from "../src/backup.js";
import { createLimits, limitsFromEnv } from "../src/limits.js";
import { createModelFiles, namedHashes } from "../src/modelfiles.js";
import { modelpackRoute } from "../src/modelpack-http.js";
import { createStore } from "../src/store.js";
import { startServer, stopAll } from "./helpers.js";
import { BARBARIAN, BLOB, KNIGHT, MAGE, RIG, ROGUE, lyingTotal, makePack, sha256, truncated, withTrailing, withUri, wrongVersion } from "./modelpack-fixtures.js";

const temp = [];
after(() => { for (const d of temp) rmSync(d, { recursive: true, force: true }); });
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), "hextable-models-")); temp.push(d); return d; };
const PACK = makePack({ models: { wolf: { bytes: KNIGHT, ids: ["wolf"] }, goblin: { bytes: BARBARIAN, ids: ["goblin-warrior"], rig: "r1" } }, rigs: { r1: RIG } });
const WOLF = PACK.shaOf.wolf, GOBLIN = PACK.shaOf.goblin, RIGSHA = PACK.shaOf["rig:r1"];
const NOBODY = "f".repeat(64);
// A pack with a model for a creature the starter valley does not have, so a player's view names no creature with it.
const OWL = makePack({ models: { wolf: { bytes: KNIGHT, ids: ["wolf"] }, owl: { bytes: ROGUE, ids: ["owlbear"] } } });

// ---------- the routes are matched on the raw path ----------
test("routes are matched on the raw path: dots, encoded slashes, short and upper-case hashes match no file", () => {
  assert.deepEqual(modelpackRoute(`/modelpack/ABCDEF/${WOLF}`), { code: "ABCDEF", sha: WOLF, bad: false });
  assert.deepEqual(modelpackRoute("/modelpack/ABCDEF?x=1"), { code: "ABCDEF", sha: undefined, bad: false });
  assert.equal(modelpackRoute("/models/ABCDEF"), null);
  assert.equal(modelpackRoute("/modelpackx/ABCDEF"), null);
  for (const p of ["/modelpack", "/modelpack/", "/modelpack/../data/x", `/modelpack/ABCDEF/..%2F..%2F${WOLF}`, "/modelpack/%2Fetc%2Fpasswd", "/modelpack//etc/passwd", `/modelpack/ABCDEF/${WOLF}/..`,
    "/modelpack/ABCDEF/", `/modelpack/ABCDEF/${WOLF.toUpperCase()}`, `/modelpack/ABCDEF/${WOLF.slice(1)}`, `/modelpack/ABCDEF/${WOLF}.glb`, `/modelpack/abcdef/${WOLF}`, `/modelpack/ABCDE0/${WOLF}`, `/modelpack/ABCDEF/%36${WOLF.slice(1)}`])
    assert.equal(modelpackRoute(p).bad, true, p);
});

// ---------- the store ----------
test("the store: a file only if the list names it and the bytes hash to its name; a new list drops the files it no longer names", () => {
  const dir = tempDir();
  const m = createModelFiles({ dir });
  assert.equal(m.putFile("ABCDEF", WOLF, KNIGHT).status, 409, "no list yet");
  assert.equal(m.manifest("ABCDEF"), null);
  assert.ok(m.putManifest("ABCDEF", PACK.manifest).ok);
  assert.equal(m.putFile("ABCDEF", NOBODY, KNIGHT).status, 409, "a hash the list does not name");
  assert.equal(m.putFile("ABCDEF", WOLF, BARBARIAN).status, 422, "bytes that are not the named file's");
  assert.equal(m.putFile("ABCDEF", WOLF, Buffer.alloc(0)).status, 400);
  const bad = m.putFile("ABCDEF", WOLF, KNIGHT, { lint: () => ["No."] });
  assert.equal(bad.status, 422); assert.deepEqual(bad.problems, ["No."]);
  assert.deepEqual(readdirSync(join(dir, "ABCDEF.models")), ["manifest.json"], "a refusal stores nothing, not even a .tmp");
  assert.ok(m.putFile("ABCDEF", WOLF, KNIGHT).ok);
  assert.ok(m.putFile("ABCDEF", GOBLIN, BARBARIAN).ok); assert.ok(m.putFile("ABCDEF", RIGSHA, RIG).ok);
  assert.deepEqual(m.held("ABCDEF"), [WOLF, GOBLIN, RIGSHA].sort());
  assert.equal(m.usage("ABCDEF").bytes, KNIGHT.length + BARBARIAN.length + RIG.length);
  assert.equal(m.totalUsage().bytes, m.usage("ABCDEF").bytes);
  // A new list that names only the wolf: the goblin and the rig are removed from the disk and the count.
  const next = makePack({ models: { wolf: { bytes: KNIGHT, ids: ["wolf"] } } });
  const before = m.manifest("ABCDEF");
  assert.deepEqual(m.putManifest("ABCDEF", next.manifest), { ok: true, dropped: 2 });
  assert.notEqual(m.manifest("ABCDEF"), before, "a new object, so a reader that kept the old list sees it changed");
  assert.deepEqual(m.held("ABCDEF"), [WOLF]);
  assert.deepEqual(readdirSync(join(dir, "ABCDEF.models")).sort(), ["manifest.json", `${WOLF}.glb`].sort());
  assert.equal(m.totalUsage().bytes, KNIGHT.length);
  // Paths come from nowhere else.
  for (const code of ["../x", "ABCDE", "abcdef", "/etc", "ABC/EF", "ABCDE0"]) { assert.equal(m.putManifest(code, PACK.manifest).ok, false, code); assert.equal(m.pathOf(code, WOLF), null); }
  for (const sha of ["../ABCDEF.models/manifest.json", WOLF.toUpperCase(), `${WOLF}/..`, "x", `${WOLF}.glb`]) assert.equal(m.pathOf("ABCDEF", sha), null, sha);
  assert.equal(m.pathOf("ABCDEF", WOLF).path, join(dir, "ABCDEF.models", `${WOLF}.glb`));
  assert.ok(m.remove("ABCDEF")); assert.ok(!existsSync(join(dir, "ABCDEF.models"))); assert.equal(m.totalUsage().bytes, 0); assert.equal(m.remove("ABCDEF"), false);
});

test("the store: its limits (a file, a table's bytes and files, the server's total) and a failed write leaves nothing", () => {
  const dir = tempDir();
  const big = makePack({ models: { a: { bytes: KNIGHT }, b: { bytes: BARBARIAN }, c: { bytes: ROGUE }, d: { bytes: MAGE } } });
  const [A, B, C, D] = ["a", "b", "c", "d"].map((k) => big.shaOf[k]);
  const m = createModelFiles({ dir, limits: { modelBytes: 400_000, tableModelBytes: KNIGHT.length + BARBARIAN.length + 10, tableModels: 3, totalModelBytes: 10 * 1024 * 1024 } });
  m.putManifest("ABCDEF", big.manifest);
  const sizes = [KNIGHT, BARBARIAN, ROGUE, MAGE].map((b) => b.length);
  assert.ok(Math.max(...sizes) > 400_000 || sizes.every((s) => s < 400_000), "the fixtures are what the test thinks");
  assert.ok(m.putFile("ABCDEF", A, KNIGHT).ok);
  assert.ok(m.putFile("ABCDEF", B, BARBARIAN).ok);
  const r = m.putFile("ABCDEF", C, ROGUE);
  assert.equal(r.status, 413, "the table's bytes");
  assert.deepEqual(m.room("ABCDEF").bytes < ROGUE.length, true);
  // The count.
  const two = createModelFiles({ dir: tempDir(), limits: { tableModels: 1 } });
  two.putManifest("ABCDEF", big.manifest);
  assert.ok(two.putFile("ABCDEF", A, KNIGHT).ok);
  assert.equal(two.putFile("ABCDEF", B, BARBARIAN).status, 413);
  assert.equal(two.room("ABCDEF").files, 0);
  // The server's total: counted across tables, and given back when a table goes.
  const one = createModelFiles({ dir: tempDir(), limits: { totalModelBytes: KNIGHT.length + 10 } });
  one.putManifest("ABCDEF", big.manifest); one.putManifest("GHJKMN", big.manifest);
  assert.ok(one.putFile("ABCDEF", A, KNIGHT).ok);
  assert.equal(one.putFile("GHJKMN", A, KNIGHT).status, 507);
  assert.equal(one.room("GHJKMN").reason, "server");
  one.remove("ABCDEF");
  assert.ok(one.putFile("GHJKMN", A, KNIGHT).ok);
  // A file over the file limit.
  const tiny = createModelFiles({ dir: tempDir(), limits: { modelBytes: 1000 } });
  tiny.putManifest("ABCDEF", big.manifest);
  assert.equal(tiny.putFile("ABCDEF", A, KNIGHT).status, 413);
  // A write that fails (the disk is full): nothing half-written stays, the count is not moved.
  const d2 = tempDir();
  const full = createModelFiles({ dir: d2, writeFile: (p, b) => { if (String(p).endsWith(".glb.tmp")) { writeFileSync(p, b.subarray(0, 10)); throw Object.assign(new Error("no space"), { code: "ENOSPC" }); } writeFileSync(p, b); } });
  full.putManifest("ABCDEF", big.manifest);
  assert.equal(full.putFile("ABCDEF", A, KNIGHT).status, 507);
  assert.deepEqual(readdirSync(join(d2, "ABCDEF.models")), ["manifest.json"]);
  assert.equal(full.totalUsage().bytes, 0); assert.equal(full.held("ABCDEF").length, 0);
});

test("at start the store clears what a crash left: a .tmp, a file the list does not name, strangers, a list that does not pass; and counts the rest", () => {
  const dir = tempDir();
  const first = createModelFiles({ dir });
  first.putManifest("ABCDEF", PACK.manifest); first.putFile("ABCDEF", WOLF, KNIGHT);
  const d = join(dir, "ABCDEF.models");
  writeFileSync(join(d, `${GOBLIN}.glb.tmp`), "half"); writeFileSync(join(d, "notes.txt"), "x"); writeFileSync(join(d, `${NOBODY}.glb`), "unnamed");
  mkdirSync(join(d, "sub")); writeFileSync(join(d, "sub", "x"), "x");
  // A table whose list is damaged, and one that holds only a stray file.
  mkdirSync(join(dir, "GHJKMN.models")); writeFileSync(join(dir, "GHJKMN.models", "manifest.json"), "{ not json"); writeFileSync(join(dir, "GHJKMN.models", `${WOLF}.glb`), KNIGHT);
  mkdirSync(join(dir, "PQRSTV.models")); writeFileSync(join(dir, "PQRSTV.models", `${WOLF}.glb`), KNIGHT);
  const bad = structuredClone(PACK.manifest); bad.models.wolf.file = "../x"; mkdirSync(join(dir, "WXYZ23.models")); writeFileSync(join(dir, "WXYZ23.models", "manifest.json"), JSON.stringify(bad));
  // Not ours: neither is touched.
  mkdirSync(join(dir, "assets")); writeFileSync(join(dir, "ABCDEF.json"), "{}");
  const again = createModelFiles({ dir });
  assert.deepEqual(readdirSync(d).sort(), ["manifest.json", `${WOLF}.glb`].sort(), "only the list and the file it names");
  for (const c of ["GHJKMN", "PQRSTV", "WXYZ23"]) assert.ok(!existsSync(join(dir, `${c}.models`)), `${c} had nothing worth keeping`);
  assert.deepEqual(again.codes(), ["ABCDEF"]);
  assert.equal(again.totalUsage().bytes, KNIGHT.length);
  assert.deepEqual(again.held("ABCDEF"), [WOLF]);
  assert.ok(existsSync(join(dir, "ABCDEF.json")) && existsSync(join(dir, "assets")));
  assert.deepEqual([...namedHashes(again.manifest("ABCDEF"))].sort(), [WOLF, GOBLIN, RIGSHA].sort());
});

test("archiving a table takes its model files with it, and the counts follow (store.js moves every <code>.*)", () => {
  const dir = tempDir();
  const m = createModelFiles({ dir });
  m.putManifest("ABCDEF", PACK.manifest); m.putFile("ABCDEF", WOLF, KNIGHT);
  writeFileSync(join(dir, "ABCDEF.json"), "{}");
  const store = createStore({ dir, log: () => {} });
  m.release("ABCDEF");
  assert.ok(store.archive("ABCDEF"));
  assert.ok(!existsSync(join(dir, "ABCDEF.models")) && existsSync(join(dir, "archive", "ABCDEF", "ABCDEF.models", `${WOLF}.glb`)));
  assert.equal(m.totalUsage().bytes, 0);
  assert.ok(store.restore("ABCDEF"));
  m.adopt("ABCDEF");
  assert.deepEqual(m.held("ABCDEF"), [WOLF]);
  assert.equal(m.totalUsage().bytes, KNIGHT.length);
});

test("a backup keeps the list and leaves the model files out, in the data and in the archive", async () => {
  const data = tempDir(), out = tempDir(), keepDir = join(out, "b");
  const m = createModelFiles({ dir: data });
  m.putManifest("ABCDEF", PACK.manifest); m.putFile("ABCDEF", WOLF, KNIGHT);
  writeFileSync(join(data, "ABCDEF.json"), "{}");
  mkdirSync(join(data, "archive", "GHJKMN", "GHJKMN.models"), { recursive: true });
  writeFileSync(join(data, "archive", "GHJKMN", "GHJKMN.json"), "{}"); writeFileSync(join(data, "archive", "GHJKMN", "GHJKMN.models", "manifest.json"), "{}"); writeFileSync(join(data, "archive", "GHJKMN", "GHJKMN.models", `${WOLF}.glb`), KNIGHT);
  const r = await runBackup({ dataDir: data, backupDir: keepDir, archive: "yes" });
  assert.ok(r.ok, r.error);
  const copy = join(keepDir, r.name);
  assert.ok(existsSync(join(copy, "ABCDEF.models", "manifest.json")), "the list is copied");
  assert.deepEqual(readdirSync(join(copy, "ABCDEF.models")), ["manifest.json"], "and no GLB");
  assert.deepEqual(readdirSync(join(copy, "archive", "GHJKMN", "GHJKMN.models")), ["manifest.json"]);
  assert.ok(existsSync(join(copy, "ABCDEF.json")));
  assert.ok(r.bytes < KNIGHT.length, "the bytes counted are not the model files'");
});

test("the limits have their LIMIT_* names and the spec's numbers", () => {
  const d = limitsFromEnv({});
  assert.deepEqual([d.modelBytes, d.tableModelBytes, d.tableModels, d.totalModelBytes, d.modelUploads, d.modelUploadWindowMs], [4 * 1048576, 128 * 1048576, 450, 1073741824, 300, 3600000]);
  const e = limitsFromEnv({ LIMIT_MODEL_BYTES: "10", LIMIT_TABLE_MODEL_BYTES: "20", LIMIT_TABLE_MODELS: "3", LIMIT_MODELS_TOTAL_BYTES: "40", LIMIT_MODEL_UPLOADS: "2", LIMIT_MODEL_UPLOAD_WINDOW_MS: "50" });
  assert.deepEqual([e.modelBytes, e.tableModelBytes, e.tableModels, e.totalModelBytes, e.modelUploads, e.modelUploadWindowMs], [10, 20, 3, 40, 2, 50]);
  let t = 0;
  const l = createLimits({ modelUploads: 2, modelUploadWindowMs: 1000 }, () => t);
  assert.deepEqual([l.allowModelUpload("a"), l.allowModelUpload("a"), l.allowModelUpload("a"), l.allowModelUpload("b")], [true, true, false, true], "per address");
  assert.equal(l.allowUpload("a"), true, "the pictures' budget is another");
  t = 1500; assert.equal(l.allowModelUpload("a"), true, "and the window passes");
});

// ---------- against the real server ----------
async function start(env = {}) { const s = await startServer({ env }); return { port: s.port, data: s.data, stop: s.stop }; }
after(stopAll);
const until = async (fn, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); } throw new Error("timed out"); };
function open(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [];
    ws.onmessage = (ev) => got.push(JSON.parse(ev.data));
    ws.onopen = () => resolve({ ws, got, send: (m) => ws.send(JSON.stringify(m)) });
    ws.onerror = () => reject(new Error("socket error"));
  });
}
async function table(port) {
  const dm = await open(port);
  dm.send({ t: "host", name: "Dana" });
  const w = await until(() => dm.got.find((m) => m.t === "welcome"));
  Object.assign(dm, { id: w.userId, token: w.token, code: w.code });
  const players = [];
  for (const name of ["Pat", "Sam"]) {
    const p = await open(port);
    p.send({ t: "join", code: dm.code, name });
    const pw = await until(() => p.got.find((m) => m.t === "welcome"));
    Object.assign(p, { id: pw.userId, token: pw.token });
    dm.send({ t: "approve", userId: p.id, ok: true });
    await until(() => p.got.some((m) => m.t === "update"));
    players.push(p);
  }
  return { dm, pat: players[0], sam: players[1], code: dm.code };
}
const url = (port, path) => `http://localhost:${port}${path}`;
const call = (port, path, token, init = {}) => fetch(url(port, path), { ...init, headers: { ...(token && { "x-hextable-token": token }), ...init.headers } });
const putList = (port, code, token, body = PACK.manifest, extra = {}) => call(port, `/modelpack/${code}`, token, { method: "PUT", body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...extra } });
const putFile = (port, code, sha, token, body, type = "model/gltf-binary", extra = {}) => call(port, `/modelpack/${code}/${sha}`, token, { method: "PUT", body, headers: { "content-type": type, ...extra } });
const raw = (port, path, headers = {}) => new Promise((resolve, reject) => {
  const req = request({ port, path, headers }, (res) => { const parts = []; res.on("data", (d) => parts.push(d)); res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts).toString() })); });
  req.on("error", reject); req.end();
});
const settle = async (res) => ({ status: res.status, body: await res.text() });

test("the DM puts the list and the files, reads them back, and a player and a stranger can do none of it", async () => {
  const { port, data } = await start();
  const { dm, pat, code } = await table(port);
  // Nobody but the DM changes anything; everyone else gets the one 403, whether or not a pack is there.
  const refusal = await settle(await putList(port, code, pat.token));
  assert.equal(refusal.status, 403);
  for (const t of [undefined, randomBytes(24).toString("base64url")]) assert.deepEqual(await settle(await putList(port, code, t)), refusal);
  assert.deepEqual(await settle(await putFile(port, code, WOLF, pat.token, KNIGHT)), refusal);
  assert.equal((await putList(port, "ZZZZZZ", dm.token)).status, 403, "a DM's token is for their own table");
  assert.equal((await putList(port, code, dm.token, PACK.manifest, { origin: "https://evil.example" })).status, 403, "a page on another site cannot send with someone's token");
  assert.equal((await call(port, `/modelpack/${code}`, pat.token, { method: "DELETE" })).status, 403);
  assert.equal((await call(port, `/modelpack/${code}`, dm.token, { method: "POST" })).status, 405);
  // The list.
  const ok = await putList(port, code, dm.token);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { named: 3, held: [], missing: [WOLF, GOBLIN, RIGSHA].sort(), dropped: 0 });
  // The files.
  const up = await putFile(port, code, WOLF, dm.token, KNIGHT);
  assert.equal(up.status, 201); assert.deepEqual(await up.json(), { sha: WOLF, bytes: KNIGHT.length });
  const again = await putFile(port, code, WOLF, dm.token, KNIGHT);
  assert.equal(again.status, 200); assert.equal((await again.json()).held, true);
  assert.equal((await putFile(port, code, GOBLIN, dm.token, BARBARIAN, "application/octet-stream")).status, 201, "octet-stream is taken too");
  assert.equal((await putFile(port, code, RIGSHA, dm.token, RIG)).status, 201);
  const list = await (await call(port, `/modelpack/${code}`, dm.token)).json();
  assert.deepEqual(list.held, [WOLF, GOBLIN, RIGSHA].sort()); assert.deepEqual(list.missing, []);
  assert.deepEqual(list.manifest, PACK.manifest);
  assert.equal(list.limits.table, 128 * 1048576);
  // The DM reads a file back, with the headers that keep it a file and nothing else.
  const got = await call(port, `/modelpack/${code}/${WOLF}`, dm.token);
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), KNIGHT);
  assert.equal(got.headers.get("content-type"), "model/gltf-binary");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.equal(got.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(got.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.match(got.headers.get("content-security-policy"), /default-src 'none'.*sandbox/);
  assert.equal(got.headers.get("content-length"), String(KNIGHT.length));
  assert.equal((await call(port, `/modelpack/${code}/${WOLF}`, dm.token, { method: "HEAD" })).status, 200);
  // On the disk beside the table, nowhere else.
  assert.deepEqual(readdirSync(join(data, `${code}.models`)).sort(), ["manifest.json", `${WOLF}.glb`, `${GOBLIN}.glb`, `${RIGSHA}.glb`].sort());
  assert.equal(readFileSync(join(data, `${code}.models`, `${WOLF}.glb`)).equals(KNIGHT), true);
  // A new list that names fewer: the files it no longer names go.
  const less = makePack({ models: { wolf: { bytes: KNIGHT, ids: ["wolf"] } } });
  assert.equal((await (await putList(port, code, dm.token, less.manifest)).json()).dropped, 2);
  assert.deepEqual(readdirSync(join(data, `${code}.models`)).sort(), ["manifest.json", `${WOLF}.glb`].sort());
  assert.equal((await call(port, `/modelpack/${code}/${GOBLIN}`, dm.token)).status, 404);
  // Delete: the DM only, and the whole pack.
  assert.equal((await call(port, `/modelpack/${code}/${WOLF}`, dm.token, { method: "DELETE" })).status, 404, "a file alone is not deleted");
  assert.equal((await call(port, `/modelpack/${code}`, dm.token, { method: "DELETE" })).status, 204);
  assert.ok(!existsSync(join(data, `${code}.models`)));
  assert.equal((await call(port, `/modelpack/${code}`, dm.token, { method: "DELETE" })).status, 404);
  assert.equal((await call(port, `/modelpack/${code}/${WOLF}`, dm.token)).status, 404);
  for (const c of [dm, pat]) c.ws.close();
});

test("a refusal stores nothing, says why in a sentence (422), and checks the name, the list and the bytes", async () => {
  const { port, data } = await start();
  const { dm, code } = await table(port);
  const held = async () => (await (await call(port, `/modelpack/${code}`, dm.token)).json()).held;
  // No list yet, or a list that does not name the file: told so, and nothing is read.
  assert.equal((await putFile(port, code, WOLF, dm.token, KNIGHT)).status, 409);
  assert.equal((await putList(port, code, dm.token)).status, 200);
  assert.equal((await putFile(port, code, NOBODY, dm.token, KNIGHT)).status, 409);
  const wrong = await putFile(port, code, WOLF, dm.token, BARBARIAN);
  assert.equal(wrong.status, 422); assert.match((await wrong.json()).error, /SHA-256/);
  // Hostile files named by their own hash in a list that names them: each is refused by the linter.
  const hostile = { truncated: truncated(KNIGHT), lying: lyingTotal(KNIGHT), version: wrongVersion(KNIGHT), trailing: withTrailing(KNIGHT), uri: withUri(KNIGHT), blob: BLOB, garbage: Buffer.from("not a model at all, just text"), html: Buffer.from("<html><script>alert(1)</script></html>") };
  const evil = makePack({ models: Object.fromEntries(Object.entries(hostile).map(([k, b]) => [k, { bytes: b, ids: [k] }])) });
  assert.equal((await putList(port, code, dm.token, evil.manifest)).status, 200);
  for (const [k, b] of Object.entries(hostile)) {
    const r = await putFile(port, code, evil.shaOf[k], dm.token, b);
    assert.equal(r.status, 422, k);
    const body = await r.json();
    assert.match(body.error, /^The model was refused\. /, k); assert.ok(body.problems.length >= 1, k);
  }
  assert.deepEqual(await held(), [], "none was stored");
  assert.deepEqual(readdirSync(join(data, `${code}.models`)), ["manifest.json"]);
  assert.equal((await putFile(port, code, evil.shaOf.garbage, dm.token, hostile.garbage, "text/html")).status, 415);
  // The list: not JSON, not a list, a key it does not use, a name that escapes, too big, wrong type. Each stores nothing and leaves the old list.
  const stored = JSON.stringify((await (await call(port, `/modelpack/${code}`, dm.token)).json()).manifest);
  const cases = { notJson: "{ nope", array: "[]", binary: Buffer.from([0xff, 0xfe, 0x00]), extraKey: JSON.stringify({ ...PACK.manifest, evil: 1 }),
    proto: '{"__proto__":{"x":1},"format":"hextable-models","v":1}', file: JSON.stringify({ ...PACK.manifest, models: { x: { file: "../../x.glb" } } }) };
  for (const [k, body] of Object.entries(cases)) {
    const r = await putList(port, code, dm.token, body);
    assert.equal(r.status, 422, `${k}: ${r.status}`);
    const j = await r.json(); assert.match(j.error, /^The list was refused\./, k); assert.ok(j.problems.length >= 1);
  }
  assert.equal(JSON.stringify((await (await call(port, `/modelpack/${code}`, dm.token)).json()).manifest), stored, "the old list stands");
  assert.equal((await putList(port, code, dm.token, JSON.stringify(PACK.manifest), { "content-type": "text/plain" })).status, 415);
  assert.equal((await putList(port, code, dm.token, "x".repeat(256 * 1024 + 1))).status, 413, "a list is at most 256 KB, by its declared length");
  dm.ws.close();
});

test("limits: a file over its size is refused before the body is read; a table's bytes and files; uploads per address; one at a time per table", async () => {
  const sizeLimit = 500_000;
  const { port } = await start({ LIMIT_MODEL_BYTES: String(sizeLimit), LIMIT_TABLE_MODELS: "1", LIMIT_MODEL_UPLOADS: "20" });
  const { dm, code } = await table(port);
  const mini = makePack({ models: { a: { bytes: KNIGHT }, b: { bytes: MAGE } } });
  assert.ok(mini.files.size === 2 && [...mini.files.values()].every((b) => b.length <= sizeLimit), "fixtures are small enough");
  assert.equal((await putList(port, code, dm.token, mini.manifest)).status, 200);
  // Over the size limit by its declared length: refused with a sentence and nothing stored.
  const bigBytes = Buffer.concat([KNIGHT, Buffer.alloc(sizeLimit)]);
  const big = makePack({ models: { big: { bytes: bigBytes } } });
  assert.equal((await putList(port, code, dm.token, { ...mini.manifest, models: { ...mini.manifest.models, ...big.manifest.models } })).status, 200);
  const r = await putFile(port, code, big.shaOf.big, dm.token, bigBytes);
  assert.equal(r.status, 413); assert.match((await r.json()).error, /at most/);
  // Streamed with no length: cut when it passes the limit.
  const streamed = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(bigBytes)); c.close(); } });
  const s = await fetch(url(port, `/modelpack/${code}/${big.shaOf.big}`), { method: "PUT", headers: { "content-type": "model/gltf-binary", "x-hextable-token": dm.token }, body: streamed, duplex: "half" }).catch((e) => e);
  assert.ok(s instanceof Error || s.status === 413, `got ${s.status}`);
  const [one, two] = Object.keys(mini.manifest.models).map((k) => mini.shaOf[k]);
  assert.equal((await putFile(port, code, one, dm.token, mini.files.get(one))).status, 201);
  const full = await putFile(port, code, two, dm.token, mini.files.get(two));
  assert.equal(full.status, 413); assert.match((await full.json()).error, /at most 1 model/, "the table's count");
  dm.ws.close();
  // Uploads per address.
  const lim = await start({ LIMIT_MODEL_UPLOADS: "2" });
  const t2 = await table(lim.port);
  assert.equal((await putList(lim.port, t2.code, t2.dm.token)).status, 200);
  assert.equal((await putFile(lim.port, t2.code, WOLF, t2.dm.token, KNIGHT)).status, 201);
  assert.equal((await putFile(lim.port, t2.code, GOBLIN, t2.dm.token, BARBARIAN)).status, 429);
  assert.equal((await call(lim.port, `/modelpack/${t2.code}`, t2.dm.token)).status, 200, "reading the list is not counted against it");
  t2.dm.ws.close();
});

test("a body too slow is cut off (408) and gives its place back; two at once to one table, a third is told to wait", async () => {
  const { port } = await start({ LIMIT_UPLOAD_BODY_MS: "1500", LIMIT_UPLOAD_GRACE_MS: "400", LIMIT_TABLE_UPLOADS_AT_ONCE: "2" });
  const { dm, code } = await table(port);
  await putList(port, code, dm.token);
  // Two bodies held open, each sending its first bytes and no more.
  const hold = (sha) => new Promise((resolve) => {
    const req = request({ port, path: `/modelpack/${code}/${sha}`, method: "PUT", headers: { "content-type": "model/gltf-binary", "content-length": String(KNIGHT.length), "x-hextable-token": dm.token } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", () => resolve("closed"));
    req.write(KNIGHT.subarray(0, 100));
    hold.reqs.push(req);
  });
  hold.reqs = [];
  const a = hold(WOLF), b = hold(GOBLIN);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await putFile(port, code, RIGSHA, dm.token, RIG)).status, 429, "a third at once");
  assert.equal(await a, 408); assert.equal(await b, 408);
  assert.equal((await putFile(port, code, RIGSHA, dm.token, RIG)).status, 201, "the places are free again");
  for (const r of hold.reqs) r.destroy();
  dm.ws.close();
});

test("every refusal to read is the one 404: no token, a guessed token, another table, a player still at the door, a path trick, a made-up hash", async () => {
  const { port, data } = await start();
  const { dm, pat, code } = await table(port);
  await putList(port, code, dm.token, OWL.manifest); await putFile(port, code, OWL.shaOf.owl, dm.token, ROGUE);
  const missing = await call(port, `/modelpack/${code}/${NOBODY}`, dm.token);
  const refusal = { status: missing.status, body: await missing.text() };
  assert.equal(refusal.status, 404);
  const headersOf = async (path, token) => { const r = await call(port, path, token); await r.arrayBuffer(); return JSON.stringify([...r.headers].filter(([k]) => k !== "date")); };
  const missingHeaders = await headersOf(`/modelpack/${code}/${NOBODY}`, dm.token);
  const same = async (path, token, why) => { const r = await call(port, path, token); assert.deepEqual({ status: r.status, body: await r.text() }, refusal, why); assert.equal(await headersOf(path, token), missingHeaders, `${why}: headers`); };
  const path = `/modelpack/${code}/${OWL.shaOf.owl}`;
  const other = await table(port);
  await same(path, undefined, "no token");
  await same(path, randomBytes(24).toString("base64url"), "a guessed token");
  await same(path, other.dm.token, "the DM of another table");
  await same(path, other.pat.token, "a player of another table");
  const waiting = await open(port);
  waiting.send({ t: "join", code, name: "Kim" });
  const ww = await until(() => waiting.got.find((m) => m.t === "welcome"));
  await same(path, ww.token, "a player still waiting at the door");
  await same(path, pat.token, "a player whose view names no creature with that model");
  await same(`/modelpack/${code}`, pat.token, "a player asking for the list");
  await same(`/modelpack/${code}`, undefined, "a stranger asking for the list");
  await same(`/modelpack/ZZZZZZ/${OWL.shaOf.owl}`, dm.token, "no such table");
  await same(`/modelpack/${code.toLowerCase()}/${OWL.shaOf.owl}`, dm.token, "a code in lower case");
  for (const p of [`/modelpack/${code}/${"A".repeat(64)}`, `/modelpack/${code}/nope`, `/modelpack/${code}/${OWL.shaOf.owl}.glb`, `/modelpack/${code}/${OWL.shaOf.owl}x`, `/modelpack/${code}/${OWL.shaOf.owl.slice(2)}`]) await same(p, dm.token, p);
  writeFileSync(join(data, "secret.txt"), "TOP SECRET");
  for (const p of ["/modelpack/../secret.txt", `/modelpack/${code}/..%2F..%2Fsecret.txt`, `/modelpack/${code}/%2E%2E%2F%2E%2E%2Fsecret.txt`, "/modelpack/%2Fetc%2Fpasswd", "/modelpack//etc/passwd", `/modelpack/${code}/${OWL.shaOf.owl}/../../../secret.txt`,
    `/modelpack/${code}/..`, `/modelpack/..%2F${code}/${OWL.shaOf.owl}`, `/modelpack/${code}/C:\\secret.txt`, `/modelpack/${code}.models/manifest.json`]) {
    const r = await raw(port, p, { "x-hextable-token": dm.token });
    assert.deepEqual(r, refusal, p);
  }
  assert.ok(!(await raw(port, "/../secret.txt")).body.includes("TOP SECRET"));
  // The pack's files are not in any other route: not under /assets, not as a static file.
  assert.equal((await call(port, `/${code}.models/${OWL.shaOf.owl}.glb`, dm.token)).status, 404);
  assert.equal((await call(port, `/assets/${code}/${OWL.shaOf.owl}`, dm.token)).status, 404);
  waiting.ws.close();
  for (const c of [dm, pat, other.dm, other.pat]) c.ws.close();
});

test("reads are limited per address, with the pictures' read budget", async () => {
  const { port } = await start({ LIMIT_ASSET_READ_BURST: "3", LIMIT_ASSET_READ_RATE: "1" });
  const { dm, code } = await table(port);
  const seen = [];
  for (let i = 0; i < 6; i++) seen.push((await call(port, `/modelpack/${code}/${NOBODY}`, dm.token)).status);
  assert.ok(seen.includes(429) && seen[0] === 404, seen.join());
  dm.ws.close();
});

test("a pack outlives a restart, and is cleared at start for a table that is gone", async () => {
  const s = await startServer({});
  const { dm, code } = await table(s.port);
  await putList(s.port, code, dm.token); await putFile(s.port, code, WOLF, dm.token, KNIGHT);
  dm.ws.close();
  await s.stop();
  writeFileSync(join(s.data, "ZZZZZ2.models-x"), "x");
  mkdirSync(join(s.data, "GHJKMN.models")); writeFileSync(join(s.data, "GHJKMN.models", "manifest.json"), JSON.stringify(PACK.manifest));      // a table that does not exist
  const again = await startServer({ data: s.data });
  assert.ok(!existsSync(join(s.data, "GHJKMN.models")), "the folder of a table that is gone is cleared");
  assert.ok(existsSync(join(s.data, `${code}.models`, `${WOLF}.glb`)), "the table's own is kept");
  await again.stop();
  rmSync(s.data, { recursive: true, force: true });
});
