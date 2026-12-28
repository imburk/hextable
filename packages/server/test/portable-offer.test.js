// A character offered to a table through the server (docs/specs/portable-characters.md, P5): the offer, the DM's review, and who is told what.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pregens } from "../../rules/src/content/srd52/pregens.js";
import { characterFile, entryHash } from "../../rules/src/characterfile.js";
import { createCharRecords, createHeads } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables, OFFER_FRAME_BYTES } from "../src/tables.js";
import { startServer, stopAll, within } from "./helpers.js";
import { normalise, twin } from "./twin.js";

const file = (over = {}, extra = {}) => {
  const r = characterFile({ cid: "c".repeat(22), sheet: { ...structuredClone(pregens[0].sheet), name: "Kerrin", ...over }, born: { level: 1, how: "built", by: "self" }, ...extra });
  return r.file ?? assert.fail(r.problems.join(" "));
};
const rich = () => file({ name: "Zorblax" }, { coins: { gp: 7000 } });
// The offer a DM's answer names: the summary's `file`.
const named = (f) => entryHash(JSON.parse(JSON.stringify(f)));

function world(options = {}) {
  let time = 1_000_000;
  const tables = createTables({ seed: () => 5, now: () => time, ...options });
  const sit = (first, addr) => {
    const got = [], frames = [];
    const session = tables.connect({ addr, send: (m) => got.push(JSON.parse(JSON.stringify(m))), frameMax: (n) => frames.push(n) });
    const c = { got, frames, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), leave: () => session.disconnect() };
    c.say(first);
    return c;
  };
  const dm = sit({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const join = (name, ok = false, addr) => { const c = sit({ t: "join", code, name }, addr); c.id = c.last("welcome").userId; if (ok) dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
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
  assert.deepEqual([o.classes, o.sheet.name], [["fighter"], "Zorblax"], "the DM is told the class and sent the sheet");
  assert.ok(o.report.some((d) => d.key === "level" && /Set a level range/.test(d.detail)));
  assert.deepEqual(o.meter, { born: { level: 1, how: "built", by: "self" } }, "with no signed record, how the file says it was made");
  assert.doesNotMatch(JSON.stringify([pat.got, sam.got]), /"(offers|meter|born|differences)":/, "no player is sent the DM's summary");
  const mine = pat.last("offerResult");
  assert.equal(mine.status, "waiting");
  assert.ok(mine.report.some((d) => d.key === "customs:coins"));
  assert.equal(mine.report.some((d) => d.kind === "level" || d.kind === "rules" || d.tick || d.can), false, "no table setting");
  assert.equal(sam.got.length, before, "another player is sent nothing");
  range(w);
  assert.equal(w.dm.last("lobby").offers[0].report.some((d) => d.key === "level"), false, "the report follows the settings");
  assert.equal(w.dm.last("lobby").offers[0].file, o.file, "and names the same file");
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
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(rich()), ok: true });
  assert.match(w.dm.last("error").error, /History/, "own-trusted wants the tick");
  assert.equal(pat.last("welcome").approved, false, "a refusal lets nobody in");
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(rich()), ok: true, ack: true, choices: { "customs:coins": "hold" }, note: "Welcome" });
  const e = Object.values(w.t.state.entities).find((x) => x.name === "Zorblax");
  assert.deepEqual([e.owner, e.coins], [pat.id, { gp: 500 }]);
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").note], ["changed", "Welcome"]);
  assert.deepEqual(pat.last("offerResult").parked, [{ kind: "coins", coins: { gp: 6500 } }], "the owner is told what was held back");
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
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(file()), ok: false, note: "Too shiny" });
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
      if (answer) w.dm.say({ t: "offerResult", userId: w.pat.id, file: named(rich()), ...answer });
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
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(file()), ok: true, ack: true });
  const e = Object.values(w.t.state.entities).find((x) => x.name === "Kerrin"), signed = records.fileFields(w.t, e.id);
  assert.ok(signed, "the record was sealed");
  const other = w.join("Ash");
  other.say({ t: "offer", character: file({}, signed) });
  for (let i = 0; i < 100 && !other.last("offerResult"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(other.last("offerResult")?.status, "waiting");
  assert.equal(w.dm.last("lobby").offers[0].verdict, "signed-here");
  const { meter } = w.dm.last("lobby").offers[0];
  assert.deepEqual([meter.result.verdict, meter.result.meter.length, meter.result.blocks[0].signer, meter.blocks.length], ["signed-here", 20, "here", meter.result.blocks.length], "the DM is sent what the level meter needs");
  // Its owner is told only of their own file: none of the DM's summary, the meter and the sheet's `born` among it. The other player is sent nothing of the offer.
  for (const got of [other.got, pat.got]) assert.doesNotMatch(JSON.stringify(got), /"(offers|meter|signer|born|differences)":/);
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

// ---------- what the review of #2260 found ----------
const offered = (sheet) => ({ ...file(), sheet: { ...file().sheet, ...sheet } });

test("a sheet with lists no character has is refused at once, before anything works through it", () => {
  const w = world(), pat = w.join("Pat");
  const hostile = offered({ classes: Array.from({ length: 230 }, (_, i) => ({ class: "fighter", level: 20, subclass: `z${i}` })), choices: { a: ["hb-a-b"] }, weapons: Array.from({ length: 700 }, (_, i) => `w${i}`) });
  const from = performance.now();
  pat.say({ t: "offer", character: hostile });
  w.join("Sam");
  assert.match(pat.last("error").error, /lists more than a character can have/);
  assert.ok(performance.now() - from < 2000, "no slow work was done");
  assert.equal(w.t.members.some((m) => m.offer), false);
});

test("the DM's report is made once for an offer, and again only when its inputs change", () => {
  const w = world(), pat = w.join("Pat");
  pat.say({ t: "offer", character: rich() });
  assert.equal(w.tables.offerReports(), 1);
  for (const n of ["A", "B", "C"]) w.join(n);
  assert.equal(w.tables.offerReports(), 1, "a join does not make it again");
  range(w);
  assert.equal(w.tables.offerReports(), 2);
});

test("twin: what a table's homebrew holds changes nothing a waiting stranger is sent", () => {
  const pack = (name) => JSON.parse(readFileSync(new URL(`../../rules/test/fixtures/${name}.json`, import.meta.url), "utf8"));
  const lens = "hb-rk-emberglass-lens";
  const run = (name) => {
    const w = world();
    w.dm.say({ t: "pack", op: "add", pack: pack(name) });
    assert.equal(w.dm.last("error"), undefined);
    range(w);
    const pat = w.join("Pat");
    const sheet = { items: [{ id: "i1", item: lens }], spells: [pack("sample-pack").spells[0].id] };
    pat.say({ t: "offer", character: offered(sheet) });
    const welcome = pat.last("welcome");
    return { dm: JSON.stringify(w.dm.last("lobby").offers), pat: normalise(JSON.stringify(pat.got), [[welcome.code, "<code>", true], [welcome.token, "<token>"], [welcome.userId, "<id>"]]) };
  };
  const holds = run("reader-kinds-pack"), other = run("sample-pack");
  assert.match(holds.dm, /Emberglass Lens \(Rare\)/, "the hidden case happened: the table holds the item and the DM is told of it");
  assert.doesNotMatch(holds.pat, /Emberglass Lens/);
  assert.equal(holds.pat, other.pat);
});

test("signed offers verified at once are still held to three", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-offer-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const real = createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }) }), waits = [];
  const w = world({ records: { ...real, judge: () => new Promise((resolve) => waits.push(resolve)) } });
  range(w);
  const first = w.join("Pat");
  first.say({ t: "offer", character: file() });
  w.dm.say({ t: "offerResult", userId: first.id, file: named(file()), ok: true, ack: true });
  const signed = real.fileFields(w.t, Object.values(w.t.state.entities).find((x) => x.name === "Kerrin").id);
  const four = ["A", "B", "C", "D"].map((n) => w.join(n));
  for (const c of four) c.say({ t: "offer", character: file({}, signed) });
  assert.equal(waits.length, 4);
  for (const done of waits) done({ verdict: "signed-here", consistent: true, problems: [] });
  await new Promise((r) => setImmediate(r));
  assert.equal(w.t.members.filter((m) => m.offer).length, 3);
  assert.match(four[3].last("error").error, /can't take an offer/);
});

