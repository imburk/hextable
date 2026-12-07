// The WebSocket layer's safety (#1392): what waits for a peer that stopped reading is limited, a frame that arrives in pieces is
// joined once, control frames are held to 125 bytes and counted, and connections are counted per /64 for IPv6.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer, request } from "node:http";
import { after, test } from "node:test";
import { acceptWebSocket } from "../src/ws.js";
import { createLimits } from "../src/limits.js";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);

// A frame as a client sends it (masked). `declare` writes another length in the header than the payload has.
function clientFrame(opcode, payload, { fin = true, mask = [0x11, 0x22, 0x33, 0x44] } = {}) {
  const body = Buffer.from(payload), n = body.length;
  const first = (fin ? 0x80 : 0) | opcode;
  let head;
  if (n < 126) head = Buffer.from([first, 0x80 | n]);
  else if (n < 65536) head = Buffer.from([first, 0x80 | 126, n >> 8, n & 255]);
  else { head = Buffer.alloc(10); head[0] = first; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(n), 2); }
  for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
  return Buffer.concat([head, Buffer.from(mask), body]);
}
// A control frame whose length is written the long way (the 16-bit form), which is how more than 125 bytes would be sent.
function longControl(opcode, n) {
  const body = Buffer.alloc(n, 0x61), mask = [1, 2, 3, 4];
  for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | 126, n >> 8, n & 255]), Buffer.from(mask), body]);
}
// The frames a server sent (unmasked): [{ opcode, payload }].
function serverFrames(buf) {
  const out = [];
  while (buf.length >= 2) {
    let len = buf[1] & 0x7f, off = 2;
    if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
    if (buf.length < off + len) break;
    out.push({ opcode: buf[0] & 15, payload: buf.subarray(off, off + len) });
    buf = buf.subarray(off + len);
  }
  return out;
}

// A socket that is not one: what the server writes is kept, and the test hands it "data" in the pieces it chooses.
class FakeSocket extends EventEmitter {
  constructor() { super(); this.out = []; this.writableLength = 0; this.destroyed = false; this.finished = false; }
  setNoDelay() {}
  write(data) { this.out.push(Buffer.from(data)); return true; }
  end(data) { if (data) this.out.push(Buffer.from(data)); this.finished = true; }
  destroy() { if (this.destroyed) return; this.destroyed = true; queueMicrotask(() => this.emit("close")); }
  frames() { return serverFrames(Buffer.concat(this.out.slice(1))); }        // after the handshake
}
function fake(options) {
  const socket = new FakeSocket(), got = [], closes = [];
  const conn = acceptWebSocket({ headers: { upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } }, socket, options);
  conn.onmessage = (text) => got.push(text);
  conn.onclose = () => closes.push(1);
  return { socket, conn, got, closes };
}
// Deterministic sizes for the pieces.
function sizes(seed) { let x = seed; return (max) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return 1 + (x % max); }; }
function feed(socket, bytes, size) { for (let at = 0; at < bytes.length;) { const n = Math.min(size(), bytes.length - at); socket.emit("data", Buffer.from(bytes.subarray(at, at + n))); at += n; } }

const MESSAGES = ["", "a", "x".repeat(125), "y".repeat(126), "é✓".repeat(700), "z".repeat(65535), "w".repeat(65536), JSON.stringify({ t: "act", text: "m".repeat(300_000) })];
// Every message as one frame, then one message split into three frames with a ping between two of them.
const streamOf = (messages) => Buffer.concat([
  ...messages.map((m) => clientFrame(0x1, m)),
  clientFrame(0x1, "split ", { fin: false }), clientFrame(0x9, "ping"), clientFrame(0x0, "in ", { fin: false }), clientFrame(0x0, "three"),
  clientFrame(0x1, "last"),
]);
const expectedOf = (messages) => [...messages, "split in three", "last"];

