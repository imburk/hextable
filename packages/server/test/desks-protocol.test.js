// DM desks, step 2 (docs/specs/dm-desks.md): the protocol. `desk`, `open`, `claim`, `host` with and without a key, the failure
// budgets, and the constant-time compare in `resume`. The twin test (what players are sent) is in twin-worlds.test.js.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createDesks } from "../src/desks.js";
import { createLimits, DEFAULT_LIMITS, LIMIT_MESSAGE } from "../src/limits.js";
import { CLAIM_REFUSED, createTables, DESK_REFUSED, OPEN_REFUSED } from "../src/tables.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const quiet = { log() {} };
const world = (opts = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-deskproto-")); dirs.push(dir);
  const desks = createDesks({ dir, ...quiet });
  const limits = createLimits({ ...DEFAULT_LIMITS, ...opts.limits });
  const budget = { blocked: (k, a) => limits.blocked(k, a), failed: (k, a) => limits.failed(k, a) };
  const tables = createTables({ seed: () => 5, desks, budget });
  return { dir, desks, limits, tables };
};
let ip = 0;
const client = (tables, addr = `10.0.0.${++ip}`) => {
  const got = [];
  const session = tables.connect({ addr, send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), session };
};
const hostNew = (tables, key) => { const c = client(tables); c.say({ t: "host", name: "Dana", ...(key && { key }) }); return { c, w: c.last("welcome") }; };

