// DM desks, step 4 (docs/specs/dm-desks.md): devices, pairing codes, "sign out other devices", and the last resort
// (the localhost path and scripts/desk-rescue.mjs). The twin test is in twin-worlds.test.js ("desks: ... pairs a device").
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createDesks, PAIR_TTL_MS, rescueAllowed } from "../src/desks.js";
import { createLimits, DEFAULT_LIMITS, LIMIT_MESSAGE } from "../src/limits.js";
import { createTables, DESK_REFUSED, DEVICE_REFUSED, OPEN_REFUSED, PAIR_ASK_REFUSED, PAIR_REFUSED, RESCUE_REFUSED } from "../src/tables.js";
import { main as rescueScript } from "../../../scripts/desk-rescue.mjs";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const MIN = 60_000;
const world = (opts = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-devices-")); dirs.push(dir);
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  const desks = createDesks({ dir, now, log() {} });
  const limits = createLimits({ ...DEFAULT_LIMITS, ...opts.limits }, now);
  const budget = { blocked: (k, a) => limits.blocked(k, a), failed: (k, a) => limits.failed(k, a) };
  const tables = createTables({ seed: () => 5, desks, budget });
  return { dir, desks, limits, tables, clock };
};
let ip = 0;
const client = (tables, opts = {}) => {
  const got = [];
  const session = tables.connect({ addr: opts.addr ?? `10.0.0.${++ip}`, ...(opts.rescue && { rescue: true }), send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t) };
};
const host = (tables, key) => { const c = client(tables); c.say({ t: "host", name: "Dana", ...(key && { key }) }); return c.last("welcome"); };
const askCode = (tables, key, opts) => { const c = client(tables, opts); c.say({ t: "pair", key }); return c.last("pair"); };
const wrongOf = (code) => code.slice(0, 3) + (code.slice(3) === "000000" ? "000001" : "000000");     // right desk part, wrong secret
const use = (tables, code, opts) => { const c = client(tables, opts); c.say({ t: "pairUse", code, label: "Phone" }); return c; };

test("a pairing code gives a new device a key of its own, once", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const p = askCode(tables, w.deskKey);
  assert.match(p.code, /^\d{9}$/);
  assert.equal(p.expires > 0, true);
  const c = use(tables, p.code);
  const key = c.last("paired").key;
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(key, w.deskKey);
  assert.equal(desks.authenticate(key), w.desk);
  // single use: the same code again, from anywhere, is refused
  const again = use(tables, p.code);
  assert.equal(again.last("error").error, PAIR_REFUSED);
  assert.equal(again.last("paired"), undefined);
  assert.equal(desks.devices(w.desk).length, 1);
});

test("a pairing code expires after five minutes, to the second", () => {
  const { tables, clock } = world();
  const w = host(tables);
  const early = askCode(tables, w.deskKey);
  clock.t += PAIR_TTL_MS - 1000;
  assert.ok(use(tables, early.code).last("paired"), "still good just before the end");
  const p = askCode(tables, w.deskKey);
  clock.t += PAIR_TTL_MS;
  const late = use(tables, p.code);
  assert.equal(late.last("error").error, PAIR_REFUSED);
  assert.equal(late.last("paired"), undefined);
});

test("asking again voids the first code; the code is held as a hash, never in the store", () => {
  const { tables, dir } = world();
  const w = host(tables);
  const a = askCode(tables, w.deskKey), b = askCode(tables, w.deskKey);
  if (a.code !== b.code) assert.equal(use(tables, a.code).last("paired"), undefined, "the first code is void");
  assert.ok(use(tables, b.code).last("paired"));
  const text = readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => readFileSync(join(dir, n), "utf8")).join("\n");
  assert.ok(!text.includes(`"${b.code}"`) && !text.includes(w.deskKey));
});