test("a declined join request goes back to the small frame; rejoining does not reset the ten seconds", () => {
  const w = world(), pat = w.join("Pat", false, "10.0.0.1");
  w.dm.say({ t: "approve", userId: pat.id, ok: false });
  assert.equal(pat.frames.at(-1), 0);
  const a = w.join("Ann", false, "10.0.0.2");
  a.say({ t: "offer", character: file() });
  a.leave();
  const again = w.join("Ann", false, "10.0.0.2");
  again.say({ t: "offer", character: file() });
  assert.match(again.last("error").error, /just offered/);
});

test("the large frame is for an offer alone", async () => {
  const { port } = await startServer();
  after(stopAll);
  const open = (first) => within(new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [], c = { ws, got };
    c.closed = new Promise((r) => { ws.onclose = () => r(true); });
    ws.onopen = () => ws.send(JSON.stringify(first));
    ws.onmessage = (ev) => { got.push(JSON.parse(ev.data)); if (got.length === 1) resolve(c); };
    ws.onerror = () => reject(new Error("socket error"));
  }));
  const dm = await open({ t: "host", name: "Dana" }), pat = await open({ t: "join", code: dm.got[0].code, name: "Pat" });
  pat.ws.send(JSON.stringify({ t: "sync", pad: "p".repeat(40_000) }));
  await within(pat.closed, 5000, "close");
  assert.ok(pat.got.some((m) => m.error === "That message is too large."));
  dm.ws.close();
});

