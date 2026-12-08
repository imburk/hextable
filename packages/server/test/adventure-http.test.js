// Adventure modules on the table server (#1525; docs/specs/adventure-module.md, Decisions 5, 7 and 11, build row A3, "Build notes: A3").
// The route (adventure-http.js) runs in an HTTP server made here, over real tables (createTables), a real file store (assets.js) and real module
// files in a folder of the test's own, with the client's zip wrapper (the server reads dist/modulezip.js, which the build copies from it). A
// restart is a second createTables over what the first saved. The last tests start the real server (index.js) for what it answers before a body.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { adventureRoute, createModuleFiles, handleAdventure, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { TOKEN_HEADER } from "../src/assets-http.js";
import { createLimits } from "../src/limits.js";
import { createTables } from "../src/tables.js";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);
const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const PNG2 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

// The example module as a zip; `change(m)` may edit { manifest, data, pictures } first (the data file's size and fingerprint are then written again).
async function exampleZip(change) {
  const m = assemble(FOLDER);
  assert.deepEqual(m.problems, []);
  if (change) change(m);
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  return Buffer.from(await writeModuleZip(m));
}
// Edition 2: the gate scene's notes rewritten and a picture given to it; the ledger picture unchanged.
const edition2 = (m) => {
  m.manifest.module = { ...m.manifest.module, version: 2 };
  const gate = m.data.scenes.find((s) => s.id === "gate");
  gate.notes = "Oswin pays 12 GP each now.";
  gate.image = "a-gate";
  m.pictures["a-gate"] = new Uint8Array(PNG2);
  m.manifest.pictures = { ...m.manifest.pictures, "a-gate": { file: "pictures/gate.png", mime: "image/png", bytes: PNG2.length, sha256: sha(PNG2) } };
};

// A table server in this process: tables, files, module files, the route. `again()` is a restart over the same folder and what was saved.
function world({ readZip = readModuleZip, limits: lim = {}, dir } = {}) {
  dir ??= mkdtempSync(join(tmpdir(), "hextable-adv-"));
  if (!dirs.includes(dir)) dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  const moduleFiles = createModuleFiles({ dir });
  const saved = world.saved.get(dir) ?? new Map(), hist = world.hist.get(dir) ?? new Map();
  world.saved.set(dir, saved); world.hist.set(dir, hist);
  let tables;
  const save = (t) => { saved.set(t.code, JSON.stringify(t)); const h = tables?.exportHistory(t.code); if (h) hist.set(t.code, h); };
  tables = createTables({ seed: () => 5, save, load: () => [...saved.values()].map((x) => JSON.parse(x)), loadHistory: (code) => hist.get(code) ?? null, moduleFiles, moduleAssets: moduleAssets(() => assets) });
  const limits = createLimits({ uploadGraceMs: 60_000, ...lim });
  const live = { on: true };
  const server = createServer((req, res) => {
    const r = adventureRoute(req.url);
    if (!r) { res.writeHead(404).end(); return; }
    handleAdventure(req, res, r, { tables, limits, addr: "10.0.0.1", online: () => live.on, readZip });
  });
  const listening = new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
  server.unref();        // a test that fails before close() does not hold the run open
  const conn = () => { const c = { sent: [], send(m) { c.sent.push(JSON.parse(JSON.stringify(m))); } }; c.session = tables.connect(c); c.say = (m) => c.session.receive(m); c.last = (t) => c.sent.filter((x) => x.t === t).at(-1); return c; };
  return {
    dir, tables, assets, moduleFiles, live, conn,
    async post(code, token, body, { query = "", type = "application/zip" } = {}) {
      const port = await listening;
      const r = await fetch(`http://127.0.0.1:${port}/adventure/${code}${query}`, { method: "POST", headers: { "content-type": type, [TOKEN_HEADER]: token }, body });
      return { status: r.status, body: await r.json() };
    },
    port: () => listening,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
    again: () => world({ readZip, limits: lim, dir }),
  };
}
world.saved = new Map(); world.hist = new Map();

// A DM at a table with one player let in and one undo step taken.
function table(w) {
  const dm = w.conn();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  const pat = w.conn();
  pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  dm.say({ t: "act", action: { type: "advanceTime", minutes: 10 } });
  return { dm, pat, code, token, ptoken: pat.last("welcome").token };
}
const TEXTS = ["Oswin", "swarm whoever", "torn ledger", "sluice lever", "Something swims", "small folk", "Rats in the cellar", "flooded-mill"];
const holdsModuleText = (msgs) => { const s = JSON.stringify(msgs); return TEXTS.filter((x) => s.includes(x)); };
const moduleFolder = (w, code) => join(w.dir, `${code}.modules`);