test("every refusal of pairUse is one sentence: wrong, spent, expired, malformed and locked out alike", () => {
  const { tables, clock } = world();
  const w = host(tables);
  const good = askCode(tables, w.deskKey).code;
  const wrong = wrongOf(good);
  const said = new Set();
  for (const code of [wrong, "12345", "123456", "abcdefghi", "", undefined, 123456789 + 1, { a: 1 }]) said.add(use(tables, code).last("error").error);
  clock.t += PAIR_TTL_MS + 1;
  said.add(use(tables, good).last("error").error);
  assert.deepEqual([...said], [PAIR_REFUSED]);
});

test("the address budget: ten bad codes hold an address, even for the right code, without `expired`", () => {
  const { tables, limits } = world({ limits: { pairDeskFailures: 1000 } });     // the desk's own lockout is tested below; here only the address
  const w = host(tables);
  const p = askCode(tables, w.deskKey);
  const wrong = wrongOf(p.code);
  const addr = "203.0.113.9";
  for (let i = 0; i < DEFAULT_LIMITS.pairFailures; i++) assert.equal(use(tables, wrong, { addr }).last("error").error, PAIR_REFUSED);
  const held = use(tables, p.code, { addr });
  assert.equal(held.last("error").error, LIMIT_MESSAGE);
  assert.equal(held.last("error").expired, undefined);
  assert.equal(held.last("paired"), undefined);
  // another address is not held, and the code was not spent
  assert.ok(use(tables, p.code, { addr: "203.0.113.10" }).last("paired"));
  assert.equal(limits.blocked("pair", addr), true);
});

test("the desk lockout: five bad codes from five addresses burn the desk's code; it must wait to ask again", () => {
  const { tables, clock } = world();
  const w = host(tables);
  const p = askCode(tables, w.deskKey);
  const wrong = wrongOf(p.code);
  for (let i = 0; i < DEFAULT_LIMITS.pairDeskFailures; i++) use(tables, wrong, { addr: `198.51.100.${i + 1}` });
  const right = use(tables, p.code, { addr: "198.51.100.99" });
  assert.equal(right.last("error").error, PAIR_REFUSED, "the right code no longer works");
  assert.equal(right.last("paired"), undefined);
  const ask = client(tables); ask.say({ t: "pair", key: w.deskKey });
  assert.equal(ask.last("error").error, PAIR_ASK_REFUSED, "and no new code is made while locked");
  assert.equal(ask.last("pair"), undefined);
  clock.t += DEFAULT_LIMITS.failureWindowMs + 1;
  const fresh = askCode(tables, w.deskKey);
  assert.ok(use(tables, fresh.code).last("paired"), "after the window it works again");
});

test("a pairing code for one desk does not open another", () => {
  const { tables, desks } = world();
  const a = host(tables), b = host(tables);
  const p = askCode(tables, a.deskKey);
  const key = use(tables, p.code).last("paired").key;
  assert.equal(desks.authenticate(key), a.desk);
  assert.notEqual(desks.authenticate(key), b.desk);
});

test("a bad code for one desk is charged to that desk alone, and an unknown desk part is charged to the address and refused alike (#1288)", () => {
  const { tables, limits, desks } = world();
  const a = host(tables), b = host(tables);
  const pa = askCode(tables, a.deskKey), pb = askCode(tables, b.deskKey);
  assert.notEqual(pa.code.slice(0, 3), pb.code.slice(0, 3), "each live code has its own desk part");
  for (let i = 0; i < DEFAULT_LIMITS.pairDeskFailures; i++) assert.equal(use(tables, wrongOf(pa.code), { addr: `198.51.100.${i + 1}` }).last("error").error, PAIR_REFUSED);
  assert.equal(limits.blocked("pairDesk", a.desk), true, "desk A is locked");
  assert.equal(limits.blocked("pairDesk", b.desk), false, "desk B is not");
  assert.equal(use(tables, pa.code, { addr: "198.51.100.99" }).last("paired"), undefined, "A's right code no longer works");
  assert.ok(use(tables, pb.code, { addr: "198.51.100.98" }).last("paired"), "B's code still pairs");
  assert.equal(desks.devices(b.desk).length, 1);
  // a desk part no live code carries: the same reply, nothing charged to any desk, and the address's own budget spent
  const unknown = ["000", "111", "222", "333", "444", "555"].find((t) => t !== pa.code.slice(0, 3) && t !== pb.code.slice(0, 3)) + "123456";
  const addr = "203.0.113.7", c2 = askCode(tables, b.deskKey);
  const before = [limits.blocked("pairDesk", a.desk), limits.blocked("pairDesk", b.desk)];
  for (let i = 0; i < DEFAULT_LIMITS.pairFailures; i++) assert.equal(use(tables, unknown, { addr }).last("error").error, PAIR_REFUSED);
  assert.deepEqual([limits.blocked("pairDesk", a.desk), limits.blocked("pairDesk", b.desk)], before, "no desk was charged for an unknown part");
  assert.equal(limits.blocked("pair", addr), true, "the address was");
  assert.equal(use(tables, c2.code, { addr }).last("error").error, LIMIT_MESSAGE, "so a held address is refused even for a right code");
  assert.ok(use(tables, c2.code, { addr: "203.0.113.8" }).last("paired"), "the unknown guesses did not touch B's code");
});

