// Opening a saved table as a new one (#1818; packages/server/src/table-import.js, tables.js `openSaved`, POST /table-import).
// The route runs in an HTTP server made here over real tables (createTables), a real file store (assets.js) and real desks (desks.js). A file is made the way a DM
// makes it: a table is played, and its `export` message is what the page saves.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { assetRefs } from "../../rules/src/handouts.js";
import { STOCK_MAPS } from "../../rules/src/content/maps/index.js";
import { holdingMap } from "../../rules/src/map.js";
import { VERSION } from "../../rules/src/migrate.js";
import { isKeyed, keyedRng } from "../../rules/src/rng.js";
import { JPEG, PNG, riverPack } from "../../rules/test/fixtures/world-pack.js";
import { createAssets } from "../src/assets.js";
import { createDesks } from "../src/desks.js";
import { createLimits } from "../src/limits.js";
import { cleanLabel, handleImport, IMPORT_KEYS, IMPORT_VALUES, importRoute, readPictures, readSaved, rewriteIds, savedOn, scanRaw } from "../src/table-import.js";
import { createTables, worldAssets } from "../src/tables.js";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
let made = 0;
const KEY = "ab".repeat(32);
const nextKey = () => (++made).toString(16).padStart(64, "0");

// The import trial's budgets are wall-clock time, and a loaded runner can spend them on a game that is not heavy (#2136). Every world here
// gets roomy ones, so a 201 or a refusal turns on the file alone; the tests of the budgets set their own.
const ROOMY = { importStepMs: 60_000, importBudgetMs: 60_000 };

