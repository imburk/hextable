// DM desks, step 5 (docs/specs/dm-desks.md): reseat codes, "sign out other devices" reaching the seats, and scripts/own.mjs.
// The twin test is in twin-worlds.test.js ("desks: ... reseats a member").
import assert from "node:assert/strict";
import { chmodSync, statSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { createDesks } from "../src/desks.js";
import { createLimits, DEFAULT_LIMITS, LIMIT_MESSAGE } from "../src/limits.js";
import { createTables, SIGNOUT_FAILED, RESEAT_REFUSED, RESEAT_TTL_MS, SEAT_MOVED, SIGNED_OUT } from "../src/tables.js";
import { main as own } from "../../../scripts/own.mjs";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const world = (opts = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-reseat-")); dirs.push(dir);
  const clock = { t: 5_000_000 };
  const now = () => clock.t;
  const desks = createDesks({ dir, now, log() {} });
  const limits = createLimits({ ...DEFAULT_LIMITS, ...opts.limits }, now);
  const budget = { blocked: (k, a) => limits.blocked(k, a), failed: (k, a) => limits.failed(k, a) };
  const saved = {};
  const tables = createTables({ seed: () => 5, desks, budget, now, save: (t) => { saved[t.code] = JSON.stringify(t); } });
  return { dir, desks, limits, tables, clock, saved };
};
let ip = 0;
const client = (tables, opts = {}) => {
  const got = [];
  const c = { got, closed: false };
  const session = tables.connect({ addr: opts.addr ?? `10.7.0.${++ip}`, close() { c.closed = true; }, send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  Object.assign(c, { say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), session });
  return c;
};
// A table with its DM, and two approved players.
const seated = (w) => {
  const dm = client(w.tables); dm.say({ t: "host", name: "Dana" });
  const dmW = dm.last("welcome");
  const players = {};
  for (const name of ["Pat", "Sam"]) {
    const p = client(w.tables); p.say({ t: "join", code: dmW.code, name });
    dm.say({ t: "approve", userId: p.last("welcome").userId, ok: true });
    players[name] = { c: p, w: p.last("welcome") };
  }
  return { dm, dmW, code: dmW.code, players };
};
const giveCode = (s, name = "Pat") => { s.dm.say({ t: "reseatCode", userId: s.players[name].w.userId }); return s.dm.last("reseatCode"); };
const reseat = (w, code, reseatCode, opts) => { const c = client(w.tables, opts); c.say({ t: "reseat", code, reseat: reseatCode }); return c; };

test("the DM gets a one-time 10-character code (a 2-character member part, then 8) for a member; the player reseats as the same member and the old seat is dead", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  assert.match(g.code, /^[A-HJKMNP-Z2-9]{10}$/);
  assert.equal(g.userId, s.players.Pat.w.userId);
  assert.equal(g.expires, w.clock.t + RESEAT_TTL_MS);
  assert.equal(s.dm.got.filter((m) => m.t === "reseatCode").length, 1, "answered to the DM's connection");
  const n = reseat(w, s.code, g.code);
  const wl = n.last("welcome");
  assert.equal(wl.userId, s.players.Pat.w.userId, "the same member");
  assert.equal(wl.name, "Pat");
  assert.equal(wl.approved, true);
  assert.notEqual(wl.token, s.players.Pat.w.token, "a new token");
  assert.ok(n.last("update") || n.last("full") || n.got.some((m) => m.t !== "welcome"), "seated with the game");
  // the old socket was told and closed; what it sends now is ignored
  assert.equal(s.players.Pat.c.closed, true);
  assert.equal(s.players.Pat.c.last("error").error, SEAT_MOVED);
  const before = s.players.Pat.c.got.length;
  s.players.Pat.c.say({ t: "sync" });
  assert.equal(s.players.Pat.c.got.length, before);
  // the old token no longer resumes; the new one does
  const old = client(w.tables); old.say({ t: "resume", code: s.code, token: s.players.Pat.w.token });
  assert.equal(old.last("welcome"), undefined);
  assert.ok(old.last("error"));
  const again = client(w.tables); again.say({ t: "resume", code: s.code, token: wl.token });
  assert.equal(again.last("welcome").userId, wl.userId);
});

test("a code is single use, and a new code replaces the old one", () => {
  const w = world(); const s = seated(w);
  const a = giveCode(s), b = giveCode(s);
  assert.notEqual(a.code, b.code);
  assert.equal(reseat(w, s.code, a.code).last("error").error, RESEAT_REFUSED, "the replaced code is dead");
  assert.ok(reseat(w, s.code, b.code).last("welcome"));
  assert.equal(reseat(w, s.code, b.code).last("error").error, RESEAT_REFUSED, "used once");
});

test("a code expires after 24 hours, to the second", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  w.clock.t += RESEAT_TTL_MS - 1000;
  const g2 = giveCode(s, "Sam");
  assert.ok(reseat(w, s.code, g.code).last("welcome"), "good just before the end");
  w.clock.t += 1000;
  assert.ok(reseat(w, s.code, g2.code).last("welcome"), "the later code is still good");
  const g3 = giveCode(s, "Sam"); w.clock.t += RESEAT_TTL_MS;
  assert.equal(reseat(w, s.code, g3.code).last("error").error, RESEAT_REFUSED);
});