test("host with no key makes a desk and sends its key once, in the DM's welcome only", () => {
  const { tables, desks } = world();
  const { c, w } = hostNew(tables);
  assert.match(w.deskKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(desks.authenticate(w.deskKey), w.desk, "the welcome names the desk, and the key opens it");
  assert.equal(tables.get(w.code).owner, w.desk);
  assert.deepEqual(desks.tables(w.desk), [w.code]);
  // A resume of the same table does not send the key again.
  const again = client(tables); again.say({ t: "resume", code: w.code, token: w.token });
  assert.equal(again.last("welcome").deskKey, undefined);
  assert.equal(again.last("welcome").desk, w.desk);
  // A player's welcome names no desk, and nobody is sent the key.
  const p = client(tables); p.say({ t: "join", code: w.code, name: "Pat" });
  c.say({ t: "approve", userId: p.last("welcome").userId, ok: true });
  for (const m of p.got) assert.ok(!JSON.stringify(m).includes(w.deskKey) && !JSON.stringify(m).includes(w.desk), `a ${m.t} sent to a player names the desk`);
});

test("host with a key adds the new table to that desk; a key that is not one hosts nothing", () => {
  const { tables, desks } = world();
  const a = hostNew(tables).w;
  const b = hostNew(tables, a.deskKey).w;
  assert.equal(b.deskKey, undefined, "an existing desk's key is not sent again");
  assert.equal(b.desk, a.desk);
  assert.deepEqual(desks.tables(a.desk).sort(), [a.code, b.code].sort());
  assert.equal(tables.get(b.code).owner, a.desk);
  const bad = client(tables); bad.say({ t: "host", name: "X", key: "A".repeat(43) });
  assert.equal(bad.last("error").error, DESK_REFUSED);
  assert.equal(bad.last("welcome"), undefined);
  assert.equal(tables.size(), 2, "no table was made");
});

test("desk lists the DM's tables, newest first; a wrong key is refused", () => {
  const { tables } = world();
  const a = hostNew(tables).w;
  const b = hostNew(tables, a.deskKey).w;
  const other = hostNew(tables).w;                          // another DM's table is never listed
  const c = client(tables);
  c.say({ t: "desk", key: a.deskKey });
  const list = c.last("desk").tables;
  assert.deepEqual(list.map((x) => x.code).sort(), [a.code, b.code].sort());
  assert.ok(!list.some((x) => x.code === other.code));
  for (const row of list) assert.deepEqual(Object.keys(row).sort(), ["code", "lastPlayed", "name", "online"]);
  assert.equal(list.every((x) => x.online), true, "both DMs are still connected");
  c.say({ t: "desk", key: "B".repeat(43) });
  assert.equal(c.last("error").error, DESK_REFUSED);
  c.say({ t: "desk" });
  assert.equal(c.last("error").error, DESK_REFUSED);
});

test("open seats the DM at a table the desk owns, two tables in either order, each in its own window", () => {
  const { tables } = world();
  const a = hostNew(tables).w;
  const b = hostNew(tables, a.deskKey).w;
  for (const order of [[a, b], [b, a]]) {
    const wins = order.map((w) => { const c = client(tables); c.say({ t: "open", code: w.code, key: a.deskKey }); return { c, w }; });
    for (const { c, w } of wins) {
      const got = c.last("welcome");
      assert.equal(got.role, "dm"); assert.equal(got.code, w.code); assert.equal(got.approved, true);
      assert.equal(got.userId, w.userId, "the same DM seat as resume gives");
      assert.ok(c.last("state") || c.last("full") || c.got.length > 2, "the table's view follows the welcome");
      assert.equal(got.desk, a.desk);
    }
    assert.notEqual(wins[0].c.last("welcome").code, wins[1].c.last("welcome").code);
  }
  // A seated window that sends `open` is told it is already at a table, as for `resume`.
  const c = client(tables); c.say({ t: "open", code: a.code, key: a.deskKey }); c.say({ t: "open", code: b.code, key: a.deskKey });
  assert.match(c.last("error").error, /already at a table/);
  // A lower-case code is read as the code.
  const d = client(tables); d.say({ t: "open", code: a.code.toLowerCase(), key: a.deskKey });
  assert.equal(d.last("welcome").code, a.code);
});

test("open refuses in one sentence: wrong key, a code the desk does not own, a code that is not there", () => {
  const { tables } = world();
  const a = hostNew(tables).w, other = hostNew(tables).w;
  const refusals = [
    { code: a.code, key: "C".repeat(43) },            // a key that is not a desk's
    { code: other.code, key: a.deskKey },             // a real table, another desk's
    { code: other.code, key: other.deskKey.slice(0, 40) },
    { code: "ZZZZZZ", key: a.deskKey },               // a code nobody has
    { code: a.code, key: other.deskKey },             // the right code, another desk's key
    { code: a.code },                                 // no key
  ].map((m) => { const c = client(tables); c.say({ t: "open", ...m }); assert.equal(c.last("welcome"), undefined); return c.last("error"); });
  assert.deepEqual([...new Set(refusals.map((e) => JSON.stringify(e)))], [JSON.stringify({ t: "error", error: OPEN_REFUSED })], "every refusal is the same frame");
});

test("claim: an old table with no owner joins the desk by the DM's token; the refusals are one sentence", () => {
  const { tables, desks } = world();
  const old = hostNew(tables).w;
  delete tables.get(old.code).owner;                      // an old table: no owner, and no desk lists it
  const mine = hostNew(tables).w;                         // the DM's desk, from another table
  const dm = client(tables); dm.say({ t: "resume", code: old.code, token: old.token });
  dm.say({ t: "claim", code: old.code, token: old.token, key: mine.deskKey });      // seated: allowed, it seats nobody
  assert.deepEqual(dm.last("claimed"), { t: "claimed", code: old.code });
  assert.equal(tables.get(old.code).owner, mine.desk);
  assert.ok(desks.tables(mine.desk).includes(old.code));
  // Again is harmless; an unseated connection may claim too; it can then be opened by key.
  const c = client(tables); c.say({ t: "claim", code: old.code, token: old.token, key: mine.deskKey });
  assert.equal(c.last("claimed").code, old.code);
  const o = client(tables); o.say({ t: "open", code: old.code, key: mine.deskKey });
  assert.equal(o.last("welcome").code, old.code);

  // Refusals: a player's token, a wrong token, a wrong key, a table another desk owns, a code that is not there.
  const fresh = hostNew(tables).w; delete tables.get(fresh.code).owner;
  const p = client(tables); p.say({ t: "join", code: fresh.code, name: "Pat" });
  const playerToken = p.last("welcome").token;
  const theirs = hostNew(tables).w;
  const tries = [
    { code: fresh.code, token: playerToken, key: mine.deskKey },
    { code: fresh.code, token: "x".repeat(32), key: mine.deskKey },
    { code: fresh.code, token: fresh.token, key: "D".repeat(43) },
    { code: theirs.code, token: theirs.token, key: mine.deskKey },
    { code: "ZZZZZZ", token: fresh.token, key: mine.deskKey },
    { code: fresh.code, token: fresh.token },
  ].map((m) => { const x = client(tables); x.say({ t: "claim", ...m }); assert.equal(x.last("claimed"), undefined); return JSON.stringify(x.last("error")); });
  assert.deepEqual([...new Set(tries)], [JSON.stringify({ t: "error", error: CLAIM_REFUSED })]);
  assert.equal(tables.get(fresh.code).owner, undefined, "nothing was claimed");
  assert.equal(tables.get(theirs.code).owner, theirs.desk, "another desk's table did not move");
});

test("failure budgets: only refusals count, per address, per message; a good DM is never blocked", () => {
  const { tables, limits } = world({ limits: { deskFailures: 3, openFailures: 3, claimFailures: 3, resumeFailures: 3 } });
  const a = hostNew(tables).w;
  const good = "10.9.9.9", bad = "10.6.6.6";
  const g = client(tables, good);
  for (let i = 0; i < 40; i++) g.say({ t: "desk", key: a.deskKey });
  assert.equal(g.got.filter((m) => m.t === "desk").length, 40, "forty good attempts, none held back");
  const attacker = client(tables, bad);
  for (let i = 0; i < 3; i++) attacker.say({ t: "desk", key: "E".repeat(43) });
  assert.equal(attacker.got.filter((m) => m.error === DESK_REFUSED).length, 3);
  attacker.say({ t: "desk", key: a.deskKey });             // over budget: even the right key waits
  assert.equal(attacker.last("error").error, LIMIT_MESSAGE);
  assert.equal(attacker.last("desk"), undefined);
  attacker.say({ t: "host", name: "X", key: a.deskKey });  // host with a key shares the desk budget
  assert.equal(attacker.last("error").error, LIMIT_MESSAGE);
  assert.equal(tables.size(), 1);
  assert.equal(limits.blocked("desk", good), false, "another address is untouched");
  // open and claim and resume each have their own budget.
  const o = client(tables, "10.7.7.7");
  for (let i = 0; i < 3; i++) o.say({ t: "open", code: "ZZZZZZ", key: a.deskKey });
  o.say({ t: "open", code: a.code, key: a.deskKey });
  assert.equal(o.last("error").error, LIMIT_MESSAGE);
  assert.equal(o.last("welcome"), undefined);
  o.say({ t: "desk", key: a.deskKey });
  assert.ok(o.last("desk"), "the same address still has its desk budget");
  const cl = client(tables, "10.8.8.8");
  for (let i = 0; i < 3; i++) cl.say({ t: "claim", code: a.code, token: "nope", key: a.deskKey });
  cl.say({ t: "claim", code: a.code, token: a.token, key: a.deskKey });
  assert.equal(cl.last("error").error, LIMIT_MESSAGE);
  // resume: a failure budget; the expired flag stays off for a held address so a client keeps its saved seat.
  const r = client(tables, "10.5.5.5");
  for (let i = 0; i < 3; i++) { r.say({ t: "resume", code: a.code, token: "wrong" }); assert.equal(r.last("error").expired, true); }
  r.say({ t: "resume", code: a.code, token: a.token });
  assert.equal(r.last("error").error, LIMIT_MESSAGE);
  assert.equal(r.last("error").expired, undefined);
  assert.equal(r.last("welcome"), undefined);
  for (let i = 0; i < 10; i++) { const ok = client(tables, "10.4.4.4"); ok.say({ t: "resume", code: a.code, token: a.token }); assert.equal(ok.last("welcome").code, a.code); }
});

test("a budget's window passes", () => {
  let t = 1_000_000;
  const limits = createLimits({ ...DEFAULT_LIMITS, openFailures: 2, failureWindowMs: 60_000 }, () => t);
  limits.failed("open", "1.2.3.4"); limits.failed("open", "1.2.3.4");
  assert.equal(limits.blocked("open", "1.2.3.4"), true);
  t += 61_000;
  assert.equal(limits.blocked("open", "1.2.3.4"), false);
});

test("resume finds the member by a constant-time compare and keeps its answers", () => {
  const { tables } = world();
  const a = hostNew(tables).w;
  const ok = client(tables); ok.say({ t: "resume", code: a.code, token: a.token });
  assert.equal(ok.last("welcome").userId, a.userId);
  for (const token of [a.token.slice(0, -1), a.token + "x", "", undefined, null, 5, {}, "x".repeat(5000)]) {
    const c = client(tables); c.say({ t: "resume", code: a.code, token });
    assert.deepEqual(c.last("error"), { t: "error", error: "That table is no longer available. Host or join again.", expired: true });
  }
});

test("no key, code or token reaches a log or an error", () => {
  const lines = [];
  const was = [console.error, console.log, console.warn];
  console.error = console.log = console.warn = (...a) => lines.push(a.join(" "));
  try {
    const { tables } = world();
    const a = hostNew(tables).w;
    const c = client(tables);
    for (const m of [{ t: "desk", key: "F".repeat(43) }, { t: "open", code: a.code, key: "F".repeat(43) }, { t: "claim", code: a.code, token: a.token, key: "F".repeat(43) }, { t: "resume", code: a.code, token: "nope" }, { t: "host", key: 5 }])
      c.say(m);
    for (const e of c.got.filter((m) => m.t === "error")) assert.ok(!JSON.stringify(e).includes("F".repeat(43)) && !JSON.stringify(e).includes(a.code) && !JSON.stringify(e).includes(a.token));
  } finally { [console.error, console.log, console.warn] = was; }
  assert.deepEqual(lines.filter((l) => /F{43}|deskKey/.test(l)), []);
});

test("without desks wired, `host` is as it was and the desk messages say so", () => {
  const tables = createTables({ seed: () => 5 });
  const c = client(tables); c.say({ t: "host", name: "Dana" });
  const w = c.last("welcome");
  assert.equal(w.deskKey, undefined); assert.equal(w.desk, undefined);
  const d = client(tables); d.say({ t: "desk", key: "A".repeat(43) });
  assert.match(d.last("error").error, /not available on this server/);
});

test("an archived table is listed by its code and comes back on open", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-deskproto-")); dirs.push(dir);
  const desks = createDesks({ dir, ...quiet });
  const saved = new Map();
  const mk = () => createTables({ seed: () => 5, desks, save: (t) => saved.set(t.code, JSON.parse(JSON.stringify(t))), index: () => [...saved.keys()].map((code) => ({ code, active: 0 })), loadOne: (code) => saved.get(code) ?? null, flushNow: () => true });
  const a = mk();
  const { w } = hostNew(a);
  const b = mk();                                          // a restart: the table is saved, not in memory
  const c = client(b); c.say({ t: "desk", key: w.deskKey });
  assert.equal(c.last("desk").tables.length, 1);
  assert.equal(c.last("desk").tables[0].code, w.code);
  const d = client(b); d.say({ t: "open", code: w.code, key: w.deskKey });
  assert.equal(d.last("welcome").code, w.code);
});