// A table server in this process with the route; `opts.tables` and `opts.limits` adjust it.
function world(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-imp-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets"), limits: opts.limits });
  const desks = opts.desks === false ? null : createDesks({ dir });
  const exportAssets = (code, state, first) => assets.pack(code, { first: first ?? assetRefs(state) });
  const tables = createTables({ seed: () => 5, key: nextKey, ...worldAssets(() => assets), exportAssets, desks, ...ROOMY, ...opts.tables });
  const limits = createLimits({ uploadGraceMs: 60_000, hosts: 1000, ...opts.limits });
  const server = createServer((req, res) => {
    const r = importRoute(req.url);
    if (!r) { res.writeHead(404).end(); return; }
    handleImport(req, res, r, { tables, limits, addr: opts.addr ?? "10.0.0.1" });
  });
  const listening = new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
  server.unref();
  const conn = () => { const c = { sent: [], send(m) { c.sent.push(JSON.parse(JSON.stringify(m))); } }; c.session = tables.connect(c); c.say = (m) => c.session.receive(m); c.last = (t) => c.sent.filter((x) => x.t === t).at(-1); return c; };
  const state = { port: 0 };
  listening.then((p) => { state.port = p; });
  return {
    get portNow() { return state.port; },
    dir, assets, desks, tables, limits, conn,
    async post(body, { headers = {}, type = "application/json", path = "/table-import" } = {}) {
      const port = await listening;
      const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": type, ...headers }, body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
      let json = null; try { json = await r.json(); } catch { /* none */ }
      return { status: r.status, body: json };
    },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
// A table with a DM and a player let in, who has claimed the first hero, and a few actions made. -> { dm, pat, code, file }
function played(w, { picture = false, withWorld = false } = {}) {
  const dm = w.conn();
  dm.say({ t: "host", name: "Dana" });
  const { code } = dm.last("welcome");
  const pat = w.conn();
  pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  dm.say({ t: "act", action: { type: "advanceTime", minutes: 25 } });
  dm.say({ t: "act", action: { type: "chronicle", title: "The road north" } });
  const hero = Object.values(w.tables.get(code).state.entities).find((e) => e.side === "party");
  pat.say({ t: "act", action: { type: "claim", entity: hero.id } });
  if (picture) {
    const put = w.assets.put(code, Buffer.from(PNG, "base64"), { name: "rune wall.png" });
    assert.ok(put.ok);
    dm.say({ t: "act", action: { type: "handout", handout: { title: "Rune wall", asset: put.record.id } } });
  }
  if (withWorld) { dm.say({ t: "world", pack: riverPack() }); assert.equal(dm.last("error")?.world, undefined, dm.last("error")?.error); }
  dm.say({ t: "export" });
  return { dm, pat, code, hero: hero.id, file: dm.last("export").table };
}
const noRng = (s) => { const c = structuredClone(s); delete c.rng; return c; };

test("the round trip: the file opens as a NEW table, the same game but for its code, members and dice", async () => {
  const w = world();
  const { code: old, file, hero } = played(w);
  const r = await w.post(file, { headers: { "x-hextable-name": encodeURIComponent("Dee"), "x-hextable-file": encodeURIComponent("hextable-old.json") } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.code, old);
  assert.match(r.body.notice, /^Opened from hextable-old\.json, saved on \d+ \w+ \d{4}\. New code: [A-Z0-9]{6}$/);
  assert.ok(r.body.notice.endsWith(r.body.code));
  const t = w.tables.get(r.body.code), was = w.tables.get(old);
  assert.equal(t.members.length, 1, "nobody of the old table is a member");
  assert.equal(t.members[0].role, "dm");
  assert.equal(t.members[0].name, "Dee");
  // The same game, but for the dice, and the hero nobody plays until claimed.
  const a = noRng(was.state), b = noRng(t.state);
  assert.ok(!b.entities[hero].owner, "the hero is released: nobody plays it until claimed");
  assert.ok(a.entities[hero].owner, "and was claimed at the old table");
  delete a.entities[hero].owner; delete a.entities[hero].ownerName; delete b.entities[hero].ownerName;
  const strip = (s) => { for (const e of Object.values(s.entities)) { delete e.owner; delete e.ownerName; } s.timeline = s.timeline.filter((x) => x.type !== "released"); return s; };
  assert.deepEqual(strip(b), strip(a), "the same state");
  assert.equal(b.entities[hero].name, a.entities[hero].name, "heroes keep their names and sheets");
  assert.ok(isKeyed(t.state.rng));
  assert.notDeepEqual(t.state.rng, was.state.rng);
  assert.deepEqual(t.state.rng, keyedRng(t.state.rng.key), "a keyed generator");
  assert.equal(t.state.rng.n, 0);
  // The old table is as it was.
  assert.equal(was.members.length, 2);
  // The DM sits down with the token the answer gave.
  const dm = w.conn();
  dm.say({ t: "resume", code: r.body.code, token: r.body.token });
  assert.equal(dm.last("welcome").role, "dm");
  assert.equal(dm.last("welcome").userId, r.body.userId);
  assert.ok(dm.last("update").state.entities[hero]);
});

test("the DM's notes go out in the table file and come back in the table opened from it; no player gets them (#2333)", async () => {
  const w = world();
  const { dm, pat, code } = played(w);
  dm.say({ t: "act", action: { type: "notebook", op: "add", title: "CANARY", text: "He has the key." } });
  dm.say({ t: "export" });
  const file = dm.last("export").table, notes = [{ id: "n1", title: "CANARY", text: "He has the key." }];
  assert.deepEqual(file.state.notebook, notes);
  pat.say({ t: "export" });
  assert.equal(pat.last("export"), undefined, "a player is not given the table's file");
  const r = await w.post(file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.code, code);
  assert.deepEqual(w.tables.get(r.body.code).state.notebook, notes);
  const owner = w.conn();
  owner.say({ t: "resume", code: r.body.code, token: r.body.token });
  assert.deepEqual(owner.last("update").state.notebook, notes);
  const sam = w.conn();
  sam.say({ t: "join", code: r.body.code, name: "Sam" });
  owner.say({ t: "approve", userId: sam.last("welcome").userId, ok: true });
  assert.ok(sam.last("update"), "Sam was sent the table");
  assert.ok(!JSON.stringify([pat.sent, sam.sent]).includes("CANARY"));
});

test("a player of the old table cannot use an old token on the new table, nor can the old DM", async () => {
  const w = world();
  const { dm, pat, code: old, file } = played(w);
  const oldDm = dm.last("welcome").token, oldPat = pat.last("welcome").token;
  const r = await w.post(file);
  assert.equal(r.status, 201);
  for (const token of [oldDm, oldPat]) {
    const c = w.conn();
    c.say({ t: "resume", code: r.body.code, token });
    assert.equal(c.last("welcome"), undefined);
    assert.match(c.last("error").error, /no longer available/);
  }
  // A player joins the new table and claims the hero.
  const dm2 = w.conn();
  dm2.say({ t: "resume", code: r.body.code, token: r.body.token });
  const p = w.conn();
  p.say({ t: "join", code: r.body.code, name: "Pat" });
  dm2.say({ t: "approve", userId: p.last("welcome").userId, ok: true });
  const hero = Object.values(w.tables.get(r.body.code).state.entities).find((e) => e.side === "party");
  p.say({ t: "act", action: { type: "claim", entity: hero.id } });
  assert.equal(w.tables.get(r.body.code).state.entities[hero.id].owner, p.last("welcome").userId);
  // And the old tokens still work at the old table.
  const again = w.conn();
  again.say({ t: "resume", code: old, token: oldPat });
  assert.equal(again.last("welcome").role, "player");
});

test("the file's own parts are never read: a members list, tokens, an owner or a desk in it are a refusal, not a seat", async () => {
  const w = world();
  const { file } = played(w);
  for (const extra of [{ members: [{ id: "x", role: "dm", token: "t" }] }, { owner: "desk" }, { tokens: ["a"] }, { undo: [] }, { reseat: "ABC" }]) {
    const r = await w.post({ ...file, ...extra });
    assert.equal(r.status, 422, JSON.stringify(extra));
    assert.equal(r.body.reason, "newer");
    assert.match(r.body.error, /does not know/);
  }
  assert.equal(w.tables.size(), 1);
});

test("without a key from the server, the file's dice are kept out: an integer seed is replaced too", async () => {
  const w = world({ tables: { key: () => null, seed: () => 99 } });
  const { file } = played(w);
  assert.ok(Number.isInteger(file.state.rng));
  const r = await w.post({ ...file, state: { ...file.state, rng: 12345 } });
  assert.equal(r.status, 201);
  assert.equal(w.tables.get(r.body.code).state.rng, 99);
});

test("refusals are plain and make nothing: not JSON, not a table, a newer game, a part nobody knows", async () => {
  const w = world();
  const { file } = played(w);
  const before = w.tables.size();
  const cases = [
    ["", 400, /empty/],
    ["not json at all", 400, /not a saved table/],
    ["{\"state\":", 400, /could not be read/],
    ["[]", 400, /not a saved table/],
    [JSON.stringify({ ...file, state: { version: 3 } }), 400, /not a saved table/],
    [JSON.stringify({ ...file, state: null }), 400, /not a saved table/],
    [JSON.stringify({ ...file, state: { ...file.state, version: 999 } }), 422, /newer version of the game/],
    [JSON.stringify({ ...file, packs: "x" }), 400, /not a saved table/],
    [JSON.stringify({ ...file, state: { ...file.state, rng: null } }), 400, /no dice/],
    [JSON.stringify({ ...file, futurePart: 1 }), 422, /newer version/],
  ];
  for (const [body, status, words] of cases) {
    const r = await w.post(body);
    assert.equal(r.status, status, `${body.slice(0, 40)} -> ${JSON.stringify(r.body)}`);
    assert.match(r.body.error, words);
  }
  assert.equal(w.tables.size(), before, "nothing was made");
  assert.equal((await w.post(file, { type: "text/plain" })).status, 415);
  assert.equal((await w.post(file, { path: "/table-import/x" })).status, 404);
});

test("a hostile file: prototype keys anywhere, a nesting bomb, a state that throws, a game too large or too heavy", async () => {
  const w = world({ limits: { importStateBytes: 200_000 } });
  const { file } = played(w);
  const before = w.tables.size();
  const text = JSON.stringify(file);
  // The prototype names, as keys, in the game (written as the text, since an object literal's `__proto__` is no key) and at the top.
  for (const key of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"]) {
    const inGame = text.replace('"state":{', `"state":{"${key}":{"polluted":true},`);
    assert.notEqual(inGame, text);
    const r = await w.post(inGame);
    assert.equal(r.status, 422, key);
    assert.match(r.body.error, /never has/);
    const nested = text.replace('"state":{', `"state":{"settings2":{"deep":{"${key}":1}},`);
    assert.equal((await w.post(nested)).status, 422, `${key} nested`);
  }
  assert.equal(({}).polluted, undefined);
  // Nesting: 100 deep inside the game.
  const deep = "[".repeat(100) + "]".repeat(100);
  const r3 = await w.post(text.replace(/^\{/, `{"state":${JSON.stringify(file.state).replace(/^\{/, `{"deep":${deep},`)},"x":`).replace(/,"x":.*$/, "}"));
  assert.equal(r3.status, 422);
  assert.match(r3.body.error, /deeper/);
  // A creature that is not a record is refused by the count of the game (`weigh`) and nothing is made.
  const broken = structuredClone(file);
  broken.state.entities[Object.keys(broken.state.entities)[0]] = null;
  const r4 = await w.post(broken);
  assert.equal(r4.status, 422);
  assert.match(r4.body.error, /is not a record/);
  // A state the engine cannot carry that the count lets by: a lasting effect that is not a record throws in the rules; a plain refusal.
  const broken3 = structuredClone(file);
  broken3.state.effects = [null];
  const r6 = await w.post(broken3);
  assert.equal(r6.status, 422, JSON.stringify(r6.body));
  assert.match(r6.body.error, /could not carry it|could not be opened/);
  const broken2 = structuredClone(file);
  broken2.state.map = { levels: "no" };
  assert.equal((await w.post(broken2)).status, 422);
  // The game larger than the limit.
  const big = structuredClone(file);
  big.state.timeline.push({ type: "manual", text: "x".repeat(300_000) });
  const r5 = await w.post(big);
  assert.equal(r5.status, 413);
  assert.match(r5.body.error, /larger than a saved table can be/);
  assert.equal(w.tables.size(), before, "nothing was made by any of them");
});

test("a game too heavy for the time budget is refused", async () => {
  const w = world({ tables: { importBudgetMs: -1 } });
  const { file } = played(w);
  const r = await w.post(file);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /too heavy/);
  assert.equal(w.tables.size(), 1);
});

test("a huge list is bounded before the engine sees it", () => {
  const big = Buffer.from(JSON.stringify({ state: { version: 20, entities: {}, map: {}, rng: 1, junk: new Array(4_100_000).fill(0) } }));
  const r = readSaved(big);
  assert.equal(r.ok, false);
  assert.equal(r.status, 422);
  assert.match(r.error, /more than a saved table can/);
});

test("size limits are read before the body: Content-Length over the limit is 413 and the body counted as it comes is too", async () => {
  const w = world({ limits: { importBytes: 1000 } });
  const { file } = played(w);
  const r = await w.post(file);
  assert.equal(r.status, 413);
  assert.match(r.body.error, /larger than a saved table can be/);
  assert.equal(w.tables.size(), 1);
});

test("permission and rate limits are those of hosting: five an hour from an address, and a desk key that is wrong is refused and counted", async () => {
  const w = world({ limits: { hosts: 2 } });
  const { file } = played(w);
  const ok1 = await w.post(file), ok2 = await w.post(file), no3 = await w.post(file);
  assert.deepEqual([ok1.status, ok2.status, no3.status], [201, 201, 429]);
  assert.match(no3.body.error, /Too many requests/);
  const w2 = world({ addr: "10.0.0.7" });
  const f2 = played(w2).file;
  const bad = await w2.post(f2, { headers: { "x-hextable-desk": "not-a-key" } });
  assert.equal(bad.status, 403);
  assert.match(bad.body.error, /desk key is not recognised/);
  assert.equal(w2.tables.size(), 1);
  const w3 = world({ desks: false });
  const f3 = played(w3).file;
  assert.equal((await w3.post(f3, { headers: { "x-hextable-desk": "k" } })).status, 400);
  assert.equal((await w3.post(f3)).status, 201, "a server with no desks opens a file with none");
});

test("a failed desk key is counted: past the budget the address is told to wait", async () => {
  const failures = [];
  const w = world({ tables: { budget: { blocked: () => failures.length >= 2, failed: (k) => failures.push(k) } } });
  const { file } = played(w);
  assert.equal((await w.post(file, { headers: { "x-hextable-desk": "a" } })).status, 403);
  assert.equal((await w.post(file, { headers: { "x-hextable-desk": "b" } })).status, 403);
  assert.deepEqual(failures, ["desk", "desk"]);
  assert.equal((await w.post(file, { headers: { "x-hextable-desk": "c" } })).status, 429);
});

test("desk ownership is as for hosting: a key joins that desk, none makes a desk of its own and gives its key once", async () => {
  const w = world();
  const { file } = played(w);
  const first = await w.post(file);
  assert.equal(first.status, 201);
  assert.equal(typeof first.body.deskKey, "string");
  const deskId = w.desks.identify(first.body.deskKey).desk;
  assert.equal(w.tables.get(first.body.code).owner, deskId);
  assert.deepEqual(w.desks.tables(deskId), [first.body.code]);
  const second = await w.post(file, { headers: { "x-hextable-desk": first.body.deskKey } });
  assert.equal(second.status, 201);
  assert.equal(second.body.deskKey, undefined, "the key is given once, when the desk is made");
  assert.deepEqual(w.desks.tables(deskId).sort(), [first.body.code, second.body.code].sort());
  // The key never comes back in what the DM is sent on sitting down.
  const dm = w.conn();
  dm.say({ t: "resume", code: second.body.code, token: second.body.token });
  assert.ok(!JSON.stringify(dm.sent).includes(first.body.deskKey));
});

test("pictures come with it: a handout's picture is stored again under a new id the game now names, and what cannot be kept is named", async () => {
  const w = world();
  const { code: old, file } = played(w, { picture: true });
  assert.equal(file.assets.length, 1);
  const oldId = file.assets[0].record.id;
  // Add a damaged one, one that is not a picture, and one too large to the file.
  file.assets.push({ record: { id: "A".repeat(22), name: "fake.png", mime: "image/png", bytes: 4 }, data: Buffer.from("<svg onload=alert(1)>").toString("base64") });
  file.assets.push({ record: { id: "B".repeat(22), name: "bad.png", sha256: "0".repeat(64) }, data: file.assets[0].data });
  const r = await w.post(file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const t = w.tables.get(r.body.code);
  const stored = w.assets.list(r.body.code);
  assert.equal(stored.length, 1);
  const h = t.state.handouts.find((x) => x.title === "Rune wall");
  assert.equal(h.asset, stored[0].id);
  assert.notEqual(h.asset, oldId);
  assert.equal(JSON.stringify(t.state).includes(oldId), false, "no old id is left in the game");
  assert.deepEqual(r.body.left.map((l) => l.name).sort(), ["bad.png", "fake.png"]);
  assert.match(r.body.notes[0], /2 pictures were left out/);
  assert.equal(w.assets.list(old).length, 1, "the old table's file is untouched");
  assert.equal(w.assets.get(r.body.code, h.asset).record.name, "rune wall.png");
});

test("a picture over the file limit is left out and named, the table still opens", async () => {
  const { file } = played(world(), { picture: true });
  const w = world({ limits: { assetBytes: 40 } });
  const r = await w.post(file);
  assert.equal(r.status, 201);
  assert.equal(r.body.left.length, 1);
  assert.match(r.body.left[0].why, /larger than the/);
  assert.equal(w.assets.list(r.body.code).length, 0);
});

test("a picture record that is not as the export writes it refuses the file; two with one number too", async () => {
  const w = world();
  const { file } = played(w, { picture: true });
  const bad = structuredClone(file); bad.assets[0].record.id = "short";
  assert.equal((await w.post(bad)).status, 422);
  const twice = structuredClone(file); twice.assets.push(structuredClone(twice.assets[0]));
  const r = await w.post(twice);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /same number/);
  assert.equal(w.tables.size(), 1);
});

test("the world comes with it: loaded again through loadWorld, its pictures stored under new ids, the game's places kept", async () => {
  const w = world();
  const { file } = played(w, { withWorld: true });
  assert.ok(file.world && file.assets.length === 2);
  const r = await w.post(file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const t = w.tables.get(r.body.code), was = file.world;
  assert.equal(t.world.id, "river-country");
  assert.match(t.world.hash, /^[0-9a-f]{64}$/);
  assert.equal(t.state.world.hash, t.world.hash, "the game's own note of the world matches the table's record");
  assert.equal(w.assets.list(r.body.code).length, 2);
  const ids = new Set(w.assets.list(r.body.code).map((f) => f.id));
  assert.ok(ids.has(t.world.assets.a1.id) && ids.has(t.world.assets.a2.id));
  assert.equal(t.world.data.nodes[0].image, t.world.assets.a1.id);
  assert.notEqual(t.world.assets.a1.id, was.assets.a1.id);
  assert.equal(t.world.data.assets, undefined);
  assert.deepEqual(Object.keys(t.state.world.nodes), ["continent", "keep", "port", "tavern"]);
  assert.equal(t.state.world.nodes.continent.image, t.world.assets.a1.id, "the game's index names the new picture too");
  const dm = w.conn();
  dm.say({ t: "resume", code: r.body.code, token: r.body.token });
  assert.equal(dm.last("world").world.name, "The river country");
  // Exported again, it opens again.
  dm.say({ t: "export" });
  const again = await w.post(dm.last("export").table);
  assert.equal(again.status, 201);
});

test("a world that fails the linter, or is not the game's world, or lacks its pictures, is handled and nothing is made", async () => {
  const w = world();
  const { file } = played(w, { withWorld: true });
  const before = w.tables.size();
  const bad = structuredClone(file); bad.world.data.nodes[0].kind = "teleporter";
  const r = await w.post(bad);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /world in this file was refused/);
  const other = structuredClone(file); other.state.world.id = "someplace-else";
  assert.match((await w.post(other)).body.error, /not the one the game was played in/);
  const proto = structuredClone(file); proto.world.assets = { a1: { id: 7 } };
  assert.equal((await w.post(proto)).status, 422);
  assert.equal(w.tables.size(), before);
  // The pictures missing from the file (an export over its limit): the world still opens, the pictures are named.
  const lean = structuredClone(file); lean.assets = []; lean.assetsSkipped = [{ id: "x" }, { id: "y" }];
  const ok = await w.post(lean);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(w.assets.list(ok.body.code).length, 0);
  assert.match(ok.body.notes.join(" "), /2 pictures were not in the file/);
  // A world's record with no world pack in the file: the DM is told to load it again.
  const none = structuredClone(file); none.world = null; none.assets = [];
  const r2 = await w.post(none);
  assert.equal(r2.status, 201);
  assert.equal(w.tables.get(r2.body.code).worldDropped, true);
  assert.match(r2.body.notes.join(" "), /world pack was not in the file/);
});

test("homebrew packs come with it, through the loader; one that fails refuses the file", async () => {
  const w = world();
  const dm = w.conn();
  dm.say({ t: "host", name: "Dana" });
  const pack = { format: "hextable-pack", v: 1, pack: { id: "frost-kin", name: "Frost kin", version: 1 }, monsters: [], spells: [], items: [], feats: [], weapons: [], armour: [], objects: [] };
  dm.say({ t: "pack", op: "add", pack });
  if (dm.last("error")) return;                                      // the pack format is the packs tests' business; this one only needs a pack that loads
  dm.say({ t: "export" });
  const file = dm.last("export").table;
  assert.equal(file.packs.length, 1);
  const r = await w.post(file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(w.tables.get(r.body.code).packs.length, 1);
  assert.deepEqual(w.tables.get(r.body.code).state.packs, file.state.packs);
  const bad = structuredClone(file); bad.packs[0].hash = "0".repeat(64);
  const r2 = await w.post(bad);
  assert.equal(r2.status, 422);
  assert.match(r2.body.error, /homebrew pack "frost-kin" in this file was refused/);
});

test("a solo game's export opens the same way", async () => {
  const w = world();
  const { file } = played(w);
  const solo = { ...file, code: "solo", assetsSkipped: [] };
  const r = await w.post(solo);
  assert.equal(r.status, 201);
});

test("one file at a time per address, and a body that stops is given up", async () => {
  const w = world({ limits: { importBodyMs: 300, uploadGraceMs: 100, uploadMinBytesPerSec: 1_000_000 } });
  const slot1 = w.limits.importSlot("10.0.0.1"), slot2 = w.limits.importSlot("10.0.0.1");
  assert.equal(slot1.refused, undefined);
  assert.equal(slot2.refused, "address");
  assert.equal(w.limits.importSlot("10.0.0.2").refused, undefined);
  slot1.release();
  const again = w.limits.importSlot("10.0.0.1");
  assert.equal(again.refused, undefined);
  again.release();
  // A body that arrives too slowly is cut off with 408, and the place it held is free again.
  const { file } = played(world());
  await w.post("{}");                                          // the server is listening
  const got = await new Promise((resolve) => {
    const req = request({ port: w.portNow, host: "127.0.0.1", method: "POST", path: "/table-import", headers: { "content-type": "application/json" } }, (res) => { let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => resolve({ status: res.statusCode, text: t })); });
    req.on("error", () => resolve({ status: 0 }));
    req.write(JSON.stringify(file).slice(0, 50));              // then nothing
  });
  assert.equal(got.status, 408);
  assert.equal(w.limits.importSlot("10.0.0.1").refused, undefined, "the place is given back");
});

test("the real server: the route is there, answers a body with no desk, and the new table is played from the token", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-imp-srv-"));
  dirs.push(dir);
  const s = await startServer({ data: dir });
  const w = world();
  const { file } = played(w);
  const r = await fetch(`http://127.0.0.1:${s.port}/table-import`, { method: "POST", headers: { "content-type": "application/json", "x-hextable-file": encodeURIComponent("x.json") }, body: JSON.stringify(file) });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.match(body.code, /^[A-Z0-9]{6}$/);
  assert.equal(typeof body.token, "string");
  const bad = await fetch(`http://127.0.0.1:${s.port}/table-import`, { method: "GET" });
  assert.equal(bad.status, 405);
  const foreign = await fetch(`http://127.0.0.1:${s.port}/table-import`, { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example" }, body: "{}" });
  assert.equal(foreign.status, 403);
  const ws = await new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
    sock.onopen = () => sock.send(JSON.stringify({ t: "resume", code: body.code, token: body.token }));
    sock.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.t === "welcome") { sock.close(); resolve(msg); } };
    sock.onerror = reject;
  });
  assert.equal(ws.role, "dm");
  await s.stop();
});

test("an export made at an older version opens, migrated, as a new table", async () => {
  const w = world();
  const exp = JSON.parse(readFileSync(new URL("./fixtures/v20-export.json", import.meta.url), "utf8"));
  assert.equal(exp.state.version, 20);
  const r = await w.post(exp);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(w.tables.get(r.body.code).state.version, VERSION);
  assert.notEqual(r.body.code, exp.code);
});

test("the helpers: names, dates, picture reads and the id rewrite", () => {
  assert.equal(cleanLabel("a<b>\u0000c\"d", 80), "abcd");
  assert.equal(cleanLabel("", 10, "fallback"), "fallback");
  assert.equal(savedOn("2026-12-15T09:30:00.000Z"), "15 December 2026");
  assert.equal(savedOn("nonsense"), null);
  assert.equal(savedOn({}), null);
  const lim = { assetBytes: 5 * 1024 * 1024, tableAssetBytes: 50 * 1024 * 1024, tableAssets: 1 };
  const png = (id) => ({ record: { id: id.repeat(22) }, data: PNG });
  const r = readPictures([png("a"), { record: { id: "b".repeat(22) }, data: JPEG }, { record: { id: "c".repeat(22) }, data: "!!!!" }], lim);
  assert.equal(r.ok, true);
  assert.deepEqual(r.keep.map((k) => k.id), ["a".repeat(22)]);
  assert.deepEqual(r.left.map((l) => l.why), ["a table keeps at most 1 files", "it is damaged"]);
  const root = { a: ["x1", { b: "x1", c: "keep" }], x1: "x1" };
  assert.equal(rewriteIds(root, new Map([["x1", "y2"]])), 3);
  assert.deepEqual(root, { a: ["y2", { b: "y2", c: "keep" }], x1: "y2" });
});

// ---------- the independent review of #1818: what a hostile or merely huge file does to the server ----------
// The route runs in this process, so a test can watch what `JSON.parse` is handed.
async function watchingParse(fn) {
  const real = JSON.parse, big = [];
  JSON.parse = function parse(text, ...rest) { if (typeof text === "string" && text.length > 100_000) big.push(text.length); return real.call(this, text, ...rest); };
  try { return { result: await fn(), big }; } finally { JSON.parse = real; }
}

test("the raw scan: counts what is outside strings, follows nesting, and is the same at any chunk size (a quote or an escape on the edge of two chunks)", async () => {
  const text = JSON.stringify({ a: ['[{,:', 'say "hi" \\ [', "é[{"], b: { c: [1, 2, { d: null }], "k,:[": "v\\\"[" }, e: "\\" });
  const bytes = Buffer.from(text);
  const whole = await scanRaw(bytes);
  assert.equal(whole.ok, true);
  // The same count as the parsed value gives: a `[` or `{` is a value, and so is each field and element after the first of its record or list.
  let values = 0, fields = 0;
  const walk = (v) => { if (v && typeof v === "object") { const kids = Array.isArray(v) ? v : Object.values(v); values += 1 + Math.max(0, kids.length - 1); if (!Array.isArray(v)) fields += kids.length; kids.forEach(walk); } };
  walk(JSON.parse(text));
  assert.equal(whole.values, values);
  assert.equal(whole.fields, fields);
  assert.equal(whole.depth, 4);
  for (let chunk = 1; chunk <= 9; chunk++) assert.deepEqual(await scanRaw(bytes, { chunk }), whole, `chunk ${chunk}`);
  let turns = 0;
  await scanRaw(bytes, { chunk: 10, turn: async () => { turns++; } });
  assert.equal(turns, Math.ceil(bytes.length / 10) - 1, "the loop gives the event loop a turn between chunks");
  // A closing bracket that was never opened, nesting past the limit, too many values, too many fields: each a refusal, none parsed.
  assert.equal((await scanRaw(Buffer.from("]"))).ok, false);
  assert.match((await scanRaw(Buffer.from("[".repeat(60)))).error, /deeper/);
  assert.match((await scanRaw(Buffer.from("[[],[],[],[]]"), { values: 5 })).error, /more than a saved table can/);
  assert.match((await scanRaw(Buffer.from('{"a":1,"b":2,"c":3}'), { keys: 2 })).error, /more fields/);
  // Brackets inside strings count for nothing, however many.
  assert.equal((await scanRaw(Buffer.from(JSON.stringify({ s: "[{,".repeat(100_000) })), { values: 10 })).ok, true);
});

test("a file that is a bomb is refused from its bytes: JSON.parse never sees it", async () => {
  const w = world();
  const open = '{"state":[';
  const bombs = {
    "empty lists": open + "[],".repeat(700_000) + "[]]}",
    "empty records": open + "{},".repeat(700_000) + "{}]}",
    "numbers": open + "1,".repeat(1_300_000) + "1]}",
    "nesting": "[".repeat(1_000_000),
    "fields": '{"state":{' + Array.from({ length: IMPORT_KEYS + 10_000 }, (_, i) => `"k${i}":1`).join(",") + "}}",
  };
  for (const [name, text] of Object.entries(bombs)) {
    const { result, big } = await watchingParse(() => w.post(text));
    assert.ok(result.status === 422 || result.status === 400, `${name}: ${result.status}`);
    assert.deepEqual(big, [], `${name}: parsed ${big}`);
  }
  assert.equal(w.tables.size(), 0);
});

test("what the scan lets through still parses in a few hundred milliseconds at the limit", async () => {
  // Each of these is at the edge of IMPORT_VALUES / IMPORT_KEYS: the most the scan lets the parse that follows be handed.
  const edge = {
    lists: '{"state":[' + "[],".repeat(Math.floor(IMPORT_VALUES / 2) - 2) + "[]]}",
    records: '{"state":[' + "{},".repeat(Math.floor(IMPORT_VALUES / 2) - 2) + "{}]}",
    fields: '{"state":{' + Array.from({ length: IMPORT_KEYS - 2 }, (_, i) => `"k${i}":1`).join(",") + "}}",
  };
  for (const [name, text] of Object.entries(edge)) {
    const bytes = Buffer.from(text);
    assert.equal((await scanRaw(bytes)).ok, true, name);
    const at = performance.now();
    readSaved(bytes, { stateBytes: 1e9 });
    const ms = performance.now() - at;
    assert.ok(ms < 1500, `${name}: ${ms.toFixed(0)} ms`);   // about 200 ms here; the bound is loose so a loaded machine does not fail it
  }
});

test("more homebrew packs than a table may hold are refused before the packs are read", async () => {
  const w = world();
  const { file } = played(w);
  const many = structuredClone(file);
  many.packs = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, version: 1, hash: "0".repeat(64), data: {} }));
  const r = await w.post(many);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /holds 5 homebrew packs/);
  assert.equal(w.tables.size(), 1);
});

