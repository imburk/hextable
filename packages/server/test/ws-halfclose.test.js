// A peer that half-closes (a FIN and no close frame) is noticed (T179 (3), found in #1392): `onclose` runs, once, and the address's
// place is given back. The HTTP server's sockets allow half-open, so before this nothing ran until a write to the peer failed.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { after, test } from "node:test";
import { createLimits } from "../src/limits.js";
import { acceptWebSocket } from "../src/ws.js";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);

const HEADERS = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" };
const until = async (fn, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 5)); } return false; };
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
// A masked client frame with no payload (a close frame is opcode 8, a ping 9).
const bare = (opcode) => Buffer.from([0x80 | opcode, 0x80, 1, 2, 3, 4]);

// An HTTP server whose upgrades are accepted as the table server does: the address is counted while the connection is open.
function harness() {
  return new Promise((resolve) => {
    const limits = createLimits({ connections: 2 });
    const server = createServer();
    const conns = [], clients = new Set(), sockets = new Set();
    server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
    server.on("upgrade", (req, socket) => {
      const conn = acceptWebSocket(req, socket);
      const release = limits.openConnection("203.0.113.9");
      const rec = { conn, closes: 0 };
      conn.onclose = () => { rec.closes++; release(); };
      conns.push(rec);
    });
    server.listen(0, () => resolve({
      limits, conns,
      // A raw client that has done the upgrade; `end()` half-closes it, `destroy()` drops it.
      client: () => new Promise((res, rej) => {
        const req = request({ port: server.address().port, path: "/ws", headers: HEADERS });
        req.on("upgrade", (r, socket) => { socket.on("error", () => {}); socket.resume(); clients.add(socket); res(socket); });
        req.on("error", rej);
        req.end();
      }),
      stop: () => new Promise((r) => { for (const s of [...sockets, ...clients]) s.destroy(); server.close(r); }),
    }));
  });
}

test("a peer that ends its side after the upgrade, with no close frame, runs onclose once and frees its place in the address's count", async () => {
  const h = await harness();
  try {
    const a = await h.client(), b = await h.client();
    assert.ok(await until(() => h.conns.length === 2));
    assert.equal(h.limits.openConnection("203.0.113.9"), null, "both places of the address are taken");
    a.end();                                                        // a FIN, and nothing else
    assert.ok(await until(() => h.conns[0].closes === 1), "onclose ran for the peer that went away");
    assert.equal(h.conns[0].conn.open, false);
    const again = h.limits.openConnection("203.0.113.9");
    assert.ok(again, "the address has a place again");
    again();
    await settle();
    assert.equal(h.conns[0].closes, 1, "onclose ran once, not again when the socket closed");
    assert.equal(h.conns[1].closes, 0, "the other connection is untouched");
    assert.equal(h.conns[1].conn.open, true);
    b.destroy();
    assert.ok(await until(() => h.conns[1].closes === 1));
  } finally { await h.stop(); }
});

test("a normal close frame still runs onclose exactly once, even when the peer then ends its side", async () => {
  const h = await harness();
  try {
    const a = await h.client();
    assert.ok(await until(() => h.conns.length === 1));
    a.write(bare(0x8));                                              // close frame, then the FIN a client sends after it
    a.end();
    assert.ok(await until(() => h.conns[0].closes === 1));
    await settle();
    assert.equal(h.conns[0].closes, 1);
    const free = h.limits.openConnection("203.0.113.9"), more = h.limits.openConnection("203.0.113.9");
    assert.ok(free && more, "both places are free");
  } finally { await h.stop(); }
});

test("data sent just before the FIN is still handled, then the connection closes", async () => {
  const h = await harness();
  try {
    const got = [];
    const a = await h.client();
    assert.ok(await until(() => h.conns.length === 1));
    h.conns[0].conn.onmessage = (t) => got.push(t);
    const text = Buffer.from("hi"), mask = [1, 2, 3, 4];
    const body = Buffer.from(text.map((x, i) => x ^ mask[i & 3]));
    a.write(Buffer.concat([Buffer.from([0x81, 0x80 | text.length]), Buffer.from(mask), body]));
    a.end();
    assert.ok(await until(() => h.conns[0].closes === 1));
    assert.deepEqual(got, ["hi"]);
  } finally { await h.stop(); }
});

test("the server: connections that half-close do not hold the address's places", async () => {
  const { port } = await startServer({ env: { LIMIT_CONNECTIONS: "2" } });
  const open = () => new Promise((res, rej) => {
    const req = request({ port, path: "/ws", headers: HEADERS });
    req.on("upgrade", (r, socket, head) => {
      let buf = head; socket.on("data", (d) => { buf = Buffer.concat([buf, d]); }); socket.on("error", () => {});
      res({ socket, got: () => buf });
    });
    req.on("error", rej);
    req.end();
  });
  const a = await open(), b = await open();
  a.socket.end(); b.socket.end();
  // Each end is noticed and its place given back: a third and fourth connection are seated and answer a ping (a refused one is told so).
  await settle(300);
  for (let i = 0; i < 2; i++) {
    const c = await open();
    c.socket.write(Buffer.concat([Buffer.from([0x89, 0x80]), Buffer.from([1, 2, 3, 4])]));
    assert.ok(await until(() => c.got().length >= 2), "answered");
    assert.equal(c.got()[0] & 15, 0xa, "a pong, not the refusal");
    c.socket.destroy();
  }
});