test("every refusal is the same sentence, case and spaces are forgiven, and nothing is said of the table", () => {
  const w = world({ limits: { reseatFailures: 99, reseatMemberFailures: 99 } }); const s = seated(w);
  const g = giveCode(s);
  for (const [code, r] of [[s.code, "AAAAAAAA"], [s.code, "short"], [s.code, 12], [s.code, undefined], ["ZZZZZZ", g.code], [undefined, g.code], [s.code, g.code.slice(0, 7)]]) {
    const c = reseat(w, code, r);
    assert.deepEqual(c.got, [{ t: "error", error: RESEAT_REFUSED }], `${code} ${r}`);
  }
  const loose = `${g.code.slice(0, 4).toLowerCase()} - ${g.code.slice(4).toLowerCase()}`;
  assert.ok(reseat(w, s.code.toLowerCase(), loose).last("welcome"));
});

test("only the DM gives a code, and only for a player at the table", () => {
  const w = world(); const s = seated(w);
  const p = s.players.Pat.c;
  p.say({ t: "reseatCode", userId: s.players.Sam.w.userId });
  assert.equal(p.last("reseatCode"), undefined);
  assert.match(p.last("error").error, /Only the DM/);
  s.dm.say({ t: "reseatCode", userId: s.dmW.userId }); assert.equal(s.dm.last("reseatCode"), undefined, "not for the DM seat");
  s.dm.say({ t: "reseatCode", userId: "nobody" }); assert.equal(s.dm.last("reseatCode"), undefined);
  const stranger = client(w.tables); stranger.say({ t: "reseatCode", userId: s.players.Pat.w.userId });
  assert.equal(stranger.last("reseatCode"), undefined);
});

test("the other players are sent no code, no token and nothing new; the code is held as a hash", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  const sam = s.players.Sam.c, mark = sam.got.length;
  assert.equal(sam.got.length, mark, "giving a code sends the others nothing");
  const n = reseat(w, s.code, g.code);
  const text = JSON.stringify(sam.got.slice(mark));
  assert.equal(text.includes(g.code), false);
  assert.equal(text.includes(n.last("welcome").token), false);
  assert.equal(text.includes("reseat"), false);
  for (const text of Object.values(w.saved)) assert.equal(text.includes(g.code), false, "the save holds a hash, not the code");
  assert.equal(JSON.parse(w.saved[s.code]).members.some((m) => m.reseat), false, "a used code leaves nothing behind");
  const g2 = giveCode(s, "Sam");
  const held = JSON.parse(w.saved[s.code]).members.find((m) => m.id === s.players.Sam.w.userId).reseat;
  assert.match(held.hash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(held).includes(g2.code), false);
});

test("failure budgets: per address, then per table; a good DM and a good player are never counted", () => {
  const w = world({ limits: { reseatMemberFailures: 99 } }); const s = seated(w);
  const g = giveCode(s);
  const addr = "10.9.9.9";
  for (let i = 0; i < DEFAULT_LIMITS.reseatFailures; i++) assert.equal(reseat(w, s.code, "ABCDEFGH", { addr }).last("error").error, RESEAT_REFUSED);
  assert.equal(reseat(w, s.code, g.code, { addr }).last("error").error, LIMIT_MESSAGE, "the address is held, even with the right code");
  assert.ok(reseat(w, s.code, g.code).last("welcome"), "another address is not held");
});