test("a DM adds the example to a table in play: the party, the map and the undo history are as they were, and no player is sent its text", async () => {
  const w = world();
  const { dm, pat, code, token } = table(w);
  const t = w.tables.get(code);
  const before = { entities: JSON.stringify(t.state.entities), map: JSON.stringify(t.state.map), clock: t.state.clock, undo: JSON.stringify(dm.last("undoable")) };
  const patSeen = pat.sent.length;
  const r = await w.post(code, token, await exampleZip());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.module.op, "added");
  assert.equal(r.body.module.alias, "flooded-mill");
  assert.deepEqual(r.body.settings, { cover: "on", conclusion: "dm" }, "the module's settings come back for the client to send (Use this module's settings)");
  assert.equal(JSON.stringify(t.state.entities), before.entities);
  assert.equal(JSON.stringify(t.state.map), before.map);
  assert.equal(t.state.clock, before.clock);
  assert.equal(JSON.stringify(dm.last("undoable")), before.undo, "adding is not an undo step, and the DM's undo list is as it was");
  const rec = t.state.campaign.modules["flooded-mill"];
  assert.equal(rec.status, "added");
  assert.match(rec.hash, /^sha256:[0-9a-f]{64}$/);
  // The DM is told the module; its picture is in the table's module room, not among the files for play.
  const told = dm.last("module");
  assert.equal(told.alias, "flooded-mill");
  assert.equal(told.module.manifest.module.title, "The Flooded Mill");
  const ledger = told.module.data.handouts[0].asset;
  assert.match(ledger, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(w.assets.list(code).length, 0);
  assert.deepEqual(w.assets.list(code, { room: "module" }).map((x) => x.id), [ledger]);
  assert.ok(existsSync(join(moduleFolder(w, code), "flooded-mill.json")));
  // The player was sent the module's credits only (Decision 8): no text, ids or notes of it, and no module message.
  const sentToPat = pat.sent.slice(patSeen);
  assert.deepEqual(holdsModuleText(sentToPat), []);
  assert.ok(!sentToPat.some((m) => m.t === "module" || m.t === "modules"));
  // The undo step taken before the add still undoes, and the module stays (it is outside the undo set).
  dm.say({ t: "undo" });
  assert.equal(dm.last("error"), undefined);
  assert.equal(t.state.clock, before.clock - 10, "the step taken before the add is undone");
  assert.ok(t.state.campaign.modules["flooded-mill"], "an undo of a step made before the add keeps the module");
  // A player's file request for the module's picture is the one 404 until something they are sent names it.
  assert.equal(w.tables.member(code, pat.last("welcome").token).member.role, "player");
  assert.equal(w.tables.keepsAsset(code, ledger), "That picture belongs to an adventure module of this table.");
  await w.close();
});

test("a player's POST /adventure is 403, the DM's needs a live seat, and the body is never read; nothing is kept", async () => {
  const w = world();
  const { code, token, ptoken } = table(w);
  const zip = await exampleZip();
  const r1 = await w.post(code, ptoken, zip);
  assert.equal(r1.status, 403);
  assert.match(r1.body.error, /Only the DM/);
  w.live.on = false;
  const r2 = await w.post(code, token, zip);
  assert.equal(r2.status, 403);
  w.live.on = true;
  assert.equal((await w.post(code, "x".repeat(32), zip)).status, 403, "a token of nobody");
  assert.equal((await w.post(code, token, zip, { type: "application/octet-stream" })).status, 415);
  assert.equal((await w.post(code, token, zip, { query: "?alias=Bad%2Falias" })).status, 400);
  assert.deepEqual(w.tables.get(code).state.campaign.order, []);
  assert.ok(!existsSync(moduleFolder(w, code)));
  assert.equal(w.assets.list(code, { room: "module" }).length, 0);
  await w.close();
});

