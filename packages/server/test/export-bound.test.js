// The table export is bounded (#1426, T179 (2) and (4b-d)): one export in progress or waiting for each table, a few for the whole server, a
// refusal in words and not a close for one asked too soon, and the content of an export as it was. Also the two small things beside it in
// tables.js: the order of a seat's tokens is saved when it changes, and `approve` mints no token for a member nobody is connected as.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { after, test } from "node:test";
import { createTables, EXPORT_DRAIN_MS, EXPORT_SERVER_BUSY, EXPORT_TABLE_BUSY, MAX_EXPORTS_WAITING, tokenHash } from "../src/tables.js";
import { acceptWebSocket } from "../src/ws.js";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);

// A connection that records what it is sent. With `hold` its export is "waiting" until `release()`: `drained` gives a promise it controls.
function client(tables, { hold = false } = {}) {
  const got = [], c = { got, closed: false, held: [] };
  const conn = { send: (m) => got.push(JSON.parse(JSON.stringify(m))), close: () => { c.closed = true; } };
  if (hold) conn.drained = () => new Promise((resolve) => { c.held.push(resolve); });
  c.session = tables.connect(conn);
  return Object.assign(c, { say: (m) => c.session.receive(m), last: (t) => got.findLast((m) => m.t === t), all: (t) => got.filter((m) => m.t === t), release: () => { for (const r of c.held.splice(0)) r(); } });
}
const host = (tables, opts) => { const dm = client(tables, opts); dm.say({ t: "host", name: "Dana" }); return dm; };
const settle = () => new Promise((r) => setImmediate(r));
const REFUSAL = (text) => ({ t: "error", error: text });

test("a table has one export waiting at a time: the second ask is answered in words, the connection stays, and a later ask works", async () => {
  const tables = createTables({ seed: () => 5 });
  const dm = host(tables, { hold: true });
  dm.say({ t: "export" });
  assert.equal(dm.all("export").length, 1);
  dm.say({ t: "export" });
  dm.say({ t: "export" });
  assert.equal(dm.all("export").length, 1, "nothing more was built or sent");
  assert.deepEqual(dm.got.filter((m) => m.t === "error"), [REFUSAL(EXPORT_TABLE_BUSY), REFUSAL(EXPORT_TABLE_BUSY)]);
  assert.equal(dm.closed, false, "a refusal is not a close");
  assert.ok(!dm.got.some((m) => m.expired), "and it does not end the seat");
  const had = dm.got.length;
  dm.say({ t: "sync" });                                          // the seat still works
  assert.ok(dm.got.length > had, "the seat is still answered");
  dm.release(); await settle();
  dm.say({ t: "export" });
  assert.equal(dm.all("export").length, 2, "once the first was read the table may export again");
});

test("another connection of the same DM is refused too while the table's export waits (a connection each does not multiply it)", async () => {
  const tables = createTables({ seed: () => 5 });
  const a = host(tables, { hold: true });
  const code = a.last("welcome").code, token = a.last("welcome").token;
  const b = client(tables, { hold: true });
  b.say({ t: "resume", code, token });
  a.say({ t: "export" });
  b.say({ t: "export" });
  assert.equal(b.all("export").length, 0);
  assert.deepEqual(b.got.filter((m) => m.t === "error"), [REFUSAL(EXPORT_TABLE_BUSY)]);
  a.release(); await settle();
  b.say({ t: "export" });
  assert.equal(b.all("export").length, 1);
});

test("the server holds at most MAX_EXPORTS_WAITING exports at once, over different tables", async () => {
  assert.ok(Number.isInteger(MAX_EXPORTS_WAITING) && MAX_EXPORTS_WAITING >= 1 && MAX_EXPORTS_WAITING <= 8, "a small constant");
  const tables = createTables({ seed: () => 5 });
  const dms = Array.from({ length: MAX_EXPORTS_WAITING + 2 }, () => host(tables, { hold: true }));
  assert.equal(new Set(dms.map((d) => d.last("welcome").code)).size, dms.length, "one table each");
  for (const dm of dms.slice(0, MAX_EXPORTS_WAITING)) { dm.say({ t: "export" }); assert.equal(dm.all("export").length, 1); }
  const over = dms[MAX_EXPORTS_WAITING], more = dms[MAX_EXPORTS_WAITING + 1];
  over.say({ t: "export" }); more.say({ t: "export" });
  assert.equal(over.all("export").length + more.all("export").length, 0);
  assert.deepEqual(over.got.filter((m) => m.t === "error"), [REFUSAL(EXPORT_SERVER_BUSY)]);
  assert.equal(over.closed, false);
  dms[0].release(); await settle();                               // one place is free again, and only one
  over.say({ t: "export" }); more.say({ t: "export" });
  assert.equal(over.all("export").length, 1);
  assert.equal(more.all("export").length, 0);
  assert.deepEqual(more.got.filter((m) => m.t === "error"), [REFUSAL(EXPORT_SERVER_BUSY), REFUSAL(EXPORT_SERVER_BUSY)], "refused each time it asked");
  for (const dm of dms) dm.release();
  await settle();
  more.say({ t: "export" });
  assert.equal(more.all("export").length, 1, "all released: any table may export");
});