test("frames that arrive in pieces assemble to the same messages as frames that arrive whole", () => {
  const whole = fake({ maxPayload: 1024 * 1024 });
  whole.socket.emit("data", streamOf(MESSAGES));
  assert.deepEqual(whole.got, expectedOf(MESSAGES));
  const SHORT = MESSAGES.slice(0, 5);                               // byte by byte, only the messages under a few kilobytes
  for (const [name, messages, size] of [["byte by byte", SHORT, () => 1], ["two bytes", SHORT, () => 2], ["small pieces", MESSAGES, sizes(7).bind(null, 13)],
    ["segments", MESSAGES, sizes(3).bind(null, 1460)], ["large pieces", MESSAGES, sizes(5).bind(null, 100_000)]]) {
    const c = fake({ maxPayload: 1024 * 1024 });
    feed(c.socket, streamOf(messages), size);
    assert.deepEqual(c.got, expectedOf(messages), name);
    assert.deepEqual(c.socket.frames().map((f) => [f.opcode, f.payload.toString()]), [[0xa, "ping"]], `${name}: the ping between the pieces was answered`);
    assert.equal(c.conn.open, true, name);
  }
});

test("a large frame that arrives in small pieces is copied once, not once for every piece", () => {
  const payload = 2 * 1024 * 1024, bytes = clientFrame(0x1, "q".repeat(payload));
  const c = fake({ maxPayload: 4 * 1024 * 1024 });
  const real = Buffer.concat;
  let copied = 0;
  Buffer.concat = (list, total) => { const out = real.call(Buffer, list, total); copied += out.length; return out; };
  try { feed(c.socket, bytes, () => 1460); } finally { Buffer.concat = real; }
  assert.equal(c.got.length, 1);
  assert.equal(c.got[0].length, payload);
  // Once to join the pieces and once to turn the message's frames into its text; on main it was the whole buffer again for each of 1,400 pieces.
  assert.ok(copied <= 3 * payload, `${copied} bytes were copied for a frame of ${payload}`);
});

test("a control frame is at most 125 bytes: a ping of 125 is answered, one of 126 closes the connection", () => {
  const ok = fake();
  ok.socket.emit("data", clientFrame(0x9, "p".repeat(125)));
  assert.deepEqual(ok.socket.frames().map((f) => [f.opcode, f.payload.toString()]), [[0xa, "p".repeat(125)]]);
  assert.equal(ok.conn.open, true);

  for (const [name, bytes] of [["a ping of 126 bytes", longControl(0x9, 126)], ["a pong of 126 bytes", longControl(0xa, 126)], ["a close of 126 bytes", longControl(0x8, 126)],
    ["a ping of 60,000 bytes, of which only the header has arrived", longControl(0x9, 60_000).subarray(0, 4)], ["a ping in two frames", clientFrame(0x9, "half", { fin: false })]]) {
    const c = fake({ maxPayload: 1024 * 1024 });
    c.socket.emit("data", bytes);
    assert.equal(c.conn.open, false, name);
    assert.equal(c.closes.length, 1, `${name}: onclose once`);
    assert.equal(c.socket.finished, true, name);
    const frames = c.socket.frames();
    assert.deepEqual(frames.map((f) => f.opcode), [0x8], `${name}: a close frame and no pong`);
    assert.equal(frames[0].payload.readUInt16BE(0), 1002, `${name}: closed as a protocol error`);
    c.socket.emit("data", clientFrame(0x1, "after"));
    assert.deepEqual(c.got, [], `${name}: nothing is read after it`);
  }
});

test("pings and pongs are counted: each asks oncontrol first, and a refusal drops the frame and closes", () => {
  const c = fake();
  let asked = 0, allow = true;
  c.conn.oncontrol = () => { asked++; return allow; };
  c.socket.emit("data", Buffer.concat([clientFrame(0x9, "one"), clientFrame(0xa, "unasked"), clientFrame(0x1, "text"), clientFrame(0x9, "two")]));
  assert.equal(asked, 3, "two pings and a pong; a text frame is counted by the server's own message handler");
  assert.deepEqual(c.socket.frames().map((f) => f.payload.toString()), ["one", "two"]);
  allow = false;
  c.socket.emit("data", Buffer.concat([clientFrame(0x9, "three"), clientFrame(0x1, "never read")]));
  assert.equal(c.conn.open, false);
  assert.deepEqual(c.got, ["text"]);
  assert.ok(!c.socket.frames().some((f) => f.opcode === 0xa && f.payload.toString() === "three"), "the refused ping is not answered");
});