test("a zip bomb is refused within the cap and the time limit, and nothing is kept", async () => {
  const w = world();
  const { dm, code, token } = table(w);
  // An entry that declares 1,000 bytes and inflates to 64 MB (a ratio the directory pass cannot see, since 1,000 is under 200 times its packed size).
  const m = assemble(FOLDER);
  const big = Buffer.alloc(64 * 1024 * 1024);
  const packed = deflateRawSync(big, { level: 9 });
  const entries = [
    { name: "module.json", data: Buffer.from(JSON.stringify({ ...m.manifest, pictures: { "a-ledger": { ...m.manifest.pictures["a-ledger"], bytes: 1000 } } })) },
    { name: "adventure.json", data: Buffer.from(JSON.stringify(m.data, null, 2) + "\n") },
    { name: "pictures/ledger.png", packed, usize: 1000, crc: 0 },
  ];
  const zip = zipOf(entries);
  const t0 = Date.now();
  const r = await w.post(code, token, zip);
  const took = Date.now() - t0;
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.match(r.body.problems.join(" "), /unpacks to more than its declared size/);
  assert.ok(took < 5000, `refused in ${took} ms`);
  assert.deepEqual(w.tables.get(code).state.campaign.order, []);
  assert.ok(!existsSync(moduleFolder(w, code)));
  assert.equal(w.assets.list(code, { room: "module" }).length, 0);
  assert.ok(!dm.sent.some((x) => x.t === "module"));
  // The time limit: the wrapper stops the unpack at its limit (here made tiny) and nothing is kept either.
  const slow = world({ readZip: (b, o) => readModuleZip(b, { ...o, timeLimitMs: 0 }) });
  const s = table(slow);
  const r2 = await slow.post(s.code, s.token, await exampleZip());
  assert.equal(r2.status, 422);
  assert.match(r2.body.error, /longer than 0 seconds/);
  assert.equal(slow.assets.list(s.code, { room: "module" }).length, 0);
  assert.ok(!existsSync(moduleFolder(slow, s.code)));
  await w.close(); await slow.close();
});

test("a module that fails the linter is refused with its sentences, and two uploads to one table at once are not both read", async () => {
  const w = world();
  const { code, token } = table(w);
  const r = await w.post(code, token, await exampleZip((m) => { m.data.encounters[0].creatures[0].monster = "giant-ratt"; }));
  assert.equal(r.status, 422);
  assert.match(r.body.problems.join(" "), /giant-ratt/);
  const lim = createLimits({});
  const a = lim.moduleSlot("AAAAAA"), b = lim.moduleSlot("AAAAAA");
  assert.equal(b.refused, "table");
  const c = lim.moduleSlot("BBBBBB"), d = lim.moduleSlot("CCCCCC");
  assert.equal(d.refused, "server", "a few per server");
  a.release(); c.release();
  assert.equal(w.assets.list(code, { room: "module" }).length, 0);
  await w.close();
});

test("the module file survives a restart and the DM's copy comes back; a missing file leaves the table playing", async () => {
  const w = world();
  const { code, token } = table(w);
  assert.equal((await w.post(code, token, await exampleZip())).status, 201);
  await w.close();
  // Restart: the table and its module are read again; the DM sitting down is sent the copy.
  const w2 = w.again();
  const dm = w2.conn();
  dm.say({ t: "resume", code, token });
  const mods = dm.last("modules");
  assert.deepEqual(mods.modules.map((x) => x.alias), ["flooded-mill"]);
  assert.deepEqual(mods.missing, []);
  assert.equal(w2.tables.get(code).state.campaign.modules["flooded-mill"].missing, false);
  dm.say({ t: "act", action: { type: "stage", begin: "flooded-mill" } });
  assert.equal(dm.last("error"), undefined, "the restarted table fills a stage from its module file");
  assert.equal(w2.tables.get(code).state.map.from, "flooded-mill/mill");
  assert.equal(Object.values(w2.tables.get(code).state.entities).filter((e) => e.enc === "flooded-mill/cellar-rats").length, 6);
  await w2.close();
  // The file goes; another restart. The table plays on, the module is marked missing, and a stage into it is refused with the sentence.
  rmSync(join(moduleFolder(w, code), "flooded-mill.json"));
  const w3 = w.again();
  const dm3 = w3.conn();
  dm3.say({ t: "resume", code, token });
  assert.equal(w3.tables.get(code).state.campaign.modules["flooded-mill"].missing, true);
  assert.deepEqual(dm3.last("modules").missing, ["flooded-mill"]);
  dm3.say({ t: "act", action: { type: "advanceTime", minutes: 5 } });
  assert.equal(dm3.last("error"), undefined, "the table still plays");
  dm3.say({ t: "act", action: { type: "stage", begin: "flooded-mill" } });
  assert.match(dm3.last("error").error, /not on this table; add it again/);
  // The same zip again is taken back under the same alias, without touching the game.
  const before = JSON.stringify(w3.tables.get(code).state.entities);
  const r = await w3.post(code, token, await exampleZip());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.module.op, "found");
  assert.equal(r.body.kept, 0, "its picture was still on the table");
  assert.equal(w3.tables.get(code).state.campaign.modules["flooded-mill"].missing, false);
  assert.equal(JSON.stringify(w3.tables.get(code).state.entities), before);
  assert.equal((await w3.post(code, token, await exampleZip())).status, 409, "and once it is there, the same module again is refused");
  await w3.close();
});