test("the export's content and format are unchanged, and a connection that cannot say when it was read holds no place", async () => {
  const tables = createTables({ seed: () => 5 });
  const plain = host(tables);                                     // no `drained`: nothing to wait for
  plain.say({ t: "export" }); plain.say({ t: "export" });
  assert.equal(plain.all("export").length, 2, "no refusal without a way to know");
  const held = host(tables, { hold: true });
  held.say({ t: "export" });
  const strip = (m) => ({ ...m, table: { ...m.table, exportedAt: "-", code: "-" } });
  assert.deepEqual(strip(held.last("export")), strip(plain.last("export")));
  assert.deepEqual(Object.keys(held.last("export").table), ["code", "exportedAt", "state", "packs", "world", "assets", "assetsSkipped", "assetLimit"]);
});

test("a connection that goes away gives its place back; a player's export is refused as before and holds none", async () => {
  const tables = createTables({ seed: () => 5 });
  const dm = host(tables, { hold: true });
  const pat = client(tables, { hold: true });
  pat.say({ t: "join", code: dm.last("welcome").code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  pat.say({ t: "export" });
  assert.equal(pat.held.length, 0);
  assert.deepEqual(pat.got.filter((m) => m.t === "error"), [REFUSAL("Only the DM can export the table.")]);
  dm.say({ t: "export" });
  pat.say({ t: "export" });
  assert.deepEqual(pat.got.filter((m) => m.t === "error").at(-1), REFUSAL("Only the DM can export the table."), "a player is told what they were told before");
  dm.session.disconnect(); dm.release(); await settle();         // what ws.js does when the socket ends: `drained` settles
  const again = client(tables, { hold: true });
  again.say({ t: "resume", code: dm.last("welcome").code, token: dm.last("welcome").token });
  again.say({ t: "export" });
  assert.equal(again.all("export").length, 1);
});

test("on real sockets: an export that waits for a slow DM is not followed by a second, and the connection is not closed for asking", async () => {
  const LIMIT = 64 * 1024, FILE = "f".repeat(16 * 1024 * 1024)       // more than the kernel will buffer for a peer that reads nothing;
  const tables = createTables({ seed: () => 5, exportAssets: () => ({ assets: [{ name: "a.png", data: FILE }], skipped: [], limit: 1 }) });
  const server = createServer();
  let conn = null, theirs = null, session = null;
  const sent = [];
  server.on("upgrade", (req, socket) => {
    theirs = socket;
    conn = acceptWebSocket(req, socket, { maxPayload: 1024 * 1024, maxBacklog: LIMIT });
    // Wired as the table server's index.js wires a connection.
    session = tables.connect({ send: (m) => { sent.push(m.t); conn.send(JSON.stringify(m)); }, drained: () => conn.drained(), close: () => conn.close() });
    conn.onmessage = (text) => session.receive(JSON.parse(text));
    conn.onclose = () => session.disconnect();
  });
  await new Promise((r) => server.listen(0, r));
  const socket = await new Promise((resolve, reject) => {
    const req = request({ port: server.address().port, path: "/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } });
    req.on("upgrade", (res, s) => { s.pause(); resolve(s); });
    req.on("error", reject);
    req.end();
  });
  try {
    const clientSays = (obj) => { const body = Buffer.from(JSON.stringify(obj)), mask = Buffer.from([1, 2, 3, 4]); for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3]; socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | body.length]), mask, body])); };
    const until = async (fn) => { for (const end = Date.now() + 10_000; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };
    clientSays({ t: "host", name: "Dana" });
    assert.ok(await until(() => sent.includes("welcome")));
    socket.resume();                                              // reads the welcome, then stops reading before the export
    await new Promise((r) => setTimeout(r, 50));
    socket.pause();
    clientSays({ t: "export" });
    assert.ok(await until(() => sent.includes("export")));
    clientSays({ t: "export" });
    assert.ok(await until(() => sent.filter((t) => t === "error").length === 1));
    assert.equal(sent.filter((t) => t === "export").length, 1, "the second export was not built");
    assert.equal(conn.open, true, "and the connection was not closed for it");
    let got = 0;
    socket.on("data", (d) => { got += d.length; });
    socket.resume();                                              // the DM reads at last
    assert.ok(await until(() => got > FILE.length));
    await new Promise((r) => setTimeout(r, 300));                 // `drained` polls
    clientSays({ t: "export" });
    assert.ok(await until(() => sent.filter((t) => t === "export").length === 2), "after it was read the DM may ask again");
    assert.equal(conn.open, true);
  } finally { socket.destroy(); theirs?.destroy(); await new Promise((r) => server.close(r)); }
});

