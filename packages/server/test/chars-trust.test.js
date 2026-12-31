// A character in two files, and the servers a table trusts (docs/specs/portable-characters.md, Decision 4; stage P10).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pregens } from "../../rules/src/content/srd52/pregens.js";
import { characterFile, entryHash } from "../../rules/src/characterfile.js";
import { createCharRecords, createHeads, readTrusted, TRUSTED_FILE } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables } from "../src/tables.js";
import { diffStreams, normalise } from "./twin.js";

const made = [];
const folder = () => { const d = mkdtempSync(join(tmpdir(), "trust-")); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function server({ operator } = {}) {
  const dir = folder(), identity = loadIdentity({ dir });
  return { identity, records: createCharRecords({ identity, operator, heads: createHeads({ dir }), now: () => Date.parse("2026-12-31T12:00:00Z") }) };
}
function world(records) {
  let time = 1_000_000;
  const tables = createTables({ seed: () => 5, now: () => time, records });
  const streams = {}, ids = {}, tokens = [];
  let code;
  const sit = (who, first) => {
    const got = [], text = (streams[who] = []);
    const session = tables.connect({ send: (m) => { const s = JSON.stringify(m); got.push(JSON.parse(s)); text.push({ text: s, step: null }); } });
    const c = { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t) };
    c.say(first);
    ids[who] = c.last("welcome").userId; tokens.push(c.last("welcome").token);
    return c;
  };
  const dm = sit("dm", { t: "host", name: "Dana" });
  code = dm.last("welcome").code;
  const join = (name) => { const c = sit(name, { t: "join", code, name }); c.id = ids[name]; dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
  const act = (action) => { const n = dm.got.length; dm.say({ t: "act", action }); assert.equal(dm.got.slice(n).find((m) => m.t === "error"), undefined, action.type); };
  // The players' streams with this world's own random strings told alike.
  const told = () => Object.fromEntries(Object.entries(streams).map(([who, list]) => [who, list.map((m) => ({ ...m, text: normalise(m.text, [[code, "<code>", true], ...Object.entries(ids).map(([n, id]) => [id, `<${n}>`]), ...tokens.map((x) => [x, "<token>"])]) }))]));
  return { dm, join, act, told, get t() { return tables.get(code); }, wait: () => { time += 11_000; } };
}
const until = async (ok) => { for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail("it never happened"); };
const sheet = { ...structuredClone(pregens[0].sheet), name: "Kerrin" };
const offerOf = (w) => w.dm.last("lobby")?.offers?.[0];
const named = (f) => entryHash(JSON.parse(JSON.stringify(f)));
// A character that sat at a table of `home` and was levelled `levels` times: its files after each block.
function travelled(home, levels = 1) {
  const w = world(home.records);
  w.act({ type: "setSheet", sheet });
  const e = Object.values(w.t.state.entities).find((x) => x.name === "Kerrin"), files = [];
  for (let level = 2; level < 2 + levels; level++) {
    const up = { ...structuredClone(w.t.state.entities[e.id].sheet), level };
    if (level === 3) up.subclass = "champion";
    w.act({ type: "levelUp", actor: e.id, sheet: up });
    const r = characterFile({ ...home.records.fileFields(w.t, e.id), sheet: structuredClone(w.t.state.entities[e.id].sheet), born: { level: 1, how: "built", by: "self" } });
    files.push(r.file ?? assert.fail(r.problems.join(" ")));
  }
  return files;
}
async function offered(records, file) {
  const w = world(records), pat = w.join("Pat"), sam = w.join("Sam");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  pat.say({ t: "offer", character: file });
  await until(() => pat.last("offerResult"));
  return { ...w, pat, sam };
}
const tick = (w, file, key, on, by = w.dm) => by.say({ t: "offerResult", userId: w.pat.id, file: named(file), trust: { key, on } });

test("a file with a block removed, back at its sealing server, is told to the DM alone as continued elsewhere", async () => {
  const home = server(), [older, newer] = travelled(home, 2);
  const w = await offered(home.records, older);
  assert.equal(offerOf(w).continued, true);
  assert.equal(offerOf(w).signers, undefined, "this server's own blocks are not a matter of trust");
  assert.doesNotMatch(JSON.stringify([w.pat.got, w.sam.got]), /continued|another copy/i);
  assert.equal((await offered(home.records, newer)).dm.last("lobby").offers[0].continued, undefined);
});

test("the DM's tick changes the next verdict and can be taken back; only the DM can set it", async () => {
  const away = server(), [file] = travelled(away), here = server(), key = away.identity.keyId;
  const w = await offered(here.records, file);
  assert.deepEqual([offerOf(w).verdict, offerOf(w).signers], ["signed-unknown", [{ key, table: false }]]);
  tick(w, file, key, true, w.pat);
  assert.match(w.pat.last("error").error, /Only the DM/);
  assert.equal(w.t.trusted, undefined);
  tick(w, file, "0".repeat(16), true);
  assert.match(w.dm.last("error").error, /signed this character/);
  const before = [w.pat.got.length, w.sam.got.length];
  tick(w, file, key, true);
  await until(() => offerOf(w).verdict === "signed-trusted");
  assert.deepEqual([w.t.trusted, offerOf(w).signers], [[key], [{ key, table: true }]]);
  assert.deepEqual([w.pat.got.length, w.sam.got.length], before, "no player is sent anything of it");
  assert.ok(!JSON.stringify(w.t.state).includes(key), "it is not in the game");
  // The next file that server signed reads so from the start.
  w.wait();
  let had = w.pat.got.filter((m) => m.t === "offerResult").length;
  w.pat.say({ t: "offer", character: file });
  await until(() => w.pat.got.filter((m) => m.t === "offerResult").length > had);
  assert.equal(offerOf(w).verdict, "signed-trusted");
  // Unticked while an offer is still being verified: it is judged again with the list as it now is.
  w.wait();
  had = w.pat.got.filter((m) => m.t === "offerResult").length;
  w.pat.say({ t: "offer", character: file });
  tick(w, file, key, false);
  await until(() => w.pat.got.filter((m) => m.t === "offerResult").length > had && offerOf(w).verdict === "signed-unknown");
  assert.deepEqual(w.t.trusted, []);
});

test("the operator's list is trusted at every table and said to be the operator's", async () => {
  const away = server(), [file] = travelled(away), key = away.identity.keyId, dir = folder();
  writeFileSync(join(dir, TRUSTED_FILE), `# friends\n\n${key} The Friday server ${"x".repeat(80)}\n`);
  const operator = readTrusted({ dir });
  const w = await offered(server({ operator }).records, file);
  assert.equal(offerOf(w).verdict, "signed-trusted");
  assert.deepEqual(offerOf(w).signers, [{ key, table: false, operator: true, name: operator.get(key) }]);
  assert.equal(operator.get(key).length, 40);
  assert.equal(w.t.trusted, undefined);
});

test("a damaged operator file is ignored whole, with one log line; none at all says nothing", () => {
  const dir = folder(), said = [], read = () => readTrusted({ dir, log: (l) => said.push(l) });
  assert.equal(read().size, 0);
  assert.equal(said.length, 0);
  for (const bad of [`${"a".repeat(16)} fine\nnot a key\nnor this`, `${"a".repeat(16)} a\u0007bell`, "x".repeat(70_000)]) {
    writeFileSync(join(dir, TRUSTED_FILE), bad);
    said.length = 0;
    assert.equal(read().size, 0);
    assert.equal(said.length, 1);
    assert.match(said[0], /TRUSTED_KEYS is ignored/);
  }
});

// twin() (twin.js) cannot wait for a signature to be verified, so this runs its two worlds itself and compares them with its own diff: the players
// are sent the same bytes whether the table's list, or the operator's, holds the server that signed the offered file or not.
test("twin: players are sent the same whether the server is trusted or not", async () => {
  const away = server(), [file] = travelled(away), key = away.identity.keyId;
  const run = async (how) => {
    const w = await offered(server(how === "operator" ? { operator: new Map([[key, "Secret friends"]]) } : {}).records, file);
    if (how === "table") { tick(w, file, key, true); await until(() => offerOf(w).verdict === "signed-trusted"); }
    w.dm.say({ t: "offerResult", userId: w.pat.id, file: named(file), ok: true, ack: true });
    const hero = Object.values(w.t.state.entities).find((e) => e.name === "Kerrin");
    assert.ok(hero?.owner, w.dm.last("error")?.error);
    for (const c of [w.pat, w.sam]) { c.say({ t: "sync" }); c.say({ t: "history" }); }
    assert.equal(offerOf(w), undefined);
    // What goes home with the player: the history's own word of how the character arrived.
    return { streams: w.told(), joined: w.t.chars[hero.id].blocks.at(-1).entries.find((e) => e.kind === "joined") };
  };
  const plain = await run("none");
  for (const how of ["table", "operator"]) {
    const hidden = await run(how);
    assert.deepEqual(diffStreams({ streams: plain.streams }, { streams: hidden.streams }, ["Pat", "Sam"]), [], how);
    assert.deepEqual(hidden.joined, plain.joined, how);
  }
  assert.equal(plain.joined.from, "signed-unknown");
});