// ---- what waits for a peer: real sockets ----
// A server that accepts one WebSocket with these options, and a raw client socket connected to it (which reads nothing until told to).
function pair(options) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    let conn = null, theirs = null;
    server.on("upgrade", (req, socket) => { theirs = socket; conn = acceptWebSocket(req, socket, options); });
    server.listen(0, () => {
      const req = request({ port: server.address().port, path: "/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } });
      req.on("upgrade", (res, socket) => { socket.pause(); resolve({ conn, socket, stop: () => new Promise((r) => { socket.destroy(); theirs.destroy(); server.close(r); }) }); });
      req.on("error", reject);
      req.end();
    });
  });
}
const tick = () => new Promise((r) => setImmediate(r));
const until = async (fn, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 5)); } return false; };

test("a peer that stops reading is closed once too much is waiting for it; one that reads is not", async () => {
  const LIMIT = 64 * 1024, FRAME = "u".repeat(16 * 1024), MOST = 64 * 1024 * 1024;
  // Not reading: the kernel takes some, the rest waits in the server, and past the limit the connection is closed.
  const stuck = await pair({ maxBacklog: LIMIT });
  try {
    const told = [], closes = [];
    stuck.conn.onbacklog = (waiting, limit) => told.push([waiting, limit]);
    stuck.conn.onclose = () => closes.push(1);
    let sent = 0, closedInsideSend = false;
    while (stuck.conn.open && sent < MOST) {
      for (let i = 0; i < 16 && stuck.conn.open; i++) { stuck.conn.send(FRAME); sent += FRAME.length; if (closes.length) closedInsideSend = true; }
      await tick();
    }
    assert.equal(stuck.conn.open, false, `still open after ${sent} bytes were sent to a peer that reads nothing`);
    assert.equal(told.length, 1, "the server is told once");
    // The frame that first passes the limit does not fit a socket that had caught up, so it may wait whole (#1426: any frame that does not fit,
    // not only one larger than the limit); what queues behind it is held to the limit. So the close comes at most a limit and a frame later.
    assert.ok(told[0][0] > LIMIT && told[0][0] <= 2 * LIMIT + 2 * (FRAME.length + 16) && told[0][1] === LIMIT, `it was closed once a limit more than the one frame was waiting (${told[0]})`);
    assert.equal(closedInsideSend, false, "onclose is not called from inside send: a table is in the middle of telling its members");
    assert.ok(await until(() => closes.length === 1), "onclose follows, once");
    stuck.conn.send(FRAME);                                         // and nothing more is queued
    assert.ok(await until(() => stuck.conn.open === false && closes.length === 1));
  } finally { await stuck.stop(); }

  // Reading: the same traffic and more goes through, and every byte arrives.
  const fine = await pair({ maxBacklog: LIMIT });
  try {
    let got = 0, closed = false;
    fine.conn.onclose = () => { closed = true; };
    fine.socket.on("data", (d) => { got += d.length; });
    fine.socket.resume();
    const frames = 256;
    for (let i = 0; i < frames; i++) { fine.conn.send(FRAME); if (i % 2) await tick(); }
    const want = frames * (FRAME.length + 4);
    assert.ok(await until(() => got >= want), `${got} of ${want} bytes arrived`);
    assert.equal(fine.conn.open, true);
    assert.equal(closed, false);
  } finally { await fine.stop(); }
});