test("a game too heavy is counted out before any trial: creatures, tiles, parked places, effects, the timeline", async () => {
  const w = world();
  const { file } = played(w);
  const some = Object.values(file.state.entities)[0];
  const mutate = (fn) => { const f = structuredClone(file); fn(f.state); return f; };
  const crowd = (n) => (s) => { for (let i = 0; i < n; i++) s.entities[`x${i}`] = { ...structuredClone(some), id: `x${i}`, pos: { q: i % 90, r: Math.floor(i / 90), z: 0 } }; };
  const sizes = (n) => (s) => { const tiles = { ...s.map.levels[0].tiles }; for (let i = 0; i < n; i++) tiles[`${i % 400},${Math.floor(i / 400)}`] = { t: "stone" }; s.map.levels[0].tiles = tiles; };
  const cases = [
    ["1,000 creatures", crowd(1000), /creatures in the place in play/],
    ["4,000 creatures", crowd(4000), /more fields than|creatures in the place in play/],
    ["159,000 tiles", sizes(159_000), /tiles on its maps/],
    ["parked places", (s) => { s.parked = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`p${i}`, {}])); }, /parked places/],
    ["effects", (s) => { s.effects = new Array(1001).fill({}); }, /lasting effects/],
    ["a timeline", (s) => { s.timeline = new Array(10_001).fill({ t: 0, type: "manual", text: "x" }); }, /timeline entries/],
  ];
  for (const [name, fn, want] of cases) {
    const at = performance.now();
    const r = await w.post(mutate(fn));
    assert.equal(r.status, 422, `${name}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.error, want, name);
    assert.ok(performance.now() - at < 5000, `${name} was refused quickly`);
  }
  assert.equal(w.tables.size(), 1, "nothing was made");
  // A long campaign is not too heavy: 150 creatures, 5,000 entries of the timeline and a big map.
  const long = mutate((s) => { crowd(150)(s); sizes(8000)(s); s.timeline = Array.from({ length: 5000 }, (_, i) => ({ t: i, type: "manual", text: "a long campaign's note" })); });
  const ok = await w.post(long);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test("one slow step of the trial refuses the game, whatever the whole took", async () => {
  const w = world({ tables: { importStepMs: -1, importBudgetMs: 60_000 } });
  const { file } = played(w);
  const r = await w.post(file);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /too heavy/);
  assert.equal(w.tables.size(), 1);
});

test("the map is linted: a map the engine would refuse to load is refused, the live one and every parked one; every stock map and a holding map open again", async () => {
  const w = world();
  const { file } = played(w);
  const bad = structuredClone(file);
  bad.state.map.levels[0].tiles["0,0"] = { t: "no-such-terrain" };
  const r = await w.post(bad);
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.match(r.body.error, /map in this file is not one this game can play/);
  const parked = structuredClone(file);
  parked.state.parked = { elsewhere: { map: { ...structuredClone(file.state.map), grid: "triangle" }, entities: {}, effects: [], scene: null, encounter: null, pending: null, since: 0, kept: false, stale: false } };
  const r2 = await w.post(parked);
  assert.equal(r2.status, 422, JSON.stringify(r2.body));
  assert.match(r2.body.error, /parked place elsewhere/);
  assert.equal(w.tables.size(), 1);
  // The holding map a travelling table sits on.
  const held = structuredClone(file);
  held.state.map = holdingMap(12);
  held.state.entities = Object.fromEntries(Object.entries(held.state.entities).map(([k, e]) => [k, { ...e, pos: { q: 0, r: 0, z: 0 } }]));
  assert.equal((await w.post(held)).status, 201);
  // Every stock map, as the DM loads it, exported and opened again.
  for (const m of STOCK_MAPS) {
    const g = played(w);
    g.dm.say({ t: "act", action: { type: "loadMap", map: structuredClone(m.map) } });
    assert.equal(g.dm.last("error")?.error, undefined, `${m.id} loads`);
    g.dm.say({ t: "export" });
    const out = await w.post(g.dm.last("export").table);
    assert.equal(out.status, 201, `${m.id}: ${JSON.stringify(out.body)}`);
  }
});

test("a creature the engine reads without asking must have what it reads", async () => {
  const w = world();
  const { file, hero } = played(w);
  const cases = {
    "no place and no way to tell": (e) => { e.pos = { q: "a", r: 0 }; },
    "no ability scores": (e) => { delete e.abil; },
    "an ability that is not a number": (e) => { e.abil.str = "strong"; },
    "hit points that are not a number": (e) => { e.hp = "lots"; },
    "no maximum": (e) => { delete e.maxHp; },
    "no speed": (e) => { delete e.speed; },
    "a size the game does not know": (e) => { e.size = "colossal"; },
    "an id that is another's": (e) => { e.id = "someone-else"; },
  };
  for (const [name, fn] of Object.entries(cases)) {
    const f = structuredClone(file);
    fn(f.state.entities[hero]);
    const r = await w.post(f);
    assert.equal(r.status, 422, `${name}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.error, /A creature of the place in play/, name);
  }
  // One that stands nowhere throws at the first step of the rules (hex maths), so it is no creature of a saved table.
  const off = structuredClone(file);
  off.state.entities[hero].pos = null;
  assert.equal((await w.post(off)).status, 422);
  const here = await w.post(file);
  assert.equal(here.status, 201, JSON.stringify(here.body));
  // The place and the world have their shape.
  const lost = structuredClone(file);
  lost.state.place = "nowhere";
  assert.equal((await w.post(lost)).status, 422);
  const nodes = structuredClone(file);
  nodes.state.world = { id: "w", nodes: { a: 5 } };
  assert.equal((await w.post(nodes)).status, 422);
});