test("the table lockout refuses the right code in the same sentence until the window ends", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  for (let i = 0; i < DEFAULT_LIMITS.reseatMemberFailures; i++) reseat(w, s.code, g.code.slice(0, 2) + "AAAAAAAA", { addr: `10.6.0.${i}` });
  const locked = reseat(w, s.code, g.code);
  assert.deepEqual(locked.got, [{ t: "error", error: RESEAT_REFUSED }]);
  w.clock.t += DEFAULT_LIMITS.failureWindowMs + 1;
  assert.ok(reseat(w, s.code, g.code).last("welcome"), "good once the window has passed");
});

test("a good player is not counted: reseats do not use up the budgets", () => {
  const w = world({ limits: { reseatFailures: 2, reseatMemberFailures: 2 } }); const s = seated(w);
  for (let i = 0; i < 4; i++) { const g = giveCode(s, i % 2 ? "Sam" : "Pat"); assert.ok(reseat(w, s.code, g.code, { addr: "10.8.8.8" }).last("welcome")); }
});

test("nothing secret is logged", () => {
  const w = world(); const s = seated(w);
  const lines = []; const real = console.error; console.error = (...a) => lines.push(a.join(" "));
  try { const g = giveCode(s); reseat(w, s.code, "ABCDEFGH"); reseat(w, s.code, g.code); s.dm.say({ t: "signOut", key: s.dmW.deskKey }); }
  finally { console.error = real; }
  assert.deepEqual(lines, []);
});

test("a seat code survives a restart of the table; one that is out of date or damaged is dropped on load", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  const file = JSON.parse(w.saved[s.code]);
  const again = createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [JSON.parse(JSON.stringify(file))] });
  const c = client(again); c.say({ t: "reseat", code: s.code, reseat: g.code });
  assert.ok(c.last("welcome"));
  const bad = JSON.parse(w.saved[s.code]); bad.members[1].reseat = { salt: 1, hash: "zz", expires: w.clock.t + 1e9 };
  const t2 = createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [bad] });
  assert.equal(t2.get(s.code).members[1].reseat, undefined);
});

// ---- "sign out other devices" reaches the seats ----
test("sign out rotates the DM seat's token and closes its other sockets; the asker stays seated with the new token", () => {
  const w = world(); const s = seated(w);
  const other = client(w.tables); other.say({ t: "resume", code: s.code, token: s.dmW.token });      // a second window of the DM (the "stolen" one)
  assert.ok(other.last("welcome"));
  s.dm.say({ t: "signOut", key: s.dmW.deskKey });
  assert.ok(s.dm.last("signedOut").key);
  assert.equal(other.closed, true);
  assert.equal(other.last("error").error, SIGNED_OUT);
  assert.equal(s.dm.closed, false, "the asker stays");
  const fresh = s.dm.last("welcome");
  assert.ok(fresh && fresh.token !== s.dmW.token, "the asker is given the new token");
  const thief = client(w.tables); thief.say({ t: "resume", code: s.code, token: s.dmW.token });
  assert.equal(thief.last("welcome"), undefined, "the old DM token is dead");
  const back = client(w.tables); back.say({ t: "resume", code: s.code, token: fresh.token });
  assert.equal(back.last("welcome").role, "dm");
  // players are untouched: no close, same token
  assert.equal(s.players.Pat.c.closed, false);
  const pat = client(w.tables); pat.say({ t: "resume", code: s.code, token: s.players.Pat.w.token });
  assert.ok(pat.last("welcome"));
});

test("sign out from a connection that is not seated closes every DM socket of the desk's tables", () => {
  const w = world(); const s = seated(w);
  const asker = client(w.tables); asker.say({ t: "signOut", key: s.dmW.deskKey });
  assert.equal(s.dm.closed, true);
  assert.equal(s.dm.last("error").error, SIGNED_OUT);
  assert.equal(asker.closed, false);
  const lobby = s.players.Pat.c.last("lobby");
  assert.equal(lobby.members.find((m) => m.role === "dm").online, false, "the players see what any DM leaving shows");
  const back = client(w.tables); back.say({ t: "open", code: s.code, key: asker.last("signedOut").key });
  assert.equal(back.last("welcome").role, "dm", "the desk still opens its table with the new key");
  assert.notEqual(back.last("welcome").token, s.dmW.token);
});