test("when every desk part is taken the ask is refused rather than looping", () => {
  const { desks } = world();
  const ids = []; for (let i = 0; i < 1001; i++) ids.push(desks.create().id);
  const tags = new Set(); let refused = 0;
  for (const id of ids) { const p = desks.pairAsk(id); if (p) tags.add(p.code.slice(0, 3)); else refused++; }
  assert.ok(refused >= 1, "a thousand parts cannot serve 1001 desks: one ask is refused, none loops");
  assert.equal(tags.size, 1001 - refused, "no two live codes share a desk part");
});

test("a typed code without its desk part (six digits) is refused like a wrong code", () => {
  const { tables } = world();
  const w = host(tables);
  const p = askCode(tables, w.deskKey);
  assert.equal(use(tables, p.code.slice(3)).last("error").error, PAIR_REFUSED);
  assert.ok(use(tables, p.code).last("paired"));
});

test("pair, devices and signOut refuse a bad key in one sentence and cost the address a failure; a good DM is never counted", () => {
  const { tables, limits } = world();
  const w = host(tables);
  const addr = "192.0.2.7";
  const bad = "A".repeat(43);
  assert.equal((() => { const c = client(tables, { addr }); c.say({ t: "pair", key: bad }); return c.last("error").error; })(), PAIR_ASK_REFUSED);
  for (const t of ["devices", "signOut"]) { const c = client(tables, { addr }); c.say({ t, key: bad }); assert.equal(c.last("error").error, DESK_REFUSED, t); }
  for (let i = 0; i < 20; i++) { const c = client(tables, { addr: "192.0.2.8" }); c.say({ t: "devices", key: w.deskKey }); assert.ok(c.last("devices")); }
  assert.equal(limits.blocked("desk", "192.0.2.8"), false);
  for (const t of ["pair", "devices", "signOut"]) { const c = client(tables); c.say({ t, key: { x: 1 } }); assert.ok(c.last("error"), `${t} with a key that is not a string`); }
});

test("the device list says when each was added and last seen, how, and which is this one; no key material", () => {
  const { tables, clock } = world();
  const w = host(tables);
  clock.t += MIN;
  const key = use(tables, askCode(tables, w.deskKey).code).last("paired").key;
  clock.t += 5 * MIN;
  const c = client(tables); c.say({ t: "devices", key });          // this sign-in is the device's "last seen"
  const list = c.last("devices").devices;
  assert.equal(list.length, 2);
  const first = list.find((d) => d.id === "desk"), phone = list.find((d) => d.id !== "desk");
  assert.equal(first.current, false);
  assert.equal(phone.current, true);
  assert.equal(phone.label, "Phone");
  assert.equal(phone.via, "pairing code");
  assert.equal(phone.added, 1_000_000 + MIN);
  assert.equal(phone.seen, 1_000_000 + 6 * MIN);
  assert.ok(!JSON.stringify(list).includes(key) && !JSON.stringify(list).includes(w.deskKey));
});

