// #2418: the players are told when the table's DM has no connection (the DM's screen plays the monsters), in the `link` channel, and again when the DM is back.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { startServer, stopAll } from "./helpers.js";

after(stopAll);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const AWAY_MS = 400;

function open(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [];
    const c = {
      ws, got, send: (m) => ws.send(JSON.stringify(m)),
      until: async (fn, ms = 5000, what = "a message") => { for (const end = Date.now() + ms; Date.now() < end;) { const v = got.find(fn); if (v) return v; await pause(10); } throw new Error(`timed out waiting for ${what}`); },
      links: () => got.filter((m) => m.t === "link"),
    };
    ws.onmessage = (ev) => got.push(JSON.parse(ev.data));
    ws.onopen = () => resolve(c);
    ws.onerror = () => reject(new Error("socket error"));
  });
}
const welcome = (c) => c.until((m) => m.t === "welcome");
async function join(port, dm, code, name) {
  const p = await open(port);
  p.send({ t: "join", code, name });
  const w = await welcome(p);
  dm.send({ t: "approve", userId: w.userId, ok: true });
  await p.until((m) => m.t === "welcome" && m.approved, 5000, "approval");
  return Object.assign(p, { id: w.userId, token: w.token });
}
async function table() {
  const { port } = await startServer({ env: { DM_AWAY_MS: String(AWAY_MS) } });
  const dm = await open(port);
  dm.send({ t: "host", name: "DM" });
  const w = await welcome(dm);
  const ann = await join(port, dm, w.code, "Ann");
  return { port, dm, ann, code: w.code, token: w.token, id: w.userId };
}
const resume = async (port, code, token) => { const c = await open(port); c.send({ t: "resume", code, token }); await welcome(c); return c; };

test("the DM's last connection closing is told to the players after a moment, with nothing of the game in it; coming back is told too", async () => {
  const { port, dm, ann, code, token, id } = await table();
  dm.ws.close();
  await pause(AWAY_MS / 4);
  assert.deepEqual(ann.links(), [], "a blink is not told");
  assert.deepEqual(await ann.until((m) => m.t === "link"), { t: "link", from: id, state: "away" });
  const seen = ann.got.length;
  await pause(AWAY_MS);
  assert.equal(ann.got.filter((m, i) => i >= seen && m.t === "link").length, 0, "told once");
  await resume(port, code, token);
  await ann.until((m) => m.t === "link" && m.state === "good");
  assert.deepEqual(ann.links(), [{ t: "link", from: id, state: "away" }, { t: "link", from: id, state: "good" }]);
});

test("a reload says nothing, and a second connection of the DM's keeps the DM at the table", async () => {
  const { port, dm, ann, code, token } = await table();
  dm.ws.close();
  const again = await resume(port, code, token);
  const second = await resume(port, code, token);
  await pause(AWAY_MS * 2);
  assert.deepEqual(ann.links(), []);
  again.ws.close();
  await pause(AWAY_MS * 2);
  assert.deepEqual(ann.links(), [], "the other connection is the DM still");
  second.ws.close();
  await ann.until((m) => m.t === "link" && m.state === "away");
});

test("a player who sits down or reconnects while the DM is away is told; someone waiting to be let in is not", async () => {
  const { port, dm, ann, code, id } = await table();
  const bo = await join(port, dm, code, "Bo");
  const late = await open(port);
  late.send({ t: "join", code, name: "Late" });
  await welcome(late);
  dm.ws.close();
  await ann.until((m) => m.t === "link" && m.state === "away");
  bo.ws.close();
  const back = await resume(port, code, bo.token);
  assert.deepEqual(await back.until((m) => m.t === "link"), { t: "link", from: id, state: "away" });
  assert.deepEqual(late.links(), []);
});

test("a DM who leaves with nobody there: the first player let in afterwards is told after the same moment", async () => {
  const { port, dm, ann, code } = await table();
  ann.ws.close();
  await pause(100);
  dm.ws.close();
  await pause(AWAY_MS);
  const back = await resume(port, code, ann.token);
  assert.deepEqual(await back.until((m) => m.t === "link"), { t: "link", from: "dm", state: "away" });
});

test("a client cannot say the DM is away", async () => {
  const { dm, ann } = await table();
  dm.send({ t: "link", state: "away" });
  ann.send({ t: "link", state: "away" });
  await pause(200);
  assert.deepEqual(ann.links(), []);
  assert.deepEqual(dm.links(), []);
});
