// A minimal WebSocket server (RFC 6455) on Node's built-in http and crypto, so
// the table server has no dependencies. Text messages only, which is all the
// table protocol uses.
//
//   acceptWebSocket(req, socket, { maxPayload, maxBacklog, maxFrames }) -> conn | null
//   maxFrames: the most frames one message may be split into (default MAX_FRAMES); past it the connection is closed with 1009
//   conn.maxPayload can be changed while open (the table server raises it for the DM)
//   conn.send(string), conn.close(), conn.onmessage = (string) => {}, conn.onclose = () => {}
//   conn.oncontrol = () => boolean   asked before a ping or pong frame is handled; false drops the frame and closes the connection
//                                    (the table server takes a token from the connection's message bucket there)
//   conn.ping()      send a ping frame; a browser answers it by itself, a hidden page's too
//   conn.onheard = () => {}   told after each arrival from the peer that left the connection open: any bytes (a message, a part of one,
//                                    a ping, a pong), never its close (#2422)
//   conn.onbacklog = (waiting, limit) => {}   told, once, that the connection is being closed because its peer stopped reading
//   conn.drained(deadlineMs?) -> Promise   settles once everything sent so far has left the server's memory (the kernel took it; it is not a
//                                    receipt from the peer), or the connection is gone; with a deadline, a peer still not reading when it
//                                    passes is closed as a backlog is (`onbacklog`, socket destroyed) and the promise settles
import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
// A control frame (close, ping, pong) carries at most 125 bytes and is never split (RFC 6455, 5.5).
const CONTROL_MAX = 125;
// How much may wait to be sent to one peer (#1392). A peer that stops reading is otherwise sent every update of its table into the
// server's memory. Eight times the largest map document a DM may send (1 MiB, `MAX_MAP_ACTION_BYTES`), so several whole views of the
// largest map may be waiting for a slow phone. The largest frame the server sends is larger than any sensible limit: the DM's table
// export (`export`: the table's files as base64, up to 24 MiB of files = 32 MiB of text, a world pack of up to 4 MiB, and the state).
// So one frame that does not fit (what is waiting and the frame together pass the limit) may wait whole when it was sent to a socket
// that had caught up and has no such frame still waiting; the limit then counts what is queued behind it. At most the limit, one such
// frame and the limit again are ever held for one connection (#1426: the rule was once "a frame larger than the limit", which closed a
// 7 MiB frame sent with 2 MiB waiting and let a 9 MiB one through).
export const MAX_BACKLOG = 8 * 1024 * 1024;
// How many frames one message may arrive in (#1745). A frame with no payload adds nothing to the size of the message, so the size limit
// alone never stopped a peer from sending unfinished empty frames for ever, six bytes each, and each one kept a buffer waiting in memory.
// Browsers send a message as one frame; a thousand is far more than any honest client splits one into.
export const MAX_FRAMES = 1024;