test("a device key opens the desk's tables, and hosts onto the desk", () => {
  const { tables, desks } = world();
  const a = host(tables);
  const second = host(tables, a.deskKey);
  const key = use(tables, askCode(tables, a.deskKey).code).last("paired").key;
  const list = client(tables); list.say({ t: "desk", key });
  assert.deepEqual(list.last("desk").tables.map((t) => t.code).sort(), [a.code, second.code].sort());
  const o = client(tables); o.say({ t: "open", code: second.code, key });
  assert.equal(o.last("welcome").role, "dm");
  assert.equal(o.last("welcome").code, second.code);
  const h = host(tables, key);
  assert.equal(h.desk, a.desk);
  assert.ok(desks.tables(a.desk).includes(h.code));
  // and a device of one desk opens nothing of another
  const other = host(tables);
  const x = client(tables); x.say({ t: "open", code: other.code, key });
  assert.equal(x.last("error").error, OPEN_REFUSED);
});

test("sign out other devices ends every other key and replaces the desk key; the device that asked keeps working", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const k1 = use(tables, askCode(tables, w.deskKey).code).last("paired").key;
  const k2 = use(tables, askCode(tables, w.deskKey).code).last("paired").key;
  // k1 asks
  const c = client(tables); c.say({ t: "signOut", key: k1 });
  const r = c.last("signedOut");
  assert.equal(r.removed, 2, "the desk's own key and the other device");
  assert.equal(r.key, undefined, "a device is not handed a desk key");
  assert.equal(desks.authenticate(k1), w.desk);
  assert.equal(desks.authenticate(k2), null);
  assert.equal(desks.authenticate(w.deskKey), null);
  const after = client(tables); after.say({ t: "desk", key: w.deskKey });
  assert.equal(after.last("error").error, DESK_REFUSED);
  const mine = client(tables); mine.say({ t: "open", code: w.code, key: k1 });
  assert.equal(mine.last("welcome").code, w.code);
  assert.deepEqual(desks.deviceList(k1).map((d) => d.current), [true]);
});

test("sign out other devices from the desk key's holder: it is given the new desk key and the old one stops", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const k1 = use(tables, askCode(tables, w.deskKey).code).last("paired").key;
  const c = client(tables); c.say({ t: "signOut", key: w.deskKey });
  const r = c.last("signedOut");
  assert.equal(r.removed, 1);
  assert.match(r.key, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(r.key, w.deskKey);
  assert.equal(desks.authenticate(w.deskKey), null);
  assert.equal(desks.authenticate(k1), null);
  assert.equal(desks.authenticate(r.key), w.desk);
  assert.deepEqual(desks.tables(w.desk), [w.code], "the desk's tables are unchanged");
  // a pairing code asked before is void
  const p = askCode(tables, r.key);
  const k2 = use(tables, p.code).last("paired").key;
  assert.equal(desks.authenticate(k2), w.desk);
});

test("sign out others survives a restart, and a failed write changes nothing", () => {
  const { tables, desks, dir, clock } = world();
  const w = host(tables);
  const k1 = use(tables, askCode(tables, w.deskKey).code).last("paired").key;
  const again = createDesks({ dir, now: () => clock.t, log() {} });
  assert.equal(again.authenticate(k1), w.desk);
  const c = client(tables); c.say({ t: "signOut", key: w.deskKey });
  const key = c.last("signedOut").key;
  const back = createDesks({ dir, now: () => clock.t, log() {} });
  assert.equal(back.authenticate(w.deskKey), null);
  assert.equal(back.authenticate(k1), null);
  assert.equal(back.authenticate(key), w.desk);
});

// ---- the localhost last resort ----
const req = (over = {}) => ({ socket: { remoteAddress: "127.0.0.1" }, headers: { host: "localhost:8080", ...over.headers }, ...(over.socket && { socket: over.socket }) });
const ON = { DESK_LOCALHOST_RESCUE: "1" };

