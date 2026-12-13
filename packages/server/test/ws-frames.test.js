// Unfinished frames with nothing in them (#1745). They add no bytes, so the payload limit never met them, and a peer could send them for
// ever, each kept as a buffer waiting for the message to end. Every frame of an unfinished message is now counted, and a message may
// arrive in at most `maxFrames` of them (MAX_FRAMES by default): past that the connection is closed with 1009.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { acceptWebSocket, MAX_FRAMES } from "../src/ws.js";

// A client's frame, masked. An empty one has no payload bytes at all.
const clientFrame = (opcode, text, { fin = true } = {}) => {
  const body = Buffer.from(text), mask = [1, 2, 3, 4];
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
  return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | body.length]), Buffer.from(mask), body]);
};
class FakeSocket extends EventEmitter {
  constructor() { super(); this.out = []; this.writableLength = 0; this.destroyed = false; this.finished = false; }
  setNoDelay() {}
  write(data) { this.out.push(Buffer.from(data)); return true; }
  end(data) { if (data) this.out.push(Buffer.from(data)); this.finished = true; }
  destroy() { if (this.destroyed) return; this.destroyed = true; queueMicrotask(() => this.emit("close")); }
  closeCode() { const f = Buffer.concat(this.out.slice(1)); return f.length >= 4 && (f[0] & 15) === 8 ? f.readUInt16BE(2) : null; }
}
function fake(options) {
  const socket = new FakeSocket(), got = [], closes = [];
  const conn = acceptWebSocket({ headers: { upgrade: "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } }, socket, options);
  conn.onmessage = (t) => got.push(t);
  conn.onclose = () => closes.push(1);
  return { socket, conn, got, closes };
}
const EMPTY_START = clientFrame(0x1, "", { fin: false }), EMPTY_MORE = clientFrame(0x0, "", { fin: false });

test("a flood of empty unfinished frames closes the connection with 1009 once the cap is passed", () => {
  const c = fake();
  c.socket.emit("data", EMPTY_START);
  for (let i = 1; i < MAX_FRAMES; i++) c.socket.emit("data", EMPTY_MORE);
  assert.equal(c.conn.open, true, "a message in exactly the most frames allowed is let through so far");
  c.socket.emit("data", EMPTY_MORE);
  assert.equal(c.conn.open, false, "one frame more closes it");
  assert.equal(c.socket.closeCode(), 1009);
  assert.equal(c.closes.length, 1);
  assert.deepEqual(c.got, []);
});

test("the same flood in one chunk is cut off too, and a smaller cap can be asked for", () => {
  const c = fake({ maxFrames: 8 });
  c.socket.emit("data", Buffer.concat([EMPTY_START, ...Array.from({ length: 50 }, () => EMPTY_MORE)]));
  assert.equal(c.conn.open, false);
  assert.equal(c.socket.closeCode(), 1009);
});

test("a message split into a few frames, some empty, still arrives, and the count starts again for the next message", () => {
  const c = fake({ maxFrames: 4 });
  for (let round = 0; round < 3; round++) {
    c.socket.emit("data", Buffer.concat([clientFrame(0x1, "he", { fin: false }), EMPTY_MORE, clientFrame(0x0, "llo", { fin: false }), clientFrame(0x0, "")]));
  }
  assert.deepEqual(c.got, ["hello", "hello", "hello"]);
  assert.equal(c.conn.open, true);
  c.socket.emit("data", Buffer.concat([clientFrame(0x1, "a", { fin: false }), EMPTY_MORE, EMPTY_MORE, EMPTY_MORE, clientFrame(0x0, "b")]));
  assert.equal(c.conn.open, false, "five frames is one past the cap of four");
  assert.deepEqual(c.got, ["hello", "hello", "hello"]);
});
