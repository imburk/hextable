// What may wait for a peer, second part (#1426, T179 (4a)): the one frame that may wait whole is any frame that does not fit a socket that
// has caught up, not only one larger than the limit, and only one such frame waits at a time. And `drained`, which the table server
// holds an export's place by. A fake socket whose waiting bytes the test sets, so sizes need not fight the kernel's buffers.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { after, test } from "node:test";
import { acceptWebSocket } from "../src/ws.js";

class FakeSocket extends EventEmitter {
  constructor() { super(); this.writableLength = 0; this.destroyed = false; }
  setNoDelay() {}
  write(data) { this.writableLength += data.length; return true; }
  end() { this.writableLength = 0; }
  destroy() { if (this.destroyed) return; this.destroyed = true; queueMicrotask(() => this.emit("close")); }
  read(n) { this.writableLength = Math.max(0, this.writableLength - n); }       // the peer read n bytes
}
const LIMIT = 1000;
function fake() {
  const socket = new FakeSocket(), told = [];
  const conn = acceptWebSocket({ headers: { upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } }, socket, { maxBacklog: LIMIT });
  socket.writableLength = 0;                                     // the handshake is not counted
  conn.onbacklog = (waiting, limit) => told.push([waiting, limit]);
  return { socket, conn, told };
}
const text = (n) => "x".repeat(n);

test("a frame that does not fit a caught-up socket may wait whole, though it is smaller than the limit", () => {
  const c = fake();
  c.conn.send(text(300));                                         // 300 waiting, inside the limit
  c.conn.send(text(800));                                         // 1100 together: it does not fit; on main it closed here
  assert.equal(c.conn.open, true);
  assert.equal(c.told.length, 0);
});

test("a frame larger than the limit still may; one as large as nine limits too", () => {
  for (const n of [LIMIT + 1, 9 * LIMIT]) {
    const c = fake();
    c.conn.send(text(n));
    assert.equal(c.conn.open, true, `a frame of ${n}`);
  }
  const c = fake();
  c.conn.send(text(300)); c.conn.send(text(9 * LIMIT));
  assert.equal(c.conn.open, true, "a frame of nine limits behind 300 waiting");
});

test("only one such frame waits at a time, also when what waits is under the limit again", () => {
  const c = fake();
  c.conn.send(text(300));
  c.conn.send(text(800));                                         // the one that may wait: 1100 waiting
  c.socket.read(200);                                             // 900 waiting: under the limit, but the large frame is still in it
  assert.equal(c.conn.open, true);
  c.conn.send(text(800));                                         // behind the large frame: inside the limit, so it waits like any other
  assert.equal(c.conn.open, true);
  c.conn.send(text(800));                                         // 1600 behind it: past the limit; a second large frame is not let wait whole
  assert.equal(c.conn.open, false, "closed: a second frame may not wait whole");
  assert.equal(c.told.length, 1);
});

test("once the large frame was read another may wait; what queues behind a large frame is held to the limit", () => {
  const c = fake();
  c.conn.send(text(800)); c.conn.send(text(800));                 // the first fits; the second does not and is let wait (before: 804)
  assert.equal(c.conn.open, true);
  c.socket.read(c.socket.writableLength);                         // the peer read everything
  c.conn.send(text(700)); c.conn.send(text(700));                 // the first fits; the second is the next one allowed to wait
  assert.equal(c.conn.open, true, "after it was all read the next large frame may wait");

  const d = fake();
  d.conn.send(text(5000));
  for (let i = 0; i < 10 && d.conn.open; i++) d.conn.send(text(100));
  assert.equal(d.conn.open, false, "nine hundreds behind the frame are inside the limit, the tenth is not");
  const e = fake();
  e.conn.send(text(5000));
  for (let i = 0; i < 9; i++) e.conn.send(text(100));
  assert.equal(e.conn.open, true, "nine hundreds behind it are");
});

test("a frame that fits is never the one that waits whole: two frames of 400 and a third that brings it past the limit still close", () => {
  const c = fake();
  c.conn.send(text(450)); c.conn.send(text(450));                 // 908 waiting, under the limit
  assert.equal(c.conn.open, true);
  c.conn.send(text(450));                                         // does not fit, caught up: the one allowed, so open
  assert.equal(c.conn.open, true);
  c.conn.send(text(450));                                         // behind it 450: fine
  c.conn.send(text(450));                                         // 900 behind: fine
  c.conn.send(text(450));                                         // 1350 behind the large frame and more waiting than the limit: closed
  assert.equal(c.conn.open, false);
});

test("drained settles when what was sent has been read, or the connection ends", async () => {
  const c = fake();
  c.conn.send(text(5000));
  let done = false;
  c.conn.drained().then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(done, false, "not while it waits");
  c.socket.read(10_000);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(done, true, "once nothing waits");

  const d = fake();
  d.conn.send(text(5000));
  let ended = false;
  d.conn.drained().then(() => { ended = true; });
  d.conn.close();
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(ended, true, "a connection that was closed settles it");
  assert.equal(await fake().conn.drained(), undefined, "nothing waiting: at once");
});

test("drained with a deadline closes a peer that has not taken what waits, as a backlog does, and settles", async () => {
  const keep = setTimeout(() => {}, 5000);                        // a real connection keeps the process alive; the fake one does not
  after(() => clearTimeout(keep));
  const c = fake();
  c.conn.send(text(5000));                                        // never read
  const closes = [];
  c.conn.onclose = () => closes.push(1);
  const began = Date.now();
  await c.conn.drained(150);
  assert.ok(Date.now() - began >= 140, "not before the deadline");
  assert.equal(c.conn.open, false);
  assert.equal(c.socket.destroyed, true);
  assert.equal(c.told.length, 1, "told once, like a backlog: the server logs ws-backlog");
  assert.equal(c.told[0][1], LIMIT);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(closes, [1], "onclose follows from the socket, once");

  const d = fake();
  d.conn.send(text(5000));
  const waiting = d.conn.drained(5000);
  d.socket.read(10_000);                                          // taken in time: no close
  await waiting;
  assert.equal(d.conn.open, true);
  assert.equal(d.told.length, 0);
});