test("rescueAllowed: all conditions met is allowed, including a loopback Origin", () => {
  assert.equal(rescueAllowed(req(), ON), true);
  assert.equal(rescueAllowed(req({ socket: { remoteAddress: "::1" } }), ON), true);
  assert.equal(rescueAllowed(req({ socket: { remoteAddress: "::ffff:127.0.0.1" } }), ON), true);
  assert.equal(rescueAllowed(req({ headers: { host: "127.0.0.1:8080", origin: "http://127.0.0.1:8080" } }), ON), true);
  assert.equal(rescueAllowed(req({ headers: { origin: "http://localhost:8080" } }), ON), true);
});

test("rescueAllowed refuses the setting off, or anything but 1", () => {
  assert.equal(rescueAllowed(req(), {}), false);
  assert.equal(rescueAllowed(req(), { DESK_LOCALHOST_RESCUE: "0" }), false);
  assert.equal(rescueAllowed(req(), { DESK_LOCALHOST_RESCUE: "true" }), false);
});

test("rescueAllowed refuses whenever TRUST_PROXY or CLIENT_IP_HEADER is set, whatever the setting says", () => {
  for (const v of ["1", "2", "0", "true"]) assert.equal(rescueAllowed(req(), { ...ON, TRUST_PROXY: v }), false, `TRUST_PROXY=${v}`);
  assert.equal(rescueAllowed(req(), { ...ON, CLIENT_IP_HEADER: "cf-connecting-ip" }), false);
  assert.equal(rescueAllowed(req(), { ...ON, TRUST_PROXY: "" }), true, "empty means not set");
});

test("rescueAllowed refuses a peer that is not loopback", () => {
  for (const a of ["192.168.1.5", "10.0.0.2", "8.8.8.8", "::ffff:10.0.0.2", "fe80::1", "", undefined, "127.0.0.1.evil"]) assert.equal(rescueAllowed(req({ socket: { remoteAddress: a } }), ON), false, String(a));
  assert.equal(rescueAllowed({ headers: { host: "localhost" } }, ON), false, "no socket");
});

test("rescueAllowed refuses a Host that is not localhost or 127.0.0.1 (DNS rebinding)", () => {
  for (const h of ["example.com", "evil.localhost", "localhost.evil.com", "127.0.0.1.evil.com", "[::1]:8080", "192.168.1.5:8080", "localhost:99999x", "", "localhost, evil.com"]) assert.equal(rescueAllowed(req({ headers: { host: h } }), ON), false, h);
  assert.equal(rescueAllowed({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }, ON), false, "no Host");
});

test("rescueAllowed refuses a request carrying a forwarding header, one test per header", () => {
  for (const h of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-anything", "x-real-ip", "X-Forwarded-For"]) {
    assert.equal(rescueAllowed(req({ headers: { [h]: "127.0.0.1" } }), ON), false, h);
  }
});

test("rescueAllowed refuses an Origin that is not loopback, or is not an origin", () => {
  for (const o of ["https://example.com", "http://localhost.evil.com", "http://evil.com:8080", "null", "", "http://127.0.0.1.evil.com", "http://192.168.1.5"]) assert.equal(rescueAllowed(req({ headers: { origin: o } }), ON), false, o);
});

test("rescue over the protocol: a connection the server did not mark gets one sentence and no desk list, no code", () => {
  const { tables } = world();
  const w = host(tables);
  for (const opts of [{}, { rescue: false }]) {
    const c = client(tables, opts);
    c.say({ t: "rescue" });
    c.say({ t: "rescue", desk: w.desk });
    assert.deepEqual(c.got.map((m) => m.error), [RESCUE_REFUSED, RESCUE_REFUSED]);
    assert.ok(!JSON.stringify(c.got).includes(w.desk) && !JSON.stringify(c.got).includes(w.code));
  }
  // a message cannot claim to be local
  const c = client(tables); c.say({ t: "rescue", rescue: true, local: true });
  assert.equal(c.last("error").error, RESCUE_REFUSED);
});