test("one frame larger than the limit (a table export) may wait whole; what queues behind it is held to the limit", async () => {
  const LIMIT = 64 * 1024, BIG = "e".repeat(4 * 1024 * 1024), SMALL = "s".repeat(8 * 1024);
  const p = await pair({ maxBacklog: LIMIT });
  try {
    let got = 0;
    p.socket.on("data", (d) => { got += d.length; });
    p.conn.send(BIG);                                               // the peer has not read a byte yet
    assert.equal(p.conn.open, true, "a frame larger than the limit is sent to a connection that had caught up");
    for (let i = 0; i < 4; i++) p.conn.send(SMALL);                 // 32 KiB behind it: inside the limit
    assert.equal(p.conn.open, true);
    p.socket.resume();
    const want = BIG.length + 10 + 4 * (SMALL.length + 4);
    assert.ok(await until(() => got >= want), `${got} of ${want} bytes arrived`);
    assert.equal(p.conn.open, true);
  } finally { await p.stop(); }

  const q = await pair({ maxBacklog: LIMIT });
  try {
    q.conn.send(BIG);
    assert.equal(q.conn.open, true);
    for (let i = 0; i < 9 && q.conn.open; i++) q.conn.send(SMALL);  // 72 KiB behind the large frame: past the limit
    assert.equal(q.conn.open, false, "what queues behind the large frame is counted");
  } finally { await q.stop(); }

  const r = await pair({ maxBacklog: LIMIT });
  try {
    r.conn.send(BIG);
    r.conn.send(BIG);
    assert.equal(r.conn.open, false, "a second large frame while the first is still waiting is not let wait as well");
  } finally { await r.stop(); }
});

// ---- connections per address ----
test("open connections are counted per /64 for IPv6, per address for IPv4", () => {
  const limits = createLimits({ connections: 2 });
  const a = limits.openConnection("2001:db8:1:2::1"), b = limits.openConnection("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
  assert.ok(a && b);
  assert.equal(limits.openConnection("2001:db8:1:2:ffff::9"), null, "a third address of the same /64 is the same subscriber");
  assert.ok(limits.openConnection("2001:db8:1:3::1"), "another /64 has its own count");
  a();
  const c = limits.openConnection("2001:db8:1:2::77");
  assert.ok(c, "closing one frees a place for the /64");
  assert.equal(limits.openConnection("2001:db8:1:2::78"), null);
  a();                                                              // releasing twice counts once
  assert.equal(limits.openConnection("2001:db8:1:2::79"), null);
  // IPv4, and an IPv4 address written as IPv6, are one address each.
  assert.ok(limits.openConnection("203.0.113.5") && limits.openConnection("::ffff:203.0.113.5"));
  assert.equal(limits.openConnection("203.0.113.5"), null);
  assert.ok(limits.openConnection("203.0.113.6"));
});

// ---- through the real server ----
function raw(port) {
  return new Promise((resolve, reject) => {
    const req = request({ port, path: "/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } });
    req.on("upgrade", (res, socket, head) => {
      let buf = head, ended = false;
      socket.on("data", (d) => { buf = Buffer.concat([buf, d]); });
      socket.on("end", () => { ended = true; });
      socket.on("error", () => { ended = true; });
      resolve({ socket, frames: () => serverFrames(buf), ended: () => ended, done: () => socket.destroy() });
    });
    req.on("error", reject);
    req.end();
  });
}
const TOO_MANY = { t: "error", error: "Too many requests. Wait a moment and try again." };

test("the server: a WebSocket ping takes a token from the message bucket, and a 126-byte ping closes the connection", async () => {
  const { port } = await startServer({ env: { LIMIT_BURST: "3", LIMIT_RATE: "0.001" } });
  const c = await raw(port);
  for (let i = 0; i < 3; i++) c.socket.write(clientFrame(0x9, `ping ${i}`));
  assert.ok(await until(() => c.frames().length === 3));
  assert.deepEqual(c.frames().map((f) => [f.opcode, f.payload.toString()]), [[0xa, "ping 0"], [0xa, "ping 1"], [0xa, "ping 2"]]);
  c.socket.write(clientFrame(0x9, "one too many"));
  assert.ok(await until(() => c.ended()), "the connection is closed");
  const rest = c.frames().slice(3);
  assert.deepEqual(rest.map((f) => f.opcode), [0x1, 0x8], "told why, then closed; the ping over the budget is not answered");
  assert.deepEqual(JSON.parse(rest[0].payload.toString()), TOO_MANY);
  c.done();

  const d = await raw(port);
  d.socket.write(longControl(0x9, 126));
  assert.ok(await until(() => d.ended()), "the connection is closed");
  assert.deepEqual(d.frames().map((f) => [f.opcode, f.payload.readUInt16BE(0)]), [[0x8, 1002]]);
  d.done();
});