test("open refuses a table another desk owns even when this desk lists it, and leaves the owner alone", () => {
  const { tables, desks } = world();
  const a = hostNew(tables).w, b = hostNew(tables).w;
  desks.addTable(a.desk, b.code);                          // a stale or forged entry: desk A lists B's table
  const c = client(tables); c.say({ t: "open", code: b.code, key: a.deskKey });
  assert.deepEqual(c.last("error"), { t: "error", error: OPEN_REFUSED });
  assert.equal(c.last("welcome"), undefined);
  assert.equal(tables.get(b.code).owner, b.desk);
  const d = client(tables); d.say({ t: "desk", key: a.deskKey });
  assert.ok(!d.last("desk").tables.some((x) => x.code === b.code), "and it is not listed for desk A");
});

test("host with no key leaves no orphan desk when the table cannot join it", () => {
  for (const how of ["false", "throws"]) {
    const { tables, desks } = world();
    const real = desks.addTable;
    desks.addTable = (id, code) => { if (how === "throws") throw new Error("disk"); return false; };
    const before = desks.size();
    const c = client(tables); c.say({ t: "host", name: "Dana" });
    desks.addTable = real;
    assert.equal(c.last("error").error, "The desk could not be saved. Try again.");
    assert.equal(c.last("welcome"), undefined);
    assert.equal(tables.size(), 0, "no table");
    assert.equal(desks.size(), before, "no orphan desk");
  }
  const { desks } = world();
  const made = desks.create(); desks.addTable(made.id, "ABC234");
  assert.equal(desks.remove(made.id), false, "a desk with a table is not removed");
});