export function acceptWebSocket(req, socket, { maxPayload = 256 * 1024, maxBacklog = MAX_BACKLOG, maxFrames = MAX_FRAMES } = {}) {
  const key = req.headers["sec-websocket-key"];
  if (req.headers.upgrade?.toLowerCase() !== "websocket" || !key) {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return null;
  }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const conn = { onmessage: null, onclose: null, oncontrol: null, onheard: null, onbacklog: null, open: true, maxPayload, maxBacklog, maxFrames };
  // What has arrived and is not yet a whole frame: the chunks as they came and their total length. They are joined once, when the
  // frame they belong to is all here, so a large frame that arrives in small pieces is copied once and not once per piece.
  let chunks = [], have = 0, parts = [], partsSize = 0, partsFrames = 0;
  // The first n bytes waiting, in one piece. Only a frame's header is read this way (14 bytes at most), so at most the first
  // chunks are joined, once for a frame.
  const front = (n) => {
    while (chunks.length > 1 && chunks[0].length < n) { const a = chunks.shift(); chunks[0] = Buffer.concat([a, chunks[0]]); }
    return chunks[0];
  };

  const frame = (opcode, payload) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | opcode, n])
      : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
      : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h; })();
    return Buffer.concat([head, payload]);
  };
  let draining = false, ended = false;
  const finish = () => { if (ended) return; ended = true; conn.onclose?.(); };       // onclose is called once
  const shut = () => {
    if (!conn.open) return;
    conn.open = false;
    socket.destroy();
    finish();
  };
  // Say goodbye without losing the goodbye. Destroying a socket that still has
  // unread data makes the kernel send a reset, and a client that is mid-write
  // of a huge frame then sees 1006 and never reads the close frame. So: write
  // the close frame, end our side (FIN, not RST), keep reading and discarding
  // whatever the client is still sending, and destroy only once it hangs up or
  // after a short grace period.
  const farewell = (closeFrame) => {
    if (!conn.open) return;
    conn.open = false;
    draining = true;
    chunks = []; have = 0; parts = []; partsSize = 0; partsFrames = 0;
    socket.end(closeFrame);
    const timer = setTimeout(() => socket.destroy(), 2000);
    timer.unref?.();
    socket.once("close", () => clearTimeout(timer));
    finish();
  };
  // Every frame goes out through here, so that what is waiting for the peer is counted. `queued` is every byte handed to the socket
  // and `bigEnd` where the one large frame that may wait whole ends in that count (see MAX_BACKLOG).
  let queued = 0, bigEnd = 0;
  const put = (data) => {
    const before = socket.writableLength;
    // The one frame that may wait whole is a frame that does not fit, sent to a socket that has caught up (at most the limit waiting)
    // while no earlier such frame is still waiting: `queued - before` is what the kernel has taken, `bigEnd` where that frame ends.
    const mayWait = before + data.length > conn.maxBacklog && before <= conn.maxBacklog && bigEnd <= queued - before;
    queued += data.length;
    socket.write(data);
    if (mayWait) bigEnd = queued;
    const waiting = socket.writableLength;
    if (Math.min(waiting, queued - bigEnd) <= conn.maxBacklog) return;
    overflow(waiting);
  };
  // The peer is not reading. Nothing more is queued and the socket is destroyed now, which frees what was waiting; a close frame
  // would only wait behind it. `onclose` is not called from here but when the socket reports that it closed: `send` is called
  // from inside the table's loops over its connections, and a seat must not leave the table in the middle of one.
  const overflow = (waiting) => {
    conn.open = false;
    draining = true;
    chunks = []; have = 0; parts = []; partsSize = 0; partsFrames = 0;
    try { conn.onbacklog?.(waiting, conn.maxBacklog); } catch { /* a log that fails is no reason to fail */ }
    socket.destroy();
  };
  conn.send = (text) => { if (conn.open) put(frame(0x1, Buffer.from(String(text)))); };
  conn.ping = () => { if (conn.open) put(frame(0x9, Buffer.alloc(0))); };
  // Settles when nothing is waiting for the peer any more (the kernel has taken it all), or the connection has ended: the table server holds
  // an export's place until then. A peer that has not taken it by `deadlineMs` is closed as one whose backlog is too long (#1426). Polled, so it
  // works the same on any socket; only a caller that asked for it pays for it.
  conn.drained = (deadlineMs) => new Promise((resolve) => {
    const end = deadlineMs > 0 ? Date.now() + deadlineMs : Infinity;
    const check = () => {
      if (!conn.open || socket.destroyed || socket.writableLength === 0) return resolve();
      if (Date.now() >= end) { overflow(socket.writableLength); return resolve(); }
      setTimeout(check, 100).unref?.();
    };
    check();
  });
  // Too large: say so with the standard close code (1009) rather than just dropping the line.
  const tooBig = () => {
    if (!conn.open) return;
    farewell(frame(0x8, Buffer.from([0x03, 0xf1])));
  };
  // Against the protocol (a control frame that is too long or split): the standard close code (1002).
  const badFrame = () => { farewell(frame(0x8, Buffer.from([0x03, 0xea]))); };
  conn.close = () => { farewell(frame(0x8, Buffer.alloc(0))); };

  const take = (chunk) => {
    chunks.push(chunk); have += chunk.length;
    for (;;) {
      if (have < 2) return;
      let head = front(2);
      const fin = (head[0] & 0x80) !== 0, opcode = head[0] & 0x0f, masked = (head[1] & 0x80) !== 0;
      let len = head[1] & 0x7f, off = 2;
      if (opcode >= 0x8 && (len > CONTROL_MAX || !fin)) return badFrame();
      if (len === 126) { if (have < 4) return; head = front(4); len = head.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (have < 10) return;
        head = front(10);
        const big = head.readBigUInt64BE(2);
        if (big > BigInt(conn.maxPayload)) return tooBig();
        len = Number(big); off = 10;
      }
      if (!masked) return shut();                                // clients must mask
      if (len > conn.maxPayload) return tooBig();
      const need = off + 4 + len;
      if (have < need) return;
      const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, have);       // the one copy of this frame's pieces
      const mask = all.subarray(off, off + 4), payload = Buffer.from(all.subarray(off + 4, need));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      have -= need;
      chunks = have ? [all.subarray(need)] : [];

      if (opcode === 0x8) return conn.close();
      if (opcode === 0x9 || opcode === 0xa) {
        // A ping or a pong costs what a message costs (`oncontrol`); over the budget the connection is closed like any flood.
        if (conn.oncontrol && conn.oncontrol() === false) { if (conn.open) conn.close(); return; }
        if (!conn.open) return;
        if (opcode === 0x9) { put(frame(0xa, payload)); if (!conn.open) return; }   // ping -> pong
        continue;
      }
      if (opcode !== 0x1 && opcode !== 0x0) return shut();      // binary is not part of the protocol
      // Every frame of an unfinished message counts, empty ones too: they add no bytes but each is work and, kept, memory.
      if (len > 0) parts.push(payload);
      partsSize += len; partsFrames++;
      if (partsSize > conn.maxPayload || partsFrames > conn.maxFrames) return tooBig();
      if (!fin) continue;
      const text = Buffer.concat(parts).toString("utf8");
      parts = []; partsSize = 0; partsFrames = 0;
      conn.onmessage?.(text);
      if (!conn.open) return;
    }
  };
  socket.on("data", (chunk) => {
    if (draining) return;                                      // discard until the client hangs up
    take(chunk);
    if (conn.open) conn.onheard?.();
  });
  // A peer that sends a FIN and no close frame has gone away (T179): the HTTP server's sockets allow half-open, so without this
  // nothing runs until a write fails, and an idle connection keeps its place in its address's count for as long as the server runs.
  // After our own close (`farewell`) the peer's FIN is what we were waiting for, and the socket closes by itself.
  socket.on("end", () => { if (conn.open) shut(); });
  socket.on("close", () => { if (conn.open) shut(); else finish(); });
  socket.on("error", () => { shut(); socket.destroy(); });
  return conn;
}