// What was held back is its owner's alone. Both worlds admit the same character with the same 500 GP; only what was left behind differs.
test("twin: what was parked from another member's file", () => {
  const offer = (gp) => (w) => {
    w.pat.say({ t: "offer", character: file({ name: "Zorblax" }, { coins: { gp } }) });
    w.dm.say({ t: "offerResult", userId: w.pat.id, file: named(file({ name: "Zorblax" }, { coins: { gp } })), ok: true, ack: true, choices: { "customs:coins": "hold" } });
    assert.deepEqual(w.pat.got.findLast((m) => m.t === "offerResult").parked, [{ kind: "coins", coins: { gp: gp - 500 } }], "the hidden case happened");
  };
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
  }, { hide: offer(9000), plain: offer(7000), at: 1 });
});

test("an answer names the offer it saw: one replaced since is refused, and the DM is sent the new one", () => {
  const w = world(), pat = w.join("Pat");
  range(w);
  pat.say({ t: "offer", character: file() });
  const seen = w.dm.last("lobby").offers[0].file;
  w.wait();
  pat.say({ t: "offer", character: rich() });
  for (const answer of [{ ok: true, ack: true }, { ok: false }, { allow: [] }]) {
    for (const stale of [seen, undefined]) {
      const n = w.dm.got.length, mine = pat.got.length;
      w.dm.say({ t: "offerResult", userId: pat.id, file: stale, ...answer });
      assert.match(w.dm.got.slice(n).find((m) => m.t === "error").error, /offered another character since/);
      assert.equal(w.dm.got.slice(n).find((m) => m.t === "lobby").offers[0].name, "Zorblax");
      assert.equal(pat.got.length, mine, "its owner is sent nothing");
    }
  }
  assert.equal(pat.last("welcome").approved, false);
  w.dm.say({ t: "offerResult", userId: pat.id, file: w.dm.last("lobby").offers[0].file, ok: true, ack: true });
  assert.ok(Object.values(w.t.state.entities).some((e) => e.name === "Zorblax"));
});

test("a seated player offers as a joining one does, and hears the DM's answer on coming back if they were away", () => {
  const w = world(), pat = w.join("Pat", true), sam = w.join("Sam", true);
  const { token } = pat.last("welcome"), code = pat.last("welcome").code;
  pat.say({ t: "offer", character: rich() });
  assert.equal(pat.last("offerResult").status, "waiting");
  assert.ok(pat.last("offerResult").report.some((d) => d.key === "customs:coins"), "customs, as for a joining player");
  pat.leave();
  const n = sam.got.length;
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(rich()), ok: false, note: "Too shiny" });
  assert.doesNotMatch(JSON.stringify(sam.got.slice(n)), /Zorblax|Too shiny|offerResult/);
  const back = () => { const got = []; w.tables.connect({ send: (m) => got.push(m) }).receive({ t: "resume", code, token }); return got.filter((m) => m.t === "offerResult"); };
  assert.deepEqual(back().map((m) => [m.status, m.note]), [["refused", "Too shiny"]]);
  assert.deepEqual(back(), [], "told once");
});

// An invented oath in a table's pack, and a character file whose import had Oath of Devotion stand in for it (#2267).
const tinOath = { id: "hb-tin-oath-of-the-tin-cup", name: "Oath of the Tin Cup", class: "paladin", source: "homebrew:tin", checked: false, text: "An oath sworn over tin.",
  features: [{ id: "hb-tin-cup-rite", name: "Cup Rite", level: 3, tier: "manual", checked: false, text: "A rite of tin." }] };
