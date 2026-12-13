// A request line the URL class cannot read (`GET //`, `GET http://[`) is answered 400 and the server carries on (#1745). It once
// threw outside any try: an unhandled rejection in the request handler and an uncaught exception in the upgrade handler, which ended
// the process and every table on it.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { after, test } from "node:test";
import { startServer, stopAll, within } from "./helpers.js";

after(stopAll);

// Send these bytes as they are (an HTTP client would refuse to) and resolve with what the server wrote back before it closed.
function raw(port, text) {
  return within(new Promise((resolve, reject) => {
    const s = connect({ port, host: "127.0.0.1" }), got = [];
    s.on("connect", () => s.write(text));
    s.on("data", (d) => got.push(d));
    s.on("close", () => resolve(Buffer.concat(got).toString("latin1")));
    s.on("error", reject);
  }), 8000, "the server's answer");
}
const upgrade = (target) => `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;
const plain = (target) => `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`;

test("a request URL the URL class cannot read is answered 400, with and without an Upgrade header, and the server lives", async () => {
  const s = await startServer({ stderr: "pipe" });
  for (const target of ["//", "http://[", "//[", "http://"]) {
    assert.match(await raw(s.port, upgrade(target)), /^HTTP\/1\.1 400 /, `upgrade ${target}`);
    assert.match(await raw(s.port, plain(target)), /^HTTP\/1\.1 400 /, `plain ${target}`);
  }
  assert.equal(s.child.exitCode, null, "the server is still running");
  const ok = await fetch(`http://localhost:${s.port}/api/ping`);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  // a good upgrade still works
  assert.match(await within(new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${s.port}/ws`);
    ws.onopen = () => { ws.close(); resolve("open"); };
    ws.onerror = () => resolve("error");
  }), 8000, "the socket"), /open/);
});