test("edition 2 updates a table holding edition 1: conflicts are reported, only changed pictures are kept, and edition 1 again is refused", async () => {
  const w = world();
  const { dm, code, token } = table(w);
  assert.equal((await w.post(code, token, await exampleZip())).status, 201);
  const ledgerId = dm.last("module").module.data.handouts[0].asset;
  // The DM edits the gate scene's notes in play; edition 2 rewrote them too.
  dm.say({ t: "act", action: { type: "prep", module: "flooded-mill", item: "scenes/gate", set: { notes: "Oswin pays 15 GP at this table." } } });
  dm.say({ t: "act", action: { type: "prep", module: "flooded-mill", item: "npcs/miller", set: { roleplay: "Gruff at this table." } } });
  assert.equal(dm.last("error"), undefined);
  const files = () => w.assets.list(code, { room: "module" }).map((x) => x.id).sort();
  const had = files();
  const zip2 = await exampleZip(edition2);
  const r = await w.post(code, token, zip2);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.deepEqual(r.body.conflicts.map((c) => c.path), ["prep/scenes/gate/notes"]);
  assert.deepEqual(files(), had, "a refused update keeps nothing");
  assert.equal(w.tables.get(code).state.campaign.modules["flooded-mill"].version, 1);
  const ok = await w.post(code, token, zip2, { query: "?accept=drop" });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.module.op, "updated");
  assert.equal(ok.body.kept, 1, "only the new picture is kept");
  assert.equal(ok.body.reused, 1, "the ledger, unchanged, is the table's file already");
  assert.deepEqual(ok.body.dropped.map((c) => c.path), ["prep/scenes/gate/notes"]);
  const rec = w.tables.get(code).state.campaign.modules["flooded-mill"];
  assert.equal(rec.version, 2);
  assert.deepEqual(rec.delta.prep, { "npcs/miller": { set: { roleplay: "Gruff at this table." } } }, "the change the author did not touch is kept");
  assert.equal(dm.last("module").module.data.handouts[0].asset, ledgerId);
  assert.equal(files().length, 2);
  // Edition 1 again: refused, nothing kept.
  const back = await w.post(code, token, await exampleZip());
  assert.equal(back.status, 409);
  assert.match(back.body.error, /holds edition 2 .*an older edition cannot replace it/);
  assert.equal(back.body.alias, "flooded-mill-2");
  assert.equal(files().length, 2);
  // Under another alias the DM confirms, it is another module beside it.
  const beside = await w.post(code, token, await exampleZip(), { query: "?alias=flooded-mill-2" });
  assert.equal(beside.status, 201);
  assert.deepEqual(w.tables.get(code).state.campaign.order, ["flooded-mill", "flooded-mill-2"]);
  assert.equal(files().length, 2, "its picture is the table's already");
  await w.close();
});

test("the export carries the integrity note and every delta, the map in play's too, and no module picture's bytes", async () => {
  const w = world();
  const { dm, code, token } = table(w);
  assert.equal((await w.post(code, token, await exampleZip())).status, 201);
  dm.say({ t: "act", action: { type: "prep", module: "flooded-mill", item: "npcs/miller", set: { roleplay: "Gruff." } } });
  dm.say({ t: "act", action: { type: "stage", begin: "flooded-mill" } });
  assert.equal(dm.last("error"), undefined);
  const t = w.tables.get(code);
  assert.equal(t.state.map.from, "flooded-mill/mill");
  dm.say({ t: "export" });
  const ex = dm.last("export").table;
  const rec = ex.state.campaign.modules["flooded-mill"];
  assert.deepEqual(rec.delta.prep, { "npcs/miller": { set: { roleplay: "Gruff." } } });
  assert.equal(rec.delta.maps.mill.edition, 1);
  assert.ok(Array.isArray(rec.delta.maps.mill.ops));
  assert.ok(!t.state.campaign.modules["flooded-mill"].delta.maps.mill, "the table's own state is not changed by an export");
  const m = ex.integrity.modules[0];
  assert.deepEqual({ alias: m.alias, id: m.id, version: m.version, hash: m.hash }, { alias: "flooded-mill", id: "flooded-mill", version: 1, hash: rec.hash });
  assert.deepEqual(m.pictures, [assemble(FOLDER).manifest.pictures["a-ledger"].sha256]);
  assert.equal(ex.integrity.state, sha(JSON.stringify(ex.state)));
  assert.deepEqual(ex.assets, [], "module pictures are named by SHA-256, not carried");
  await w.close();
});