const tinPack = { format: "hextable-pack", v: 1, pack: { id: "tin", name: "Tin", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, subclasses: [tinOath] };
const sworn = () => file({ name: "Odo", class: "paladin", level: 3, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ["athletics", "persuasion"], choices: { "fighting-style": "defense" }, weapons: ["longsword"], spells: [], armour: undefined, shield: undefined, expertise: undefined, extraSkills: undefined, feats: undefined, background: undefined, species: undefined },
  { born: { level: 3, how: "imported-fgxml", by: "self" }, standIns: [{ what: "subclass", name: "Oath of the Tin Cup", id: "devotion", class: "paladin" }] });

test("a stand-in the file names: the DM is offered the table's piece, the player learns of it only once admitted", () => {
  const run = (hold) => {
    const w = world();
    if (hold) { w.dm.say({ t: "pack", op: "add", pack: tinPack }); assert.equal(w.dm.last("error"), undefined); }
    range(w);
    const pat = w.join("Pat");
    pat.say({ t: "offer", character: sworn() });
    assert.equal(pat.last("error"), undefined);
    return { w, pat, o: w.dm.last("lobby").offers[0], waited: JSON.stringify(pat.got.filter((m) => m.t !== "welcome")) };      // the welcome counts the packs, as before
  };
  const holds = run(true), lacks = run(false);
  const row = (r) => r.o.report.find((d) => d.key === "standin:subclass:paladin");
  assert.deepEqual([row(holds).can, row(holds).offer.name, row(lacks).can], [["use", "accept"], "Oath of the Tin Cup", ["accept"]]);
  assert.equal(holds.waited, lacks.waited, "the waiting player is sent the same bytes whether the table holds it or not");
  assert.equal(holds.pat.last("offerResult").report.find((d) => d.kind === "standin").detail, "Oath of the Tin Cup on the sheet; Oath of Devotion stands in.");
  holds.w.dm.say({ t: "offerResult", userId: holds.pat.id, file: holds.o.file, ok: true, ack: true, choices: { "standin:subclass:paladin": "use" } });
  lacks.w.dm.say({ t: "offerResult", userId: lacks.pat.id, file: lacks.o.file, ok: true, ack: true });
  const sub = (r) => Object.values(r.w.t.state.entities).find((e) => e.name === "Odo")?.sheet.subclass;
  assert.deepEqual([sub(holds), sub(lacks)], ["hb-tin-oath-of-the-tin-cup", "devotion"], holds.w.dm.last("error")?.error);
  const told = holds.pat.last("offerResult"), plain = lacks.pat.last("offerResult");
  assert.deepEqual([told.status, plain.status], ["changed", "accepted"]);
  assert.match(told.report.find((d) => d.kind === "standin").detail, /You were admitted with Oath of the Tin Cup\.$/);
  assert.doesNotMatch(JSON.stringify(plain), /admitted with/);
});

test("an offer under a name the table already has says so, with who plays that hero, and follows the table", () => {
  const w = world(), sam = w.join("Sam", true), pat = w.join("Pat");
  pat.say({ t: "offer", character: file({ name: "Odo" }) });
  const same = () => w.dm.last("lobby").offers[0].same;
  assert.equal(same(), undefined);
  w.act({ type: "setSheet", sheet: { ...structuredClone(pregens[0].sheet), name: "ODO" } });
  assert.deepEqual(same(), [{ name: "ODO", player: null }], "added after the offer: the DM is sent the summary again");
  const id = Object.values(w.t.state.entities).find((e) => e.name === "ODO").id;
  w.act({ type: "claim", entity: id, user: sam.id, userName: "Sam" });
  assert.deepEqual(same(), [{ name: "ODO", player: "Sam" }]);
  assert.doesNotMatch(JSON.stringify([pat.got, sam.got]), /"same":/);
});

// ---------- from the review of #2264 ----------
const oldOffer = (c) => c.say({ t: "act", action: { type: "offer", sheet: { ...structuredClone(pregens[0].sheet), name: "Oldfile" } } });

test("a saved game's engine offer is taken off when its player offers through the server, and nobody reads that anyone was declined", () => {
  const w = world(), pat = w.join("Pat", true);
  range(w);
  oldOffer(pat);
  assert.equal(w.t.state.offers.length, 1, "the case");
  pat.say({ t: "offer", character: rich() });
  assert.deepEqual(w.t.state.offers, [], "one row for the DM");
  assert.equal(w.dm.last("lobby").offers.length, 1);
  pat.say({ t: "history" });
  w.dm.say({ t: "history" });
  assert.doesNotMatch(JSON.stringify([pat.got, w.dm.got]), /declined|Replaced by/);
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(rich()), ok: true, ack: true });
  assert.ok(Object.values(w.t.state.entities).some((e) => e.name === "Zorblax" && e.owner === pat.id), w.dm.last("error")?.error);
});

