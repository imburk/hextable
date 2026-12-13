// A table save that fails is tried again (#1745), a few times, with growing gaps, and the failure is logged once. The failure is made
// by putting a folder where the save's temporary file goes, and mended by taking it away.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { startServer, stopAll, within } from "./helpers.js";

after(stopAll);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Poll until `check` returns something truthy.
async function until(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) { const v = check(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(50); }
}
// A socket as the DM: host a table, then act on request. Resolves { code, act(action), close() } once welcomed.
function dm(port) {
  return within(new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: "host", name: "Dana" }));
    ws.onerror = () => reject(new Error("socket error"));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.t === "welcome") resolve({ code: m.code, act: (action) => ws.send(JSON.stringify({ t: "act", action })), close: () => ws.close() });
    };
  }), 10_000, "the welcome");
}
const saved = (data, code) => { try { return readFileSync(join(data, `${code}.json`), "utf8"); } catch { return ""; } };
const count = (text, re) => (text.match(re) ?? []).length;

test("a failed save is tried again until it works, and the failure is logged once", async () => {
  const s = await startServer({ env: { SAVE_RETRY_MS: "100" }, stderr: "pipe" });
  const t = await dm(s.port);
  await until(() => saved(s.data, t.code), "the first save");
  const tmp = join(s.data, `${t.code}.json.tmp`);
  mkdirSync(tmp);                                                    // the next save cannot be written
  t.act({ type: "chronicle", title: "Written after the failure" });
  await until(() => /Could not save table/.test(s.stderr()), "the failure to be logged");
  await sleep(500);                                                  // several tries (100 ms, 200 ms, 400 ms apart) fail meanwhile
  assert.ok(!saved(s.data, t.code).includes("Written after the failure"), "nothing was written yet");
  rmSync(tmp, { recursive: true });                                  // mended: the next try works
  await until(() => saved(s.data, t.code).includes("Written after the failure"), "the retry to save the table");
  assert.equal(count(s.stderr(), /Could not save table/g), 1, "one line for the failure, not one for each try");
  t.close();
});

test("the tries are bounded, quiet, and do not keep a stopping server waiting", async () => {
  const s = await startServer({ env: { SAVE_RETRY_MS: "50" }, stderr: "pipe" });
  const t = await dm(s.port);
  await until(() => saved(s.data, t.code), "the first save");
  mkdirSync(join(s.data, `${t.code}.json.tmp`));
  t.act({ type: "chronicle", title: "Never written" });
  await until(() => /giving up/.test(s.stderr()), "the tries to run out");         // 50 + 100 + 200 + 400 + 800 ms
  const log = s.stderr();
  assert.equal(count(log, /Could not save table/g), 1, "the failure is logged once");
  assert.equal(count(log, /giving up/g), 1, "and the end of the tries once");
  await sleep(500);
  assert.equal(count(s.stderr(), /Could not save table|giving up/g), 2, "nothing more is logged or tried after it gives up");
  const stopped = Date.now();
  await within(s.stop(), 5000, "the server to stop");
  assert.ok(Date.now() - stopped < 3000, "stopping did not wait for a timer");
  t.close();
});

test("a server stopped while a retry is waiting exits at once", async () => {
  const s = await startServer({ env: { SAVE_RETRY_MS: "60000" }, stderr: "pipe" });
  const t = await dm(s.port);
  await until(() => saved(s.data, t.code), "the first save");
  mkdirSync(join(s.data, `${t.code}.json.tmp`));
  t.act({ type: "chronicle", title: "Waiting" });
  await until(() => /Could not save table/.test(s.stderr()), "the failure to be logged");
  const stopped = Date.now();
  await within(s.stop(), 5000, "the server to stop");              // a retry a minute away is waiting; the exit does not wait for it
  assert.ok(Date.now() - stopped < 3000);
  t.close();
});
