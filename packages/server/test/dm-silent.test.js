// #2422: a DM connection from which nothing at all arrives, closed by nobody (a locked phone, a lost network), no longer counts as here. The DM
// of these tests is a raw socket, because a WebSocket client answers pings by itself: this one answers only while `pongs` is true.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { after, test } from "node:test";
import { startServer, stopAll } from "./helpers.js";

const raws = [];
after(async () => { for (const r of raws) r.socket.destroy(); await stopAll(); });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const AWAY_MS = 300, SILENT_MS = 900;

const reader = (got) => async (fn, ms = 5000, what = "a message") => { for (const end = Date.now() + ms; Date.now() < end;) { const v = got.find(fn); if (v) return v; await pause(10); } throw new Error(`timed out waiting for ${what}`); };
function open(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [];
    const c = { ws, got, send: (m) => ws.send(JSON.stringify(m)), until: reader(got), links: () => got.filter((m) => m.t === "link").map((m) => m.state) };
    ws.onmessage = (ev) => got.push(JSON.parse(ev.data));
    ws.onopen = () => resolve(c);
    ws.onerror = () => reject(new Error("socket error"));
  });
}
function openRaw(port) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "localhost"), got = [];
    let buf = Buffer.alloc(0), up = false;
    const frame = (opcode, payload) => {
      const mask = randomBytes(4), n = payload.length;
      assert.ok(n < 126);
      socket.write(Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | n]), mask, Buffer.from(payload.map((b, i) => b ^ mask[i & 3]))]));
    };
    const c = { socket, got, pongs: true, pings: 0, closed: false, until: reader(got), send: (m) => frame(0x1, Buffer.from(JSON.stringify(m))), pong: () => frame(0xa, Buffer.alloc(0)) };
    raws.push(c);
    socket.on("error", reject);
    socket.on("close", () => { c.closed = true; });
    socket.on("connect", () => socket.write(`GET /ws HTTP/1.1\r\nHost: localhost:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`));
    socket.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!up) {
        const end = buf.indexOf("\r\n\r\n");
        if (end < 0) return;
        up = true; buf = buf.subarray(end + 4); resolve(c);
      }
      for (;;) {
        if (buf.length < 2) return;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const opcode = buf[0] & 0x0f, payload = buf.subarray(off, off + len);
        buf = buf.subarray(off + len);
        if (opcode === 0x1) got.push(JSON.parse(payload.toString("utf8")));
        else if (opcode === 0x9) { c.pings++; if (c.pongs) frame(0xa, payload); }
      }
    });
  });
}
const welcome = (c) => c.until((m) => m.t === "welcome");
async function join(port, dm, code, name) {
  const p = await open(port);
  p.send({ t: "join", code, name });
  const w = await welcome(p);
  dm.send({ t: "approve", userId: w.userId, ok: true });
  await p.until((m) => m.t === "welcome" && m.approved, 5000, "approval");
  return Object.assign(p, { token: w.token });
}
async function table() {
  const { port, stop, child } = await startServer({ env: { DM_AWAY_MS: String(AWAY_MS), DM_SILENT_MS: String(SILENT_MS) } });
  const dm = await openRaw(port);
  dm.send({ t: "host", name: "DM" });
  const w = await welcome(dm);
  const ann = await join(port, dm, w.code, "Ann");
  return { port, stop, child, dm, ann, code: w.code, token: w.token };
}
const away = (c, ms) => c.until((m) => m.t === "link" && m.state === "away", ms, "away");

test("a DM who goes silent without closing is told away after the time, and is not closed", async () => {
  const { dm, ann } = await table();
  dm.pongs = false;
  await pause(SILENT_MS / 2);
  assert.deepEqual(ann.links(), [], "not before the time");
  await away(ann);
  assert.ok(dm.pings >= 1, "asked first");
  await pause(SILENT_MS);
  assert.deepEqual(ann.links(), ["away"], "told once");
  assert.equal(dm.closed, false);
});

test("a DM who answers pings only, as a hidden or idle page does, stays here", async () => {
  const { dm, ann } = await table();
  await pause(SILENT_MS * 3);
  assert.ok(dm.pings >= 2, "a quiet connection is asked again each time");
  assert.deepEqual(ann.links(), []);
});

test("the first thing that arrives makes the DM here again, with the same seat and powers; silent again is told again", async () => {
  const { port, dm, ann, code } = await table();
  dm.pongs = false;
  await away(ann);
  dm.pong();
  await ann.until((m) => m.t === "link" && m.state === "good", 5000, "good");
  await join(port, dm, code, "Bo");       // the DM still lets people in
  await ann.until(() => ann.links().length === 3, 5000, "away again");
  assert.deepEqual(ann.links(), ["away", "good", "away"]);
  dm.send({ t: "ping", n: 1 });       // a message does as well as a pong
  await ann.until(() => ann.links().length === 4, 5000, "good again");
  assert.equal(ann.links()[3], "good");
});

test("a second connection of the DM's that still answers keeps the DM at the table", async () => {
  const { port, dm, ann, code, token } = await table();
  const second = await open(port);       // answers pings by itself
  second.send({ t: "resume", code, token });
  await welcome(second);
  dm.pongs = false;
  await pause(SILENT_MS * 2);
  assert.deepEqual(ann.links(), []);
  second.ws.close();
  await away(ann);       // the silent one does not count
  assert.deepEqual(ann.links(), ["away"]);
});

test("a table with no player waiting is left alone; one who sits down later is told only once the DM has had time to answer", async () => {
  const { port, dm, ann, code } = await table();
  dm.pongs = false;
  ann.ws.close();
  await pause(100);
  const before = dm.pings;
  await pause(SILENT_MS * 2);
  assert.equal(dm.pings, before, "nothing is sent");
  const back = await open(port);
  back.send({ t: "resume", code, token: ann.token });
  await welcome(back);
  await pause(SILENT_MS / 6);
  assert.deepEqual(back.links(), [], "the DM is asked first");
  await away(back);
  assert.equal(dm.pings, before + 1);
});

test("a closed table: everyone gone, the server says nothing more and stops", async () => {
  const { dm, ann, stop, child } = await table();
  dm.pongs = false;
  await away(ann);
  ann.ws.close();
  dm.socket.destroy();
  await pause(SILENT_MS);
  assert.equal(child.exitCode, null, "still up");
  await stop();
});