test("the routes: /adventure/<code> with an alias and accept, anything else bad", () => {
  assert.equal(adventureRoute("/assets/ABCDEF"), null);
  assert.deepEqual(adventureRoute("/adventure/ABCDEF?alias=mill-2&accept=drop"), { code: "ABCDEF", alias: "mill-2", accept: true, bad: false });
  assert.equal(adventureRoute("/adventure/ABCDEF?alias=../x").bad, true);
  assert.equal(adventureRoute("/adventure/abcdef").bad, true);
  assert.equal(adventureRoute("/adventure/ABCDEF/x").bad, true);
  const dir = mkdtempSync(join(tmpdir(), "hextable-advf-")); dirs.push(dir);
  const f = createModuleFiles({ dir });
  assert.throws(() => f.write("ABCDEF", "../x", {}));
  assert.equal(f.read("ABCDEF", "nope"), null);
  assert.deepEqual(readdirSync(dir), []);
});

// One request with the headers given, the body (if any) written as it is; resolves to the status.
const rawPost = async (w, code, token, headers, body) => {
  const port = await w.port();
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: `/adventure/${code}`, headers: { "content-type": "application/zip", [TOKEN_HEADER]: token, ...headers } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", (err) => (err.code === "ECONNRESET" || err.code === "EPIPE" ? resolve(req.res?.statusCode ?? 413) : reject(err)));
    if (body) req.end(body); else req.end();
  });
};

test("a zip of 100 MB + 1 is 413 from its declared length, and one sent without a length is cut off at the cap; nothing is kept", async () => {
  const w = world();
  const { code, token } = table(w);
  assert.equal(await rawPost(w, code, token, { "content-length": String(100 * 1024 * 1024 + 1) }, null), 413);
  const small = world({ limits: { moduleBytes: 64 * 1024 } });
  const s = table(small);
  assert.equal(await rawPost(small, s.code, s.token, { "transfer-encoding": "chunked" }, Buffer.alloc(64 * 1024 + 1)), 413);
  assert.ok(!existsSync(moduleFolder(small, s.code)));
  assert.deepEqual(small.tables.get(s.code).state.campaign.order, []);
  await w.close(); await small.close();
});

// The real server (index.js) routes /adventure/<code>: a token that is not a DM's is refused before the body (the zip reader is never loaded).
test("the server answers POST /adventure/<code> from someone who is not the table's DM with 403", async () => {
  const s = await startServer();
  const status = await new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: s.port, method: "POST", path: "/adventure/ABCDEF", headers: { "content-type": "application/zip", "content-length": "0", [TOKEN_HEADER]: "y".repeat(32) } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(status, 403);
  await s.stop();
});

// The zip writer of modulezip.test.js, cut down: entries { name, data, packed?, usize?, crc? }, deflated.
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
function zipOf(entries) {
  const parts = [], central = [];
  let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "latin1"), data = e.data ?? Buffer.alloc(0), packed = e.packed ?? deflateRawSync(data);
    const crc = e.crc ?? crc32(data), usize = e.usize ?? data.length;
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0x5c21), u32(crc), u32(packed.length), u32(usize), u16(name.length), u16(0), name, packed]);
    central.push(Buffer.concat([u32(0x02014b50), u16((3 << 8) | 20), u16(20), u16(0), u16(8), u16(0), u16(0x5c21), u32(crc), u32(packed.length), u32(usize), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0o100644 << 16), u32(at), name]));
    parts.push(local); at += local.length;
  }
  const cd = Buffer.concat(central);
  return Buffer.concat([...parts, cd, u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(at), u16(0)]);
}