// ---- scripts/own.mjs ----
const ownWorld = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-own-")); dirs.push(dir);
  const desks = createDesks({ dir, log() {} });
  const a = desks.create(), b = desks.create();
  writeFileSync(join(dir, "ABC234.json"), JSON.stringify({ code: "ABC234", members: [], state: {} }));
  writeFileSync(join(dir, "XYZ567.json"), JSON.stringify({ code: "XYZ567", members: [], state: {}, owner: a.id }));
  desks.addTable(a.id, "XYZ567");
  const run = (...args) => { const out = [], err = []; const code = own([...args, "--data", dir], {}, (l) => out.push(l), (l) => err.push(l)); return { code, out: out.join("\n"), err: err.join("\n") }; };
  return { dir, a, b, run, read: (c) => JSON.parse(readFileSync(join(dir, `${c}.json`), "utf8")), fresh: () => createDesks({ dir, log() {} }) };
};

test("own.mjs assigns an unowned table to a desk, whole file then rename", () => {
  const o = ownWorld();
  const r = o.run("abc234", o.b.id);
  assert.equal(r.code, 0, r.err);
  assert.equal(o.read("ABC234").owner, o.b.id);
  assert.deepEqual(o.fresh().tables(o.b.id), ["ABC234"]);
  assert.deepEqual(readdirSync(o.dir).filter((n) => n.endsWith(".tmp")), [], "no temporary file is left");
  assert.equal(o.read("ABC234").members.length, 0, "the rest of the save is as it was");
});

test("own.mjs refuses an owned table without --force, a missing desk, a missing table and a damaged save", () => {
  const o = ownWorld();
  assert.equal(o.run("XYZ567", o.b.id).code, 1);
  assert.equal(o.read("XYZ567").owner, o.a.id);
  assert.deepEqual(o.fresh().tables(o.b.id), []);
  assert.equal(o.run("ABC234", "nope").code, 1);
  assert.equal(o.read("ABC234").owner, undefined);
  assert.equal(o.run("QQQQQQ", o.b.id).code, 1);
  assert.equal(o.run("ABC234").code, 1, "usage");
  writeFileSync(join(o.dir, "BAD234.json"), "{ not json");
  const bad = o.run("BAD234", o.b.id);
  assert.equal(bad.code, 1);
  assert.equal(readFileSync(join(o.dir, "BAD234.json"), "utf8"), "{ not json", "a damaged save is left alone");
  assert.equal(o.fresh().tables(o.b.id).includes("BAD234"), false);
});

test("own.mjs --force moves a table from one desk to another; it finds an archived table; it prints no key", () => {
  const o = ownWorld();
  const r = o.run("XYZ567", o.b.id, "--force");
  assert.equal(r.code, 0, r.err);
  assert.equal(o.read("XYZ567").owner, o.b.id);
  const d = o.fresh();
  assert.deepEqual(d.tables(o.b.id), ["XYZ567"]);
  assert.deepEqual(d.tables(o.a.id), []);
  mkdirSync(join(o.dir, "archive", "DEF345"), { recursive: true });
  writeFileSync(join(o.dir, "archive", "DEF345", "DEF345.json"), JSON.stringify({ code: "DEF345", members: [] }));
  assert.equal(o.run("DEF345", o.a.id).code, 0);
  assert.equal(JSON.parse(readFileSync(join(o.dir, "archive", "DEF345", "DEF345.json"), "utf8")).owner, o.a.id);
  assert.equal((r.out + r.err).includes(o.a.key ?? "\0"), false);
});

test("a seat code on a DM member (a hand-edited save) seats nobody", () => {
  const w = world(); const s = seated(w);
  const dmM = w.tables.get(s.code).members.find((m) => m.role === "dm");
  const code = "ABCDEFGH", salt = "ab";
  dmM.reseat = { salt, hash: createHash("sha256").update(salt).update(":").update(code).digest("hex"), expires: w.clock.t + 1e6 };
  const c = reseat(w, s.code, code);
  assert.deepEqual(c.got, [{ t: "error", error: RESEAT_REFUSED }]);
});