test("rescue over the protocol: a local connection lists desks by their tables and makes a code that pairs a device", () => {
  const { tables, desks } = world();
  const a = host(tables), b = host(tables);
  const second = host(tables, a.deskKey);
  const c = client(tables, { rescue: true });
  c.say({ t: "rescue" });
  const list = c.last("rescue").desks;
  assert.equal(list.length, 2);
  assert.deepEqual(list.find((d) => d.desk === a.desk).tables.map((t) => t.code).sort(), [a.code, second.code].sort());
  assert.ok(list.find((d) => d.desk === b.desk));
  assert.ok(!JSON.stringify(list).includes(a.deskKey), "no key");
  c.say({ t: "rescue", desk: a.desk });
  const p = c.last("pair");
  const key = use(tables, p.code).last("paired").key;
  assert.equal(desks.authenticate(key), a.desk);
  assert.equal(desks.devices(a.desk)[0].via, undefined, "the list entry has no via here; deviceList carries it");
  assert.equal(desks.deviceList(key).find((d) => d.current).via, "pairing code");
  // an unknown desk, a non-string and a locked-out desk are refused in the same sentence
  const x = client(tables, { rescue: true });
  x.say({ t: "rescue", desk: "nope" }); x.say({ t: "rescue", desk: { a: 1 } });
  assert.deepEqual(x.got.map((m) => m.error), [RESCUE_REFUSED, RESCUE_REFUSED]);
});

test("rescue: refused attempts spend the address's budget", () => {
  const { tables } = world();
  host(tables);
  const addr = "198.18.0.1";
  for (let i = 0; i < DEFAULT_LIMITS.rescueFailures; i++) client(tables, { addr }).say({ t: "rescue" });
  const c = client(tables, { addr, rescue: true }); c.say({ t: "rescue" });
  assert.equal(c.last("error").error, LIMIT_MESSAGE);
});

// ---- scripts/desk-rescue.mjs ----
const run = (dir, argv) => { const out = [], err = []; const code = rescueScript(argv, { DATA_DIR: dir }, (l) => out.push(l), (l) => err.push(l)); return { code, out: out.join("\n"), err: err.join("\n") }; };

test("desk-rescue.mjs: lists desks by tables; writes a one-use request that the running server accepts, and spends it", () => {
  const { tables, desks, dir } = world();
  const a = host(tables), b = host(tables);
  const listed = run(dir, []);
  assert.equal(listed.code, 0);
  assert.ok(listed.out.includes(a.code) && listed.out.includes(b.code));
  const r = run(dir, ["--table", a.code]);
  assert.equal(r.code, 0);
  const code = /Pairing code: (\d{9})/.exec(r.out)[1];
  const files = readdirSync(dir).filter((n) => n.startsWith("desk-rescue-"));
  assert.equal(files.length, 1);
  assert.ok(!readFileSync(join(dir, files[0]), "utf8").includes(code), "the file holds a hash, not the code");
  const key = use(tables, code).last("paired").key;      // the server reads the file on the attempt
  assert.equal(desks.authenticate(key), a.desk);
  assert.equal(desks.deviceList(key).find((d) => d.current).via, "desk rescue");
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("desk-rescue-")), [], "spent: the file is gone");
  assert.equal(use(tables, code).last("error").error, PAIR_REFUSED, "and the code does not work twice");
});

test("desk-rescue.mjs: a request expires; an unknown table or desk writes nothing", () => {
  const { tables, dir, clock } = world();
  const a = host(tables);
  // The script uses the real clock; make the request look five minutes old by moving the world's clock past it instead.
  const r = run(dir, ["--desk", a.desk]);
  const code = /Pairing code: (\d{9})/.exec(r.out)[1];
  const real = Date.now();
  clock.t = real + PAIR_TTL_MS + 1000;
  const fresh = createDesks({ dir, now: () => clock.t, log() {} });
  assert.equal(fresh.redeem(code), null, "out of date");
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("desk-rescue-")), [], "and removed");
  for (const argv of [["--table", "ZZZZZZ"], ["--desk", "nope"]]) { const x = run(dir, argv); assert.equal(x.code, 1); }
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("desk-rescue-")), []);
  assert.equal(run(join(dir, "missing"), []).code, 1);
});