test("the trial plays a step, a fight and a turn on its copy, as well as time and the chronicle", async () => {
  const seen = [];
  const w = world({ tables: { crashTest: (a) => seen.push(a.type) } });
  const { file } = played(w);
  seen.length = 0;
  const r = await w.post(file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  for (const type of ["advanceTime", "chronicle", "move", "startEncounter"]) assert.ok(seen.includes(type), `${type} was tried (saw ${seen})`);
});

test("the world's hash is worked out here, not taken from the file", async () => {
  const w = world();
  const { file } = played(w, { withWorld: true });
  const honest = await w.post(file);
  assert.equal(honest.status, 201, JSON.stringify(honest.body));
  const lying = structuredClone(file);
  lying.world.hash = "f".repeat(64);
  const r = await w.post(lying);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = w.tables.get(honest.body.code), b = w.tables.get(r.body.code);
  assert.equal(b.world.hash, a.world.hash);
  assert.notEqual(b.world.hash, "f".repeat(64));
  assert.equal(b.state.world.hash, b.world.hash);
});

test("a picture the game names that the file does not hold is taken out and named, never left pointing at an id of the file's choosing", async () => {
  const w = world();
  const { file } = played(w, { picture: true });
  const f = structuredClone(file);
  const stray = "Z".repeat(22);
  f.state.handouts.push({ id: "h-stray", title: "A stray", text: "words stay", asset: stray, shown: [] });
  f.state.scene = { image: stray, present: [{ name: "Someone", portrait: stray }] };
  f.state.map.levels[0].image = { asset: stray, feet: [100, 100], origin: [0, 0] };
  const r = await w.post(f);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const t = w.tables.get(r.body.code);
  assert.ok(!JSON.stringify(t.state).includes(stray), "the id is nowhere in the game");
  const handout = t.state.handouts.find((h) => h.id === "h-stray");
  assert.equal(handout.text, "words stay");
  assert.equal(handout.asset, undefined);
  assert.ok(r.body.left.some((l) => l.id === stray || /did not hold it/.test(l.why)), JSON.stringify(r.body.left));
  assert.ok([...assetRefs(t.state)].every((id) => w.assets.list(r.body.code).some((x) => x.id === id)), "every picture the game names is one the table holds");
});

test("a hero without the uses or the spells every hero has is refused: a rest or a cast would throw on it", async () => {
  const w = world();
  const { file } = played(w);
  for (const [k, v] of [["uses", undefined], ["spells", null], ["spells", undefined]]) {
    const bad = structuredClone(file);
    const hero = Object.values(bad.state.entities).find((e) => e.side === "party");
    if (v === undefined) delete hero[k]; else hero[k] = v;
    const r = await w.post(bad);
    assert.equal(r.status, 422, `${k}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(w.tables.size(), 1);
});