test("sign out that cannot end every seat answers an error, changes no key, and works when tried again", () => {
  const w = world(); const s = seated(w);
  const t = w.tables.get(s.code);
  const real = t.members; let boom = true;
  Object.defineProperty(t, "members", { configurable: true, get() { if (boom) throw new Error("disk"); return real; }, set(v) { Object.defineProperty(t, "members", { value: v, writable: true, configurable: true }); } });
  const lines = []; const log = console.error; console.error = (...a) => lines.push(a.join(" "));
  const asker = client(w.tables);
  try { asker.say({ t: "signOut", key: s.dmW.deskKey }); } finally { console.error = log; }
  assert.deepEqual(asker.got, [{ t: "error", error: SIGNOUT_FAILED }]);
  assert.ok(w.desks.authenticate(s.dmW.deskKey), "the key still works");
  assert.equal(lines.some((l) => l.includes(s.dmW.deskKey) || l.includes(s.dmW.token)), false);
  boom = false;
  const again = client(w.tables); again.say({ t: "signOut", key: s.dmW.deskKey });
  assert.ok(again.last("signedOut").key);
});

test("own.mjs takes a desk id that begins with \"--\", and no unknown option for a table code or an extra word", () => {
  const o = ownWorld();
  const id = "--" + o.b.id.slice(2);      // one id in 4096 begins so
  const file = join(o.dir, "desks.json");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(o.b.id, id));
  const r = o.run("ABC234", id);
  assert.equal(r.code, 0, r.err);
  assert.equal(o.read("ABC234").owner, id);
  for (const args of [["--help"], ["--help", o.a.id], ["--forse", "XYZ567", o.b.id], ["XYZ567", o.b.id, "--forse"]]) {
    const bad = o.run(...args);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /^Usage:/, args.join(" "));
  }
  assert.equal(o.read("XYZ567").owner, o.a.id);
});

test("own.mjs keeps the table file's mode", () => {
  const o = ownWorld();
  chmodSync(join(o.dir, "ABC234.json"), 0o640);
  assert.equal(o.run("ABC234", o.b.id).code, 0);
  assert.equal(statSync(join(o.dir, "ABC234.json")).mode & 0o777, 0o640);
});

// ---- #1296: a bad guess is charged to the member it names, and an unknown part is charged to the address alone ----
test("a bad code for member A does not lock member B's code (the lockout is per member)", () => {
  const w = world({ limits: { reseatFailures: 99 } }); const s = seated(w);
  const a = giveCode(s, "Pat"), b = giveCode(s, "Sam");
  assert.notEqual(a.code.slice(0, 2), b.code.slice(0, 2), "two live codes at a table carry different member parts");
  for (let i = 0; i < DEFAULT_LIMITS.reseatMemberFailures; i++) reseat(w, s.code, a.code.slice(0, 2) + "AAAAAAAA", { addr: `10.5.0.${i}` });
  assert.deepEqual(reseat(w, s.code, a.code).got, [{ t: "error", error: RESEAT_REFUSED }], "A is locked, in the same sentence");
  assert.ok(reseat(w, s.code, b.code).last("welcome"), "B is not");
});

test("an unknown member part is refused as a wrong secret is, charged to the address and to no member", () => {
  const w = world({ limits: { reseatFailures: 4 } }); const s = seated(w);
  const a = giveCode(s, "Pat");
  const used = [a.code.slice(0, 2)];
  const other = ["AB", "AC", "AD", "AE", "AF", "AG"].find((x) => !used.includes(x));
  const addr = "10.4.0.1";
  const unknown = reseat(w, s.code, other + "AAAAAAAA", { addr });
  const wrong = reseat(w, s.code, a.code.slice(0, 2) + "AAAAAAAA", { addr });
  assert.deepEqual(unknown.got, wrong.got, "the same frame");
  assert.deepEqual(unknown.got, [{ t: "error", error: RESEAT_REFUSED }]);
  // many unknown parts from many addresses never lock A: nothing is charged to a member
  for (let i = 0; i < 3 * DEFAULT_LIMITS.reseatMemberFailures; i++) reseat(w, s.code, other + "AAAAAAAA", { addr: `10.4.1.${i}` });
  assert.ok(reseat(w, s.code, a.code).last("welcome"), "A's code still works");
  // the address budget is spent by both kinds
  reseat(w, s.code, other + "AAAAAAAA", { addr }); reseat(w, s.code, other + "AAAAAAAA", { addr });
  assert.equal(reseat(w, s.code, a.code, { addr }).last("error").error, LIMIT_MESSAGE, "the address is held");
});