test("on the live server (index.js's own wiring): an export that waits is not followed by a second, and the DM may ask again once it was read", async () => {
  const { port } = await startServer({ env: { LIMIT_ASSET_BYTES: String(6 * 1024 * 1024) } });
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const socket = await new Promise((resolve, reject) => {
    const req = request({ port, path: "/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } });
    req.on("upgrade", (res, sock) => resolve(sock));
    req.on("error", reject);
    req.end();
  });
  // What the server sent, as messages: frames are cut out of the bytes as they arrive.
  let buf = Buffer.alloc(0);
  const seen = [];
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + len) return;
      if ((buf[0] & 15) === 1) seen.push(JSON.parse(buf.subarray(off, off + len).toString()));
      buf = buf.subarray(off + len);
    }
  });
  const clientSays = (obj) => { const body = Buffer.from(JSON.stringify(obj)), mask = Buffer.from([1, 2, 3, 4]); for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3]; socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | body.length]), mask, body])); };
  const until = async (fn, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
  const count = (t) => seen.filter((m) => m.t === t).length;
  try {
    clientSays({ t: "host", name: "Dana" });
    assert.ok(await until(() => count("welcome") === 1));
    const { code, token } = seen.find((m) => m.t === "welcome");
    for (let i = 0; i < 4; i++) {                                   // 4 files of 4.5 MB: an export of 24 MB of base64, more than the kernel buffers for a peer that reads nothing
      const r = await fetch(`http://localhost:${port}/assets/${code}`, { method: "POST", headers: { "content-type": "image/png", "x-hextable-token": token }, body: Buffer.concat([PNG, Buffer.alloc(4.5 * 1024 * 1024, i + 1)]) });
      assert.equal(r.status, 201, `upload ${i}`);
    }
    socket.pause();                                                 // the DM's connection stops reading
    clientSays({ t: "export" });
    await new Promise((r) => setTimeout(r, 300));
    clientSays({ t: "export" });
    clientSays({ t: "export" });
    await new Promise((r) => setTimeout(r, 300));
    socket.resume();
    assert.ok(await until(() => count("export") === 1 && count("error") === 2), `read ${count("export")} exports and ${count("error")} errors`);
    assert.deepEqual(seen.filter((m) => m.t === "error"), [REFUSAL(EXPORT_TABLE_BUSY), REFUSAL(EXPORT_TABLE_BUSY)]);
    assert.ok(seen.find((m) => m.t === "export").table.assets.length >= 3, "the export holds the files");
    clientSays({ t: "ping", n: 7 });
    assert.ok(await until(() => count("pong") === 1), "the connection was not closed for asking");
    await new Promise((r) => setTimeout(r, 400));                   // the server notices that it was all read
    clientSays({ t: "export" });
    assert.ok(await until(() => count("export") === 2), "after it was read the DM may ask again");
  } finally { socket.destroy(); }
});

test("an export that its connection does not take within the deadline closes that connection and gives the place back", async () => {
  assert.ok(Number.isInteger(EXPORT_DRAIN_MS) && EXPORT_DRAIN_MS >= 30_000 && EXPORT_DRAIN_MS <= 300_000, "about two minutes");
  const FILE = "f".repeat(16 * 1024 * 1024);
  const tables = createTables({ seed: () => 5, exportDrainMs: 800, exportAssets: () => ({ assets: [{ name: "a.png", data: FILE }], skipped: [], limit: 1 }) });
  const server = createServer();
  let conn = null, theirs = null, session = null;
  const backlog = [], welcomes = [];
  server.on("upgrade", (req, socket) => {
    theirs = socket;
    conn = acceptWebSocket(req, socket, { maxPayload: 1024 * 1024, maxBacklog: 64 * 1024 });
    conn.onbacklog = (waiting, limit) => backlog.push([waiting, limit]);
    session = tables.connect({ send: (m) => { if (m.t === "welcome") welcomes.push(m); conn.send(JSON.stringify(m)); }, drained: (ms) => conn.drained(ms), close: () => conn.close() });
    conn.onmessage = (text) => session.receive(JSON.parse(text));
    conn.onclose = () => session.disconnect();
  });
  await new Promise((r) => server.listen(0, r));
  const socket = await new Promise((resolve, reject) => {
    const req = request({ port: server.address().port, path: "/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } });
    req.on("upgrade", (res, s) => { s.pause(); resolve(s); });
    req.on("error", reject);
    req.end();
  });
  try {
    const say = (obj) => { const body = Buffer.from(JSON.stringify(obj)), mask = Buffer.from([1, 2, 3, 4]); for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3]; socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | body.length]), mask, body])); };
    const until = async (fn) => { for (const end = Date.now() + 10_000; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };
    say({ t: "host", name: "Dana" });
    assert.ok(await until(() => welcomes.length === 1));
    say({ t: "export" });                                        // and the client reads nothing from here on
    await new Promise((r) => setTimeout(r, 150));                // the server has the ask
    const other = client(tables, { hold: true }), { code, token } = welcomes[0];
    other.say({ t: "resume", code, token });
    other.say({ t: "export" });
    assert.equal(other.all("export").length, 0, "while the first waits the table's export place is taken");
    assert.ok(await until(() => backlog.length === 1), "the connection was closed at the deadline, as a backlog is");
    assert.equal(conn.open, false);
    assert.ok(backlog[0][0] > 0);
    assert.ok(await until(() => { other.say({ t: "export" }); return other.all("export").length === 1; }), "the place is free once it was closed");
  } finally { socket.destroy(); theirs?.destroy(); await new Promise((r) => server.close(r)); }
});