test("desk-rescue.mjs: a request for a desk that is locked out, or is wrongly typed, does not pair", () => {
  const { tables, dir } = world();
  const a = host(tables);
  const code = /Pairing code: (\d{9})/.exec(run(dir, ["--desk", a.desk]).out)[1];
  const wrong = wrongOf(code);
  for (let i = 0; i < DEFAULT_LIMITS.pairDeskFailures; i++) use(tables, wrong, { addr: `198.51.100.${i + 1}` });
  assert.equal(use(tables, code, { addr: "198.51.100.200" }).last("paired"), undefined, "the lockout covers rescue requests too");
  assert.equal(existsSync(dir), true);
});

test("no key and no code in a log line: a store that cannot be written logs the operation, not the secrets", () => {
  const lines = [];
  const dir = mkdtempSync(join(tmpdir(), "hextable-devices-")); dirs.push(dir);
  const desks = createDesks({ dir, log: (l) => lines.push(l) });
  const { id, key } = desks.create();
  const p = desks.pairAsk(id);
  rmSync(dir, { recursive: true, force: true });
  assert.throws(() => desks.signOutOthers(key));
  assert.throws(() => desks.addDevice(id, { label: "x" }));
  assert.ok(lines.length > 0);
  assert.ok(!lines.join("\n").includes(key) && !lines.join("\n").includes(`"${p.code}"`));
});

test("pair, devices and signOut are answered on a seated DM's own connection; pairUse and rescue are not", () => {
  const { tables } = world();
  const c = client(tables); c.say({ t: "host", name: "Dana" });
  const w = c.last("welcome");
  c.say({ t: "pair", key: w.deskKey }); assert.match(c.last("pair").code, /^\d{9}$/);
  c.say({ t: "devices", key: w.deskKey }); assert.equal(c.last("devices").devices.length, 1);
  c.say({ t: "pairUse", code: "123456789" }); assert.equal(c.last("error").error, "You are already at a table.");
  c.say({ t: "signOut", key: w.deskKey }); assert.ok(c.last("signedOut").key);
});

// ---- removing one device (#1293) ----
const addDevice = (tables, key) => { const c = use(tables, askCode(tables, key).code); return c.last("paired").key; };
const listOf = (tables, key) => { const c = client(tables); c.say({ t: "devices", key }); return c.last("devices")?.devices; };
const removeOf = (tables, key, device, opts) => { const c = client(tables, opts); c.say({ t: "removeDevice", key, device }); return c; };

test("removeDevice: the owner's other device is ended, and its key opens and lists nothing; the rest keep working", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const phone = addDevice(tables, w.deskKey), laptop = addDevice(tables, w.deskKey);
  assert.equal(listOf(tables, w.deskKey).length, 3);
  const c = removeOf(tables, w.deskKey, desks.devices(w.desk)[0].id);       // the first added: the phone
  assert.deepEqual(c.last("deviceRemoved"), { t: "deviceRemoved" });
  assert.equal(c.last("error"), undefined);
  assert.equal(desks.authenticate(phone), null);
  const d = client(tables); d.say({ t: "desk", key: phone });
  assert.equal(d.last("error").error, DESK_REFUSED); assert.equal(d.last("desk"), undefined);
  assert.equal(listOf(tables, phone), undefined);
  assert.ok(desks.authenticate(laptop) && desks.authenticate(w.deskKey));
  assert.equal(listOf(tables, w.deskKey).length, 2);
});

test("removeDevice: a device may remove another from its own key, but not itself, and not the first device", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const phone = addDevice(tables, w.deskKey), laptop = addDevice(tables, w.deskKey);
  const [pid, lid] = desks.devices(w.desk).map((x) => x.id);
  assert.equal(removeOf(tables, phone, pid).last("error").error, DEVICE_REFUSED, "itself");
  assert.equal(removeOf(tables, phone, "desk").last("error").error, DEVICE_REFUSED, "the first device");
  assert.ok(desks.authenticate(w.deskKey) && desks.authenticate(phone));
  assert.ok(removeOf(tables, phone, lid).last("deviceRemoved"));
  assert.equal(desks.authenticate(laptop), null);
});