test("a code in the older shape (eight characters, no member part) is refused, and one saved without a part is dropped at load", () => {
  const w = world(); const s = seated(w);
  const g = giveCode(s);
  assert.equal(reseat(w, s.code, g.code.slice(2)).last("error").error, RESEAT_REFUSED);
  const file = JSON.parse(w.saved[s.code]); delete file.members.find((m) => m.reseat).reseat.part;
  const t2 = createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [file] });
  assert.equal(t2.get(s.code).members.some((m) => m.reseat), false);
});

// ---- #1296: sign out does not restore archived tables; their DM tokens die when they are next read in ----
test("sign out leaves archived tables alone, and an old DM token for one is dead once it is restored", () => {
  const w = world(); const s = seated(w);
  const file = JSON.parse(w.saved[s.code]);
  // the table goes to the archive: out of memory, restorable by code only
  let restores = 0; const archive = new Set([s.code]);
  const lone = (restore) => createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [], index: () => [], loadOne: (c) => (c === s.code ? JSON.parse(JSON.stringify(file)) : null), archived: () => [...archive], restore: (c) => { restores++; archive.delete(c); return true; }, save: (t) => { w.saved[t.code] = JSON.stringify(t); } });
  const server = lone();
  const asker = client(server); asker.say({ t: "signOut", key: s.dmW.deskKey });
  assert.ok(asker.last("signedOut"), "it finished");
  assert.equal(restores, 0, "no archived table was restored for it");
  assert.equal(server.size(), 0, "none was loaded");
  const thief = client(server); thief.say({ t: "resume", code: s.code, token: s.dmW.token });
  assert.equal(thief.last("welcome"), undefined, "the old DM token is refused");
  assert.equal(restores, 1);
  const back = client(server); back.say({ t: "open", code: s.code, key: asker.last("signedOut").key });
  const wl = back.last("welcome"); assert.equal(wl.role, "dm"); assert.notEqual(wl.token, s.dmW.token);
  const again = client(server); again.say({ t: "resume", code: s.code, token: wl.token });
  assert.ok(again.last("welcome"), "the new token is not rotated again by a later read-in");
  assert.equal(JSON.parse(w.saved[s.code]).gen, w.desks.generation(JSON.parse(w.saved[s.code]).owner), "the table says which generation its tokens are from");
  // players' tokens are untouched
  const pat = client(server); pat.say({ t: "resume", code: s.code, token: s.players.Pat.w.token });
  assert.ok(pat.last("welcome"));
});

test("a failed sign-out, then the table archived, then a good sign-out: a DM token got in between is dead when the table comes back", () => {
  const w = world(); const s = seated(w);
  const asker = client(w.tables);
  const real = w.desks.signOutOthers; w.desks.signOutOthers = () => { throw new Error("disk full"); };
  const log = console.error; console.error = () => {};
  try { asker.say({ t: "signOut", key: s.dmW.deskKey }); } finally { console.error = log; w.desks.signOutOthers = real; }
  assert.equal(asker.last("signedOut"), undefined, "the first attempt failed, the desk key still works");
  // the old (thief's) device opens the table with the desk key and keeps the DM token it is given
  const thief = client(w.tables); thief.say({ t: "open", code: s.code, key: s.dmW.deskKey });
  const held = thief.last("welcome").token;
  // from here the table is archived: only its save remains, and the server that signs out does not load it
  const kept = JSON.parse(w.saved[s.code]);
  const archive = new Set([s.code]);
  const server = createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [], index: () => [], loadOne: () => JSON.parse(JSON.stringify(kept)), archived: () => [...archive], restore: (c) => { archive.delete(c); return true; }, save: () => {} });
  const again = client(server); again.say({ t: "signOut", key: s.dmW.deskKey });
  assert.ok(again.last("signedOut"), "the retry succeeded");
  const late = client(server); late.say({ t: "resume", code: s.code, token: held });
  assert.equal(late.last("welcome"), undefined, "the token the thief got between is refused");
});

test("a table whose generation differs from its desk's, either way, has its DM tokens replaced on load", () => {
  const w = world(); const s = seated(w);
  const file = JSON.parse(w.saved[s.code]); file.gen = 7;
  const t2 = createTables({ seed: () => 5, desks: w.desks, now: () => w.clock.t, load: () => [file] });
  assert.notEqual(t2.get(s.code).members.find((m) => m.role === "dm").token, s.dmW.token);
  assert.equal(t2.get(s.code).gen, w.desks.generation(file.owner));
});