// ---- T179 (4c): the order of a seat's tokens ----
test("the order of a member's token hashes is saved when a seat is used out of order, and not when nothing moved", () => {
  const saves = [];
  const tables = createTables({ seed: () => 5, save: (t) => { saves.push(t.members.map((m) => [...m.tokenHashes])); } });
  const dm = host(tables);
  const code = dm.last("welcome").code, first = dm.last("welcome").token;
  const t = tables.get(code), m = t.members[0];
  const second = "s".repeat(40), third = "t".repeat(40);
  m.tokenHashes = [tokenHash(first), tokenHash(second), tokenHash(third)];
  const resumeWith = (token) => { const c = client(tables); c.say({ t: "resume", code, token }); return c; };
  saves.length = 0;
  resumeWith(third);                                              // already the last: nothing moves
  const afterLast = saves.length;
  resumeWith(first);                                              // the oldest is used: it goes last
  assert.deepEqual(m.tokenHashes, [tokenHash(second), tokenHash(third), tokenHash(first)]);
  assert.ok(saves.length > afterLast, "the new order was saved");
  assert.deepEqual(saves.at(-1)[0], [tokenHash(second), tokenHash(third), tokenHash(first)], "and the save holds the new order");
  const n = saves.length;
  resumeWith(first);
  assert.equal(saves.length, n, "a seat used again, already last, is not written again");
});

// ---- T179 (4d): approve and the token ----
test("approving a member nobody is connected as mints no token; a connected one is sent the welcome as before", () => {
  const saved = {};
  const a = createTables({ seed: () => 5, save: (t) => { saved[t.code] = JSON.stringify(t); } });
  const dmA = host(a);
  const code = dmA.last("welcome").code;
  const patA = client(a);
  patA.say({ t: "join", code, name: "Pat" });
  const patToken = patA.last("welcome").token, patId = patA.last("welcome").userId;
  // A connected member: welcomed on approval.
  dmA.say({ t: "approve", userId: patId, ok: true });
  assert.equal(patA.all("welcome").length, 2);
  assert.equal(patA.last("welcome").approved, true);
  assert.equal(patA.last("welcome").token, patToken);

  // The server restarts with a second player waiting: nobody is connected as them when the DM lets them in.
  const waiting = client(a);
  waiting.say({ t: "join", code, name: "Quinn" });
  const quinn = waiting.last("welcome");
  const reload = JSON.parse(saved[code]);
  const c = createTables({ seed: () => 5, save: (t) => { saved[t.code] = JSON.stringify(t); }, load: () => [reload] });
  const dmC = client(c);
  dmC.say({ t: "resume", code, token: dmA.last("welcome").token });
  const m = c.get(code).members.find((x) => x.id === quinn.userId);
  assert.ok(m && !m.approved, "Quinn is waiting, with no connection");
  const hashes = [...m.tokenHashes];
  dmC.say({ t: "approve", userId: quinn.userId, ok: true });
  assert.equal(m.approved, true);
  assert.deepEqual(m.tokenHashes, hashes, "no token was made for a seat nobody holds");
  assert.equal(m.token, undefined);
  const back = client(c);
  back.say({ t: "resume", code, token: quinn.token });
  assert.equal(back.last("welcome").approved, true, "Quinn comes back with the token they had and is in");
  assert.equal(back.last("welcome").token, quinn.token);
  assert.deepEqual(m.tokenHashes, hashes);
});
