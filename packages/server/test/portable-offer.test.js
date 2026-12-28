// A character offered to a table through the server (docs/specs/portable-characters.md, P5): the offer, the DM's review, and who is told what.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pregens } from "../../rules/src/content/srd52/pregens.js";
import { characterFile } from "../../rules/src/characterfile.js";
import { createCharRecords, createHeads } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables, OFFER_FRAME_BYTES } from "../src/tables.js";
import { startServer, stopAll, within } from "./helpers.js";
import { twin } from "./twin.js";

const file = (over = {}, extra = {}) => {
  const r = characterFile({ cid: "c".repeat(22), sheet: { ...structuredClone(pregens[0].sheet), name: "Kerrin", ...over }, born: { level: 1, how: "built", by: "self" }, ...extra });
  return r.file ?? assert.fail(r.problems.join(" "));
};
const rich = () => file({ name: "Zorblax" }, { coins: { gp: 7000 } });

function world(options = {}) {
  let time = 1_000_000;
  const tables = createTables({ seed: () => 5, now: () => time, ...options });
  const sit = (first) => {
    const got = [], frames = [];
    const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))), frameMax: (n) => frames.push(n) });
    const c = { got, frames, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), leave: () => session.disconnect() };
    c.say(first);
    return c;
  };
  const dm = sit({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const join = (name, ok = false) => { const c = sit({ t: "join", code, name }); c.id = c.last("welcome").userId; if (ok) dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
  const act = (action) => { const n = dm.got.length; dm.say({ t: "act", action }); assert.equal(dm.got.slice(n).find((m) => m.t === "error"), undefined); };
  return { tables, dm, join, act, get t() { return tables.get(code); }, wait: () => { time += 11_000; } };
}
const range = (w) => w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });

test("a pending member's offer: the DM gets a summary and the report, the owner only their own file's, nobody else anything", () => {
  const w = world(), sam = w.join("Sam", true), pat = w.join("Pat");
  const before = sam.got.length;
  pat.say({ t: "offer", character: rich() });
  const [o] = w.dm.last("lobby").offers;
  assert.deepEqual([o.userId, o.name, o.level, o.verdict, o.customs], [pat.id, "Zorblax", 1, "none", ["Coins"]]);
  assert.ok(o.report.some((d) => d.key === "level" && /Set a level range/.test(d.detail)));
  const mine = pat.last("offerResult");
  assert.equal(mine.status, "waiting");
  assert.ok(mine.report.some((d) => d.key === "customs:coins"));
  assert.equal(mine.report.some((d) => d.kind === "level" || d.kind === "rules" || d.tick || d.can), false, "no table setting");
  assert.equal(sam.got.length, before, "another player is sent nothing");
  range(w);
  assert.equal(w.dm.last("lobby").offers[0].report.some((d) => d.key === "level"), false, "the report follows the settings");
  assert.equal(JSON.stringify(sam.got).includes("Zorblax"), false);
  assert.ok(pat.frames.includes(OFFER_FRAME_BYTES), "the frame is raised for a player");
  w.act({ type: "setting", key: "characters", value: "new" });
  assert.equal(pat.frames.at(-1), 0);
});