test("an offer is let go when its player gets a hero another way: they are told why and its place is free", () => {
  const w = world(), pat = w.join("Pat", true), sam = w.join("Sam", true);
  pat.say({ t: "offer", character: rich() });
  const n = sam.got.length;
  pat.say({ t: "act", action: { type: "claim", entity: "fighter" } });
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").name], ["dropped", "Zorblax"]);
  assert.equal(w.t.members.some((m) => m.offer), false);
  assert.equal(w.dm.last("lobby").offers, undefined);
  assert.doesNotMatch(JSON.stringify(sam.got.slice(n)), /Zorblax|offerResult/);
  // The DM's gift does it too.
  sam.say({ t: "offer", character: file() });
  w.act({ type: "claim", entity: "rogue", user: sam.id, userName: "Sam" });
  assert.equal(sam.last("offerResult").status, "dropped");
});

test("a hero got while a signed offer is being verified drops it; an answer to an older offer keeps that offer's name", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-offer-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const real = createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }) });
  const first = world({ records: real }), ash = first.join("Ash");
  range(first);
  ash.say({ t: "offer", character: file() });
  first.dm.say({ t: "offerResult", userId: ash.id, file: named(file()), ok: true, ack: true });
  const signed = real.fileFields(first.t, Object.values(first.t.state.entities).find((x) => x.name === "Kerrin").id);
  const waits = [], w = world({ records: { ...real, judge: () => new Promise((resolve) => waits.push(resolve)) } }), pat = w.join("Pat", true);
  pat.say({ t: "offer", character: rich() });
  w.wait();
  pat.say({ t: "offer", character: file({ name: "Newer" }, signed) });
  assert.equal(waits.length, 1);
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(rich()), ok: false });
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").name], ["refused", "Zorblax"]);
  pat.say({ t: "act", action: { type: "claim", entity: "fighter" } });
  waits[0]({ verdict: "signed-here", consistent: true, problems: [] });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([pat.last("offerResult").status, pat.last("offerResult").name], ["dropped", "Newer"]);
  assert.equal(w.t.members.some((m) => m.offer), false);
});

test("a pack added or removed after the offer: the DM is sent the offers again, and Accept takes only what its answer says", () => {
  const w = world(), pat = w.join("Pat");
  range(w);
  pat.say({ t: "offer", character: sworn() });
  const row = () => w.dm.last("lobby").offers[0].report.find((d) => d.key === "standin:subclass:paladin");
  assert.equal(row().offer, undefined);
  const before = pat.got.filter((m) => m.t === "offerResult" || m.t === "lobby").length;
  w.dm.say({ t: "pack", op: "add", pack: tinPack });
  assert.equal(row().offer?.name, "Oath of the Tin Cup", "resent with the offer");
  w.dm.say({ t: "pack", op: "remove", id: "tin" });
  assert.equal(row().offer, undefined, "and without it");
  assert.equal(pat.got.filter((m) => m.t === "offerResult" || m.t === "lobby").length, before, "the waiting player is told nothing of it");
  // An answer made from the row that offered it: refused in words, the new report sent, nobody admitted.
  const answer = { t: "offerResult", userId: pat.id, file: w.dm.last("lobby").offers[0].file, ok: true, ack: true, choices: { "standin:subclass:paladin": "use" } };
  const frames = w.dm.got.filter((m) => m.t === "lobby").length;
  w.dm.say(answer);
  assert.match(w.dm.last("error").error, /this table's piece cannot be used now/);
  assert.equal(w.dm.got.filter((m) => m.t === "lobby").length, frames + 1);
  assert.equal(Object.values(w.t.state.entities).some((e) => e.name === "Odo"), false);
  // With the pack back, an answer that does not say `use` (the DM never saw the offer) admits with the stand-in.
  w.dm.say({ t: "pack", op: "add", pack: tinPack });
  w.dm.say({ ...answer, choices: {} });
  assert.equal(Object.values(w.t.state.entities).find((e) => e.name === "Odo")?.sheet.subclass, "devotion");
});