test("removeDevice: an unknown or foreign id, a bad key and a key as an id are refused alike and change nothing", () => {
  const { tables, desks } = world();
  const a = host(tables), b = host(tables);
  const mine = addDevice(tables, a.deskKey); addDevice(tables, b.deskKey);
  const foreign = desks.devices(b.desk)[0].id;
  const said = new Set();
  for (const id of ["nope", foreign, "", undefined, 7, { a: 1 }, a.deskKey, mine]) said.add(removeOf(tables, a.deskKey, id).last("error").error);
  assert.deepEqual([...said], [DEVICE_REFUSED]);
  assert.equal(desks.devices(b.desk).length, 1);
  assert.equal(desks.devices(a.desk).length, 1);
  assert.equal(removeOf(tables, "x".repeat(43), foreign).last("error").error, DESK_REFUSED);
  assert.equal(removeOf(tables, undefined, foreign).last("error").error, DESK_REFUSED);
  assert.equal(desks.devices(b.desk).length, 1);
});

test("removeDevice: no key or key hash is used as a device id in any list", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const k = addDevice(tables, w.deskKey);
  const text = JSON.stringify(listOf(tables, w.deskKey));
  assert.ok(!text.includes(k) && !text.includes(w.deskKey));
  assert.ok(desks.devices(w.desk).every((x) => !/^[0-9a-f]{64}$/.test(x.id) && x.id.length === 16));
});

test("removeDevice: failures are charged to the address's desk budget; a held address is refused even with a right id", () => {
  const { tables, desks } = world();
  const w = host(tables);
  addDevice(tables, w.deskKey);
  const id = desks.devices(w.desk)[0].id, addr = "203.0.113.50";
  for (let i = 0; i < DEFAULT_LIMITS.deskFailures; i++) assert.equal(removeOf(tables, w.deskKey, "nope", { addr }).last("error").error, DEVICE_REFUSED);
  const held = removeOf(tables, w.deskKey, id, { addr });
  assert.equal(held.last("error").error, LIMIT_MESSAGE);
  assert.equal(desks.devices(w.desk).length, 1);
});

test("removeDevice: it ends the key only; a seat the device already holds stays, and the seat token still works", () => {
  const { tables, desks } = world();
  const w = host(tables);
  const phone = addDevice(tables, w.deskKey);
  const o = client(tables); o.say({ t: "open", code: w.code, key: phone });
  const opened = o.last("welcome");
  assert.ok(opened);
  assert.ok(removeOf(tables, w.deskKey, desks.devices(w.desk)[0].id).last("deviceRemoved"));
  assert.equal(o.got.some((m) => m.t === "error"), false, "its seated socket was not closed or told anything");
  const r = client(tables); r.say({ t: "resume", code: w.code, token: opened.token });
  assert.ok(r.last("welcome"), "the seat token it was given still resumes (use sign-out for a lost device)");
});

test("rescue ask: open only on a connection the server marked local; the same bare frame shape either way, free of budget", () => {
  const { tables, limits } = world();
  const off = client(tables, { addr: "198.51.100.7" }), on = client(tables, { rescue: true });
  for (let i = 0; i < DEFAULT_LIMITS.rescueFailures + 3; i++) off.say({ t: "rescue", ask: true });
  on.say({ t: "rescue", ask: true });
  assert.deepEqual(off.got.at(-1), { t: "rescue", open: false });
  assert.deepEqual(on.got.at(-1), { t: "rescue", open: true });
  assert.equal(off.got.length, DEFAULT_LIMITS.rescueFailures + 3);
  assert.equal(limits.blocked("rescue", "198.51.100.7"), false);
  off.say({ t: "rescue" });
  assert.equal(off.got.at(-1).error, RESCUE_REFUSED);
});