test("refused: the DM's own, a new-characters table, a second within ten seconds, over 192 KB, a fourth held", () => {
  const w = world(), pat = w.join("Pat");
  const why = (c, m) => { c.say(m); return c.last("error")?.error ?? ""; };
  assert.match(why(w.dm, { t: "offer", character: file() }), /setSheet/);
  assert.match(why(pat, { t: "offer", character: "x".repeat(200 * 1024) }), /over 192 KB/);
  assert.match(why(pat, { t: "offer", character: file() }), /just offered/);
  w.wait();
  w.act({ type: "setting", key: "characters", value: "new" });
  assert.match(why(pat, { t: "offer", character: file() }), /does not take/);
  w.act({ type: "setting", key: "characters", value: "own" });
  pat.say({ t: "offer", character: file() });
  for (const n of ["A", "B"]) w.join(n).say({ t: "offer", character: file() });
  assert.match(why(w.join("C"), { t: "offer", character: file() }), /can't take an offer/);
  assert.equal(w.t.members.filter((m) => m.offer).length, 3);
  assert.match(why(pat, { t: "offerResult", userId: pat.id, ok: true }), /Only the DM/);
});

test("accepting sends admit: the pending member is let in with the character, coins held back at customs", () => {
  const w = world(), pat = w.join("Pat");
  range(w);
  pat.say({ t: "offer", character: rich() });
  w.dm.say({ t: "offerResult", userId: pat.id, ok: true });
  assert.match(w.dm.last("error").error, /History/, "own-trusted wants the tick");
  assert.equal(pat.last("welcome").approved, false, "a refusal lets nobody in");
  w.dm.say({ t: "offerResult", userId: pat.id, ok: true, ack: true, choices: { "customs:coins": "hold" }, note: "Welcome" });
  const e = Object.values(w.t.state.entities).find((x) => x.name === "Zorblax");
  assert.deepEqual([e.owner, e.coins], [pat.id, { gp: 500 }]);
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").note], ["changed", "Welcome"]);
  assert.equal(pat.last("welcome").approved, true);
  assert.match(JSON.stringify(pat.got), /Zorblax[^]*"owner"|"owner"[^]*Zorblax/, "and is sent the game");
  assert.equal(w.t.members.some((m) => m.offer), false);
  assert.equal(w.dm.last("lobby").offers, undefined);
});

test("declining says why and leaves the game as it was; a reconnect is told of the offer still waiting", () => {
  const w = world(), pat = w.join("Pat", true);
  pat.say({ t: "offer", character: file() });
  const token = pat.last("welcome").token, code = pat.last("welcome").code;
  const got = [];
  w.tables.connect({ send: (m) => got.push(m) }).receive({ t: "resume", code, token });
  assert.equal(got.find((m) => m.t === "offerResult")?.status, "waiting");
  const before = JSON.stringify(w.t.state);
  w.dm.say({ t: "offerResult", userId: pat.id, ok: false, note: "Too shiny" });
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").note], ["refused", "Too shiny"]);
  assert.equal(JSON.stringify(w.t.state), before);
});

// The hidden thing is another member's offer: waiting, reviewed and declined. Sam is sent the same bytes with it and without.
for (const [name, answer] of [["waiting", null], ["declined", { ok: false }]]) {
  test(`twin: another member's offer, ${name}`, () => {
    twin({
      players: ["Sam"],
      setup(w) {
        const got = [];
        const session = w.tables.connect({ send: (m) => got.push(m) });
        session.receive({ t: "join", code: w.code, name: "Pat" });
        w.pat = { got, say: (m) => session.receive(m), id: got.find((m) => m.t === "welcome").userId };
      },
      steps: [{ by: "dm", act: { type: "setting", key: "level", value: { min: 1, max: 5 } } }],
      mask: (w) => [w.pat.id],
    }, (w) => {
      w.pat.say({ t: "offer", character: rich() });
      assert.equal(w.pat.got.findLast((m) => m.t === "offerResult").status, "waiting", "the hidden case happened");
      if (answer) w.dm.say({ t: "offerResult", userId: w.pat.id, ...answer });
    });
  });
}

test("a signed history is verified by the server before the offer is kept", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-offer-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const records = createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }) });
  const w = world({ records }), pat = w.join("Pat");
  // The first table makes a signed file of its own fighter: admitted, so the record is sealed.
  range(w);
  pat.say({ t: "offer", character: file() });
  w.dm.say({ t: "offerResult", userId: pat.id, ok: true, ack: true });
  const e = Object.values(w.t.state.entities).find((x) => x.name === "Kerrin"), signed = records.fileFields(w.t, e.id);
  assert.ok(signed, "the record was sealed");
  const other = w.join("Ash");
  other.say({ t: "offer", character: file({}, signed) });
  for (let i = 0; i < 100 && !other.last("offerResult"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(other.last("offerResult")?.status, "waiting");
  assert.equal(w.dm.last("lobby").offers[0].verdict, "signed-here");
});

test("over a real WebSocket a player's frame holds a large offer while the table takes them, and not otherwise", async () => {
  const { port } = await startServer();
  after(stopAll);
  const open = (first) => within(new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [], c = { ws, got };
    c.closed = new Promise((r) => { ws.onclose = (ev) => r(ev.code); });
    c.next = (t) => within(new Promise((r) => { const look = () => { const m = got.find((x) => x.t === t); if (m) r(m); else setTimeout(look, 10); }; look(); }), 10_000, t);
    ws.onopen = () => ws.send(JSON.stringify(first));
    ws.onmessage = (ev) => { got.push(JSON.parse(ev.data)); if (got.length === 1) resolve(c); };
    ws.onerror = () => reject(new Error("socket error"));
  }));
  const dm = await open({ t: "host", name: "Dana" }), { code } = await dm.next("welcome");
  const big = `${JSON.stringify(file())}${" ".repeat(60 * 1024)}`;
  const pat = await open({ t: "join", code, name: "Pat" });
  pat.ws.send(JSON.stringify({ t: "offer", character: big }));
  assert.equal((await pat.next("offerResult")).status, "waiting");
  dm.ws.send(JSON.stringify({ t: "act", action: { type: "setting", key: "characters", value: "new" } }));
  await dm.next("undoable");
  await new Promise((r) => setTimeout(r, 200));
  const ash = await open({ t: "join", code, name: "Ash" });
  ash.ws.send(JSON.stringify({ t: "offer", character: big }));
  assert.equal(await within(ash.closed, 10_000, "close"), 1009);
  pat.ws.close(); dm.ws.close();
});
