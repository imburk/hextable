// DM desks, step 1 (docs/specs/dm-desks.md): the store in desks.json, key checks, and `owner` in a table's save.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createDesks, DESKS_FILE, MAX_DESK_DEVICES } from "../src/desks.js";
import { createStore } from "../src/store.js";
import { createTables } from "../src/tables.js";

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "hextable-desks-")); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const quiet = { log() {} };
const MIN = 60_000;

test("a desk, its tables and its devices come back from desks.json; only hashes of keys are written", () => {
  const dir = tmp();
  const a = createDesks({ dir, ...quiet });
  const { id, key } = a.create();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(id.length >= 16 && !id.includes(key) && !key.includes(id), "the id is opaque");
  assert.equal(a.addTable(id, "ABC234"), true);
  assert.equal(a.addTable(id, "ABC234"), true, "adding twice is one entry");
  assert.equal(a.addTable(id, "XYZ789"), true);
  assert.equal(a.addTable(id, "abc"), false, "not a table code");
  assert.equal(a.addTable("nope", "ABC234"), false, "not a desk");
  const dev = a.addDevice(id, { label: "Phone\n" });
  assert.ok(dev.key && dev.deviceId);

  const text = readFileSync(join(dir, DESKS_FILE), "utf8");
  assert.ok(!text.includes(key) && !text.includes(dev.key), "no key is stored, only its hash");
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), [], "no temp file is left");

  const b = createDesks({ dir, ...quiet });
  assert.deepEqual(b.tables(id), ["ABC234", "XYZ789"]);
  assert.equal(b.owner("XYZ789"), id);
  assert.equal(b.owner("QQQQQQ"), null);
  assert.deepEqual(b.devices(id).map((d) => d.label), ["Phone"]);
  assert.equal(b.authenticate(key), id);
  assert.equal(b.authenticate(dev.key), id, "a device's own key opens the same desk");
  b.removeDevice(id, dev.deviceId);
  assert.equal(createDesks({ dir, ...quiet }).authenticate(dev.key), null, "a removed device's key stops working, also after a reload");
  assert.equal(b.removeDevice(id, dev.deviceId), false);
  assert.equal(createDesks({ dir, ...quiet }).authenticate(key), id, "the desk's own key still works");
});

test("a write cut off before the rename leaves the old file; a failed write changes nothing", () => {
  const dir = tmp();
  const a = createDesks({ dir, ...quiet });
  const { id, key } = a.create();
  a.addTable(id, "ABC234");
  // A crash midway: half a new file under the temp name, the real file untouched.
  writeFileSync(join(dir, DESKS_FILE + ".tmp"), '{"version":1,"desks":[{"id":"x","keyH');
  const b = createDesks({ dir, ...quiet });
  assert.deepEqual(b.tables(id), ["ABC234"]);
  assert.equal(b.authenticate(key), id);
  b.addTable(id, "XYZ789");                       // the next write replaces the stale temp file
  assert.equal(existsSync(join(dir, DESKS_FILE + ".tmp")), false);
  assert.deepEqual(createDesks({ dir, ...quiet }).tables(id), ["ABC234", "XYZ789"]);

  // The rename cannot happen (a folder sits where the file goes): the call throws and memory is as it was.
  const dir2 = tmp();
  const c = createDesks({ dir: dir2, ...quiet });
  const d = c.create();
  rmSync(join(dir2, DESKS_FILE));
  mkdirSync(join(dir2, DESKS_FILE, "inner"), { recursive: true });
  assert.throws(() => c.addTable(d.id, "ABC234"));
  assert.deepEqual(c.tables(d.id), [], "the failed change was undone");
});

test("a desk file that cannot be read is moved aside, not overwritten", () => {
  const dir = tmp();
  writeFileSync(join(dir, DESKS_FILE), "{ not json");
  const a = createDesks({ dir, ...quiet });
  assert.equal(a.size(), 0);
  assert.ok(readdirSync(dir).some((n) => /^desks\.unreadable-\d+\.json$/.test(n)), "the bad file is kept");
  const { id } = a.create();
  assert.ok(createDesks({ dir, ...quiet }).has(id));
});

test("an unreadable desks.json that cannot be moved aside is never overwritten: every change throws and is logged", () => {
  const dir = tmp();
  writeFileSync(join(dir, DESKS_FILE), "{ not json");
  const lines = [];
  // The move aside is made to fail: a folder already sits at a name it may use is not enough, so make the directory unwritable for rename by
  // giving the store a clock that names a path inside a missing folder.
  const a = createDesks({ dir, log: (l) => lines.push(l), now: () => "no/such/dir/x" });
  assert.throws(() => a.create(), /refusing to overwrite/);
  assert.throws(() => a.addTable("x", "ABC234") || a.create(), /refusing to overwrite/);
  assert.equal(readFileSync(join(dir, DESKS_FILE), "utf8"), "{ not json", "the file is as it was");
  assert.ok(lines.some((l) => l.includes('"op":"locked"')));
});

test("authenticate: the right key, a wrong key, and keys that are not keys", () => {
  const desks = createDesks({ dir: tmp(), ...quiet });
  const one = desks.create(), two = desks.create();
  assert.notEqual(one.id, two.id);
  assert.equal(desks.authenticate(one.key), one.id);
  assert.equal(desks.authenticate(two.key), two.id);
  const wrong = Buffer.alloc(32, 7).toString("base64url");
  assert.equal(desks.authenticate(wrong), null);
  const flipped = (one.key[0] === "A" ? "B" : "A") + one.key.slice(1);
  assert.equal(desks.authenticate(flipped), null, "one character off");
  for (const bad of [undefined, null, 42, {}, [], "", "short", one.key + "x", one.key.slice(1), ` ${one.key}`, one.key.replace(/.$/, "+"), "A".repeat(44), "é".repeat(43)]) {
    assert.equal(desks.authenticate(bad), null, `refused: ${JSON.stringify(bad)}`);
  }
  assert.equal(desks.authenticate(one.id), null, "a desk id is not a credential");
  // Nothing about a key reaches a log line.
  const lines = [];
  const logged = createDesks({ dir: tmp(), log: (l) => lines.push(l) });
  const k = logged.create();
  logged.authenticate(k.key); logged.authenticate("bad");
  assert.deepEqual(lines, []);
});

test("a desk holds a bounded number of devices", () => {
  const desks = createDesks({ dir: tmp(), ...quiet });
  const { id } = desks.create();
  for (let i = 0; i < MAX_DESK_DEVICES; i++) assert.ok(desks.addDevice(id));
  assert.equal(desks.addDevice(id), null);
  assert.equal(desks.addDevice("nope"), null);
});

// ---------- owner in a table's save ----------
function client(tables) {
  const got = [];
  const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), session };
}
// Tables over real files, as index.js does: saves held until flushNow.
function rig(dir, clock = { offset: 0 }) {
  const store = createStore({ dir, ...quiet });
  const dirty = new Map();
  const flush = () => { for (const [code, t] of dirty) writeFileSync(join(dir, `${code}.json`), JSON.stringify(t)); dirty.clear(); return true; };
  const tables = createTables({ seed: () => 5, key: () => "0123456789abcdef".repeat(4), now: () => Date.now() + clock.offset, save: (t) => dirty.set(t.code, t),
    index: () => store.list(), loadOne: (code) => store.read(code), archived: () => store.archived(), flushNow: (code) => { const t = dirty.get(code); if (t) { writeFileSync(join(dir, `${code}.json`), JSON.stringify(t)); dirty.delete(code); } return true; } });
  return { tables, flush, store, clock };
}

test("owner is kept in the save, survives eviction and a restart, and is not sent to anyone", () => {
  const dir = tmp();
  const a = rig(dir);
  const dm = client(a.tables);
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  assert.equal(a.tables.setOwner(code, "desk-1"), true);
  assert.equal(a.tables.setOwner("ZZZZZZ", "desk-1"), false);
  assert.equal(a.tables.setOwner(code, ""), false);
  a.flush();
  assert.equal(JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8")).owner, "desk-1");
  assert.ok(!JSON.stringify(dm.got).includes("desk-1"), "no frame the DM was sent carries it");

  dm.session.disconnect();
  a.clock.offset = 31 * MIN; a.tables.sweep();
  assert.equal(a.tables.size(), 0, "evicted");
  const back = client(a.tables);
  back.say({ t: "resume", code, token });
  assert.equal(back.last("welcome").role, "dm");
  assert.equal(a.tables.get(code).owner, "desk-1", "reloaded from the save");

  const b = rig(dir);                           // a restart
  const again = client(b.tables);
  again.say({ t: "resume", code, token });
  assert.equal(again.last("welcome").role, "dm");
  assert.equal(b.tables.get(code).owner, "desk-1");
  assert.equal(again.last("welcome").desk, "desk-1", "step 2: the DM's own welcome names the desk");
  assert.ok(!JSON.stringify(again.got.filter((m) => m.t !== "welcome")).includes("desk-1"), "and no other frame does");
});

test("a save with no owner, or a damaged one, still loads and resumes by token", () => {
  const dir = tmp();
  const a = rig(dir);
  const dm = client(a.tables);
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  a.flush();
  const saved = JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8"));
  assert.equal("owner" in saved, false, "a table nobody owns writes no owner");
  for (const owner of [undefined, 7, { a: 1 }]) {
    writeFileSync(join(dir, `${code}.json`), JSON.stringify({ ...saved, ...(owner !== undefined && { owner }) }));
    const b = rig(dir);
    const c = client(b.tables);
    c.say({ t: "resume", code, token });
    assert.equal(c.last("welcome").role, "dm", `resumes with owner ${JSON.stringify(owner)}`);
    assert.equal(b.tables.get(code).owner, undefined);
  }
});
