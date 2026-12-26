// The DM's and the operator's controls over a table's homebrew (docs/specs/homebrew.md, Decision 3 "Operator controls", Decision 5, H9 and
// B15, issue #2206): a pack switched off and the table's Homebrew setting are absent to the engine and kept; only the DM switches them; a
// refusal changes nothing; a person waiting is told the count of packs and nothing more; the operator deletes packs with a script on the
// server's own disk. The homebrew here is invented for these tests.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CONTENT } from "../../rules/src/content/index.js";
import { assetRefs } from "../../rules/src/handouts.js";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { main as ops } from "../../../scripts/ops.mjs";
import { readSaved } from "../src/table-import.js";
import { createAssets } from "../src/assets.js";
import { DEFAULT_LIMITS } from "../src/limits.js";
import { createStore } from "../src/store.js";
import { createTables, worldAssets } from "../src/tables.js";
import { startServer, stopAll, within } from "./helpers.js";

after(stopAll);

// ---------- packs made for the tests ----------
const spell = (pack, name) => ({
  id: `hb-${pack}-${name}`, name: `The ${name}`, source: `homebrew:${pack}`, level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60,
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers.",
});
const NAME = "Zorblax Quillwraith";
const monster = (pack, name) => ({ ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: `hb-${pack}-${name}`, name: NAME, source: `homebrew:${pack}`, checked: false, text: "A thing of quills." });
const doc = (id, lists = {}, version = 1) => ({ format: "hextable-pack", v: 1, pack: { id, name: `The ${id} pack`, version, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
const EMBER = (version = 1) => doc("ember-folk", { spells: [spell("ember-folk", "cinder-lash")], monsters: [monster("ember-folk", "quillwraith")] }, version);
const FROST = () => doc("frost-kin", { spells: [spell("frost-kin", "rime-bolt")] });
const WRAITH = "hb-ember-folk-quillwraith", LASH = "hb-ember-folk-cinder-lash";

// ---------- tables and connections ----------
function client(tables) {
  const got = [], raw = [];
  const c = { got, raw };
  c.session = tables.connect({ send(m) { raw.push(JSON.stringify(m)); got.push(structuredClone(m)); } });
  return Object.assign(c, {
    say: (m) => c.session.receive(m),
    last: (t) => got.findLast((m) => m.t === t),
    count: (t) => got.filter((m) => m.t === t).length,
    since: (n) => got.slice(n),
  });
}
function seated(options = {}) {
  const tables = createTables({ seed: () => 5, ...options });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const player = client(tables);
  player.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: player.last("welcome").userId, ok: true });
  return { tables, dm, player, code };
}
const add = (dm, pack, op = "add") => dm.say({ t: "pack", op, pack });
const swtch = (dm, id, on) => dm.say({ t: "pack", op: "switch", id, on });
const homebrew = (dm, on) => dm.say({ t: "pack", op: "homebrew", on });
const snapshot = (tables, code) => { const t = tables.get(code); return JSON.stringify({ state: t.state, packs: t.packs, homebrew: t.homebrew, seq: t.seq }); };
const listed = (c) => (c.last("packs")?.packs ?? []).map((p) => `${p.id}${p.enabled === false ? " (off)" : ""}`);
const inState = (tables, code) => (tables.get(code).state.packs ?? []).map((p) => p.id);
const spawn = (dm, monsterId, at = { q: 0, r: 0 }) => {
  const n = dm.got.length;
  for (let q = -6; q <= 6; q++) for (let r = -6; r <= 6; r++) {
    dm.say({ t: "act", action: { type: "spawn", monster: monsterId, at: { q: at.q + q, r: at.r + r } } });
    const err = dm.since(n).findLast((m) => m.t === "error");
    if (!err) return true;
    if (/No such|Unknown|no monster/i.test(err.error)) return err.error;
    dm.got.length = n;
  }
  return "nowhere to stand";
};

// ---------- switching a pack off ----------
test("a pack switched off is absent to the engine and kept; switched on, it plays again; the player is told only of packs in use", () => {
  const { tables, dm, player, code } = seated();
  add(dm, EMBER()); add(dm, FROST());
  swtch(dm, "ember-folk", false);
  assert.equal(dm.last("error"), undefined);
  assert.deepEqual(listed(dm), ["ember-folk (off)", "frost-kin"]);
  assert.deepEqual(listed(player), ["frost-kin"]);
  assert.deepEqual(inState(tables, code), ["frost-kin"]);
  assert.equal(tables.get(code).packs[0].enabled, false, "the record keeps it, marked");
  assert.match(String(spawn(dm, WRAITH)), /./);
  assert.notEqual(spawn(dm, WRAITH), true, "a monster of a switched-off pack cannot be spawned");
  const n = player.got.length;
  player.say({ t: "packData", id: "ember-folk" });
  assert.equal(player.since(n)[0].error, "That pack is not on this table.", "a player is not sent a pack that is off");
  dm.say({ t: "packData", id: "ember-folk" });
  assert.equal(dm.last("packData").id, "ember-folk", "the DM still reads it");
  swtch(dm, "ember-folk", true);
  assert.deepEqual(listed(player), ["ember-folk", "frost-kin"]);
  assert.deepEqual(inState(tables, code), ["ember-folk", "frost-kin"]);
  assert.equal("enabled" in tables.get(code).packs[0], false);
  assert.equal(spawn(dm, WRAITH), true);
});

test("switching off is refused while the game uses the pack, with what uses it, and changes nothing; so is the table's Homebrew setting", () => {
  const { tables, dm, player, code } = seated();
  add(dm, EMBER()); add(dm, FROST());
  assert.equal(spawn(dm, WRAITH), true);
  const before = snapshot(tables, code), seen = player.got.length;
  swtch(dm, "ember-folk", false);
  assert.match(dm.last("error").error, /in use and cannot be switched off yet: entities\./);
  assert.ok(dm.last("error").blockers.some((b) => b.includes(WRAITH)));
  homebrew(dm, false);
  assert.match(dm.last("error").error, /Homebrew is in use and cannot be switched off yet/);
  assert.equal(snapshot(tables, code), before);
  assert.equal(player.got.length, seen, "a refusal tells the players nothing");
  swtch(dm, "frost-kin", false);       // the pack that is not used goes
  assert.deepEqual(inState(tables, code), ["ember-folk"]);
});

test("only the DM switches packs or the setting; a bad message changes nothing", () => {
  const { tables, dm, player, code } = seated();
  add(dm, EMBER());
  const waiting = client(tables);
  waiting.say({ t: "join", code, name: "Eve" });
  const before = snapshot(tables, code);
  for (const who of [player, waiting]) {
    for (const msg of [{ t: "pack", op: "switch", id: "ember-folk", on: false }, { t: "pack", op: "homebrew", on: false }]) {
      who.say(msg);
      assert.equal(who.last("error").error, "Only the DM can change the table's packs.");
    }
    who.say({ t: "act", action: { type: "setPacks", packs: [] } });
  }
  for (const msg of [{ op: "switch", id: "ember-folk" }, { op: "switch", id: "ember-folk", on: "false" }, { op: "switch", id: "nope", on: false }, { op: "switch", id: null, on: false }, { op: "homebrew", on: 0 }]) {
    const n = dm.got.length;
    dm.say({ t: "pack", ...msg });
    assert.equal(dm.since(n)[0]?.t, "error", JSON.stringify(msg));
  }
  assert.equal(snapshot(tables, code), before);
  const bare = seated();
  homebrew(bare.dm, true);
  assert.equal(bare.dm.last("error").error, "This table has no homebrew packs to switch.");
});

test("the table's setting is on when the first pack is added, is over all packs, and a pack added while it is off is not in play", () => {
  const { tables, dm, player, code } = seated();
  add(dm, EMBER());
  assert.equal("homebrew" in tables.get(code), false);
  swtch(dm, "ember-folk", false);
  swtch(dm, "ember-folk", true);
  homebrew(dm, false);
  assert.equal(dm.last("packs").homebrew, false);
  assert.deepEqual(listed(player), []);
  assert.deepEqual(inState(tables, code), []);
  const n = player.got.length;
  add(dm, FROST());
  add(dm, doc("frost-kin", { spells: [spell("frost-kin", "rime-bolt")] }, 2), "update");
  assert.deepEqual(listed(dm), ["ember-folk", "frost-kin"]);
  assert.deepEqual(player.since(n), [], "a player is sent nothing of what is not in play");
  assert.deepEqual(inState(tables, code), []);
  homebrew(dm, true);
  assert.deepEqual(inState(tables, code), ["ember-folk", "frost-kin"]);
  homebrew(dm, false);
  dm.say({ t: "pack", op: "remove", id: "ember-folk" });
  dm.say({ t: "pack", op: "remove", id: "frost-kin" });
  assert.equal("homebrew" in tables.get(code), false, "off with none: the next first pack turns it on");
  add(dm, FROST());
  assert.deepEqual(inState(tables, code), ["frost-kin"]);
});

test("an update of a switched-off pack leaves it off, and the four-pack and cross-pack checks count it", () => {
  const { dm, tables, code } = seated();
  add(dm, EMBER()); swtch(dm, "ember-folk", false);
  add(dm, EMBER(2), "update");
  assert.equal(tables.get(code).packs[0].enabled, false);
  assert.equal(tables.get(code).packs[0].version, 2);
  for (const id of ["a", "b", "c"]) add(dm, doc(id, { spells: [spell(id, "one")] }));
  assert.equal(dm.last("error"), undefined);
  add(dm, doc("d", { spells: [spell("d", "one")] }));
  assert.match(dm.last("error").error, /at most 4|4 homebrew packs/);
});

test("undo cannot bring back a creature of a pack switched off", () => {
  const { dm, tables, code } = seated();
  add(dm, EMBER());
  assert.equal(spawn(dm, WRAITH), true);
  const id = Object.values(tables.get(code).state.entities).find((e) => e.tpl === WRAITH).id;
  dm.say({ t: "act", action: { type: "remove", actor: id } });
  assert.equal(dm.last("error"), undefined);
  swtch(dm, "ember-folk", false);
  assert.deepEqual(inState(tables, code), []);
  dm.say({ t: "undo" });
  assert.equal(Object.values(tables.get(code).state.entities).some((e) => e.tpl === WRAITH), false);
});

// ---------- who waits ----------
test("a person waiting to be let in is told how many packs are in use and nothing else of them", () => {
  const { tables, dm, code } = seated();
  const plain = client(tables);
  plain.say({ t: "join", code, name: "Ned" });
  assert.equal("packCount" in plain.last("welcome"), false, "a plain table says nothing");
  add(dm, EMBER());
  assert.deepEqual(plain.last("packCount"), { t: "packCount", packs: 1 });
  add(dm, FROST());
  assert.equal(plain.last("packCount").packs, 2);
  swtch(dm, "ember-folk", false);
  assert.equal(plain.last("packCount").packs, 1);
  const eve = client(tables);
  eve.say({ t: "join", code, name: "Eve" });
  assert.equal(eve.last("welcome").packCount, 1);
  homebrew(dm, false);
  assert.equal(eve.last("packCount").packs, 0);
  homebrew(dm, true);
  for (const msg of [{ t: "sync" }, { t: "packData", id: "frost-kin" }, { t: "packData", id: "ember-folk" }, { t: "history" }]) eve.say(msg);
  for (const who of [plain, eve]) {
    const wire = who.raw.join("\n");
    for (const secret of ["ember-folk", "frost-kin", "rime", "cinder", NAME, "CC0", '"packs":[']) assert.equal(wire.toLowerCase().includes(secret.toLowerCase()), false, secret);
    for (const m of who.got) assert.ok(["welcome", "packCount", "error"].includes(m.t), m.t);
  }
});

// ---------- kept over a restart, a backup and an export ----------
const kept = () => { const saved = new Map(); return { saved, save: (t) => saved.set(t.code, JSON.stringify(t)) }; };

test("the switches are kept in the save, over a restart; a save without the flags reads as on", () => {
  const { saved, save } = kept();
  const { dm, code } = seated({ save });
  add(dm, EMBER()); add(dm, FROST()); swtch(dm, "ember-folk", false);
  const again = createTables({ seed: () => 5, load: () => [JSON.parse(saved.get(code))] });
  assert.equal(again.get(code).packs[0].enabled, false);
  assert.deepEqual(inState(again, code), ["frost-kin"]);
  homebrew(dm, false);
  const third = createTables({ seed: () => 5, load: () => [JSON.parse(saved.get(code))] });
  assert.equal(third.get(code).homebrew, false);
  assert.deepEqual(inState(third, code), []);
  const old = JSON.parse(saved.get(code));
  delete old.homebrew; for (const p of old.packs) delete p.enabled;
  const fourth = createTables({ seed: () => 5, load: () => [old] });
  assert.deepEqual(inState(fourth, code), ["ember-folk", "frost-kin"]);
});

test("an export with a pack switched off, or Homebrew off, opens as a table with the same switches", () => {
  const { tables, dm } = seated();
  add(dm, EMBER()); add(dm, FROST()); swtch(dm, "ember-folk", false);
  const openIt = () => {
    dm.say({ t: "export" });
    const read = readSaved(Buffer.from(JSON.stringify(dm.last("export").table)));
    assert.equal(read.ok, true, read.error);
    const r = tables.openSaved(read.file, { name: "Dana" });
    assert.equal(r.status, 201, r.body.error);
    return tables.get(r.body.code);
  };
  let copy = openIt();
  assert.deepEqual(copy.packs.map((p) => [p.id, p.enabled !== false]), [["ember-folk", false], ["frost-kin", true]]);
  assert.deepEqual(copy.state.packs.map((p) => p.id), ["frost-kin"]);
  homebrew(dm, false);
  assert.equal(dm.last("export"), dm.got.findLast((m) => m.t === "export"));
  copy = openIt();
  assert.equal(copy.homebrew, false);
  assert.deepEqual(copy.state.packs, []);
});

// ---------- the operator's delete ----------
const run = (argv) => { const out = [], err = []; const status = ops(argv, {}, (l) => out.push(l), (l) => err.push(l)); return { status, out: out.join("\n"), err: err.join("\n") }; };

test("the operator's script reports what a table holds and asks; bad use writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-ops-"));
  try {
    const store = createStore({ dir });
    const { save, saved } = kept();
    const { dm, code } = seated({ save });
    add(dm, EMBER()); add(dm, FROST()); swtch(dm, "frost-kin", false);
    assert.equal(run(["packs", "delete", code, "--data", dir]).status, 1, "no such table yet");
    writeFileSync(join(dir, `${code}.json`), saved.get(code));
    for (const bad of [[], ["packs"], ["packs", "drop", code], ["packs", "delete", "../../etc"], ["packs", "delete", code, "a", "b"]]) assert.equal(run([...bad, "--data", dir]).status, 2, bad.join(" "));
    assert.equal(run(["packs", "delete", code, "nope", "--data", dir]).status, 1);
    assert.deepEqual(store.takedowns(), []);
    const list = run(["packs", "list", code, "--data", dir]);
    assert.match(list.out, /ember-folk {2}version 1 {2}"The ember-folk pack": spells 1, monsters 1/);
    assert.match(list.out, /frost-kin .* \(switched off\): spells 1/);
    assert.equal(run(["packs", "delete", code.toLowerCase(), "frost-kin", "--data", dir]).status, 0);
    assert.deepEqual(store.takedown(code), ["frost-kin"]);
    run(["packs", "delete", code, "ember-folk", "--data", dir]);
    assert.deepEqual(store.takedown(code), ["frost-kin", "ember-folk"]);
    run(["packs", "delete", code, "--data", dir]);
    assert.equal(store.takedown(code), "all");
    store.takedownDone(code, ["frost-kin"]);
    assert.equal(store.takedown(code), "all", "a request that changed since it was read is not let go");
    store.takedownDone(code, "all");
    assert.deepEqual(store.takedowns(), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the operator's delete takes packs that are in use, tells the table, and leaves a game that goes on", () => {
  const { saved, save } = kept();
  let asked = null;
  const done = [];
  const takedowns = { list: () => (asked ? [codeOf] : []), read: () => asked, done: (c, a) => { done.push([c, a]); asked = null; } };
  const { tables, dm, player, code } = seated({ save, takedowns });
  const codeOf = code;
  add(dm, EMBER()); add(dm, FROST());
  assert.equal(spawn(dm, WRAITH), true);
  const waiting = client(tables);
  waiting.say({ t: "join", code, name: "Eve" });
  asked = ["ember-folk"];
  assert.deepEqual(tables.applyTakedowns(), [code]);
  assert.deepEqual(done, [[code, ["ember-folk"]]]);
  assert.deepEqual(listed(dm), ["frost-kin"]);
  assert.deepEqual(inState(tables, code), ["frost-kin"]);
  assert.equal(dm.last("packs").notice, "The host removed a homebrew pack (1 spell and 1 monster). Creatures made from it keep their own copies.");
  assert.equal(player.last("packs").notice, "The host removed a homebrew pack (1 spell). Creatures made from it keep their own copies.", "a player is not told of monsters");
  assert.equal(waiting.last("packCount").packs, 1);
  assert.equal(waiting.raw.join("").includes("removed"), false);
  assert.equal(saved.get(code).includes(NAME) && saved.get(code).includes("A thing of quills."), false, "the pack's own text is gone from the save");
  assert.ok(Object.values(tables.get(code).state.entities).some((e) => e.tpl === WRAITH), "the creature keeps its own copy");
  // the game goes on with a creature whose pack is gone
  dm.say({ t: "sync" }); player.say({ t: "sync" });
  dm.say({ t: "act", action: { type: "advanceTime", minutes: 1 } });
  const c = Object.values(tables.get(code).state.entities).find((e) => e.tpl === WRAITH);
  const hero = Object.values(tables.get(code).state.entities).find((e) => e.side === "party" && e.pos);
  dm.say({ t: "act", action: { type: "spawn", monster: "goblin-warrior", at: { q: hero.pos.q + 2, r: hero.pos.r } } });
  dm.got.length = 0;
  dm.say({ t: "act", action: { type: "startEncounter", center: { q: c.pos.q, r: c.pos.r }, radius: 12 } });
  if (!tables.get(code).state.encounter) dm.say({ t: "act", action: { type: "startEncounter", center: { q: hero.pos.q, r: hero.pos.r } } });
  dm.got.length = 0;
  for (let i = 0; i < 6; i++) { const e = tables.get(code).state.encounter; if (e) dm.say({ t: "act", action: { type: "endTurn", actor: e.order[e.turn].id } }); }
  assert.equal(dm.count("error"), 0, dm.last("error")?.error);
  // and it is said again to the DM who sits down, until the DM next changes a pack
  assert.match(createTables({ seed: () => 5, load: () => [JSON.parse(saved.get(code))] }).get(code).takenDown.dm, /The host removed/);
  add(dm, EMBER());
  assert.equal("notice" in dm.last("packs"), false);
});

test("a player is told nothing of the delete of a pack that was switched off", () => {
  let asked = null;
  const takedowns = { list: () => [], read: () => asked, done: () => { asked = null; } };
  const { tables, dm, player, code } = seated({ takedowns });
  add(dm, FROST()); add(dm, EMBER()); swtch(dm, "ember-folk", false);
  const n = player.got.length;
  asked = "all";
  // the delete takes the pack in use and the one that is off
  takedowns.list = () => [code];
  tables.applyTakedowns();
  assert.deepEqual(tables.get(code).packs, []);
  assert.match(dm.last("packs").notice, /2 homebrew packs \(2 spells and 1 monster\)/);
  assert.match(player.last("packs").notice, /a homebrew pack \(1 spell\)/);
  add(dm, EMBER()); swtch(dm, "ember-folk", false);
  const m = player.got.length;
  asked = "all";
  tables.applyTakedowns();
  assert.deepEqual(player.since(m), []);
  assert.ok(player.got.length >= n);
});

test("the running server does the delete, at start and while it runs, with no route for it; About is given the contact address", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-takedown-"));
  const open = async (port) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), got = [], waits = [];
    ws.onmessage = (e) => { got.push(JSON.parse(e.data)); for (const w of [...waits]) w(); };
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    const until = (pred) => within(new Promise((r) => { const see = () => { const m = got.find(pred); if (m) r(m); }; waits.push(see); see(); }), 15_000, "a message");
    return { ws, got, until, say: (m) => ws.send(JSON.stringify(m)) };
  };
  const env = { OPS_CHECK_MS: "100", HEXTABLE_CONTACT: "takedown@example.org <b>now</b>" };
  try {
    let s = await startServer({ data: dir, env });
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${s.port}/api/about`)).json(), { contact: "takedown@example.org <b>now</b>" });
    let dm = await open(s.port);
    dm.say({ t: "host", name: "Dana" });
    const hello = await dm.until((m) => m.t === "welcome");
    dm.say({ t: "pack", op: "add", pack: EMBER() });
    dm.say({ t: "pack", op: "add", pack: FROST() });
    await dm.until((m) => m.t === "packs" && m.packs.length === 2);
    await s.stop();                                      // saves what waits
    s = await startServer({ data: dir, env });
    dm = await open(s.port);
    dm.say({ t: "resume", code: hello.code, token: hello.token });
    await dm.until((m) => m.t === "packs" && m.packs.length === 2);
    assert.equal(run(["packs", "delete", hello.code, "frost-kin", "--data", dir]).status, 0);
    const told = await dm.until((m) => m.t === "packs" && m.notice);
    assert.deepEqual(told.packs.map((p) => p.id), ["ember-folk"]);
    await s.stop();
    assert.equal(existsSync(join(dir, `${hello.code}.takedown.json`)), false);
    assert.equal(readFileSync(join(dir, `${hello.code}.json`), "utf8").includes("rime-bolt"), false);
    for (const f of readdirSync(dir)) if (f.includes(".journal.") && f.endsWith(".snapshot.json")) assert.equal(readFileSync(join(dir, f), "utf8").includes("rime-bolt"), false, f);
    // asked while the server is stopped: done at start, before anyone sits down
    assert.equal(run(["packs", "delete", hello.code, "--data", dir]).status, 0);
    s = await startServer({ data: dir, env: { OPS_CHECK_MS: "100" } });
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${s.port}/api/about`)).json(), { contact: "" });
    dm = await open(s.port);
    dm.say({ t: "resume", code: hello.code, token: hello.token });
    const after_ = await dm.until((m) => m.t === "packs");
    assert.deepEqual(after_.packs, []);
    assert.match(after_.notice, /The host removed/);
    await s.stop();
    assert.equal(readFileSync(join(dir, `${hello.code}.json`), "utf8").includes(NAME), false);
  } finally { await stopAll(); rmSync(dir, { recursive: true, force: true }); }
});

test("the operator's delete also clears a pack the table had dropped at load from the saved file", () => {
  const { saved, save } = kept();
  const { dm, code } = seated({ save });
  add(dm, EMBER());
  const bad = JSON.parse(saved.get(code));
  bad.packs[0].hash = "0".repeat(64);                    // the record fails its check: not used, but still in the file
  saved.set(code, JSON.stringify(bad));
  let asked = "all";
  const again = createTables({ seed: () => 5, save, load: () => [JSON.parse(saved.get(code))], takedowns: { list: () => [], read: () => asked, done: () => { asked = null; } } });
  assert.equal(asked, null);
  assert.deepEqual(again.get(code).packs, []);
  assert.equal(saved.get(code).includes(NAME) && saved.get(code).includes("A thing of quills."), false);
});

test("a waiting delete stays where the server looks when a table is archived", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-arch-"));
  try {
    const store = createStore({ dir });
    writeFileSync(join(dir, "ABC123.json"), "{}");
    writeFileSync(join(dir, "ABC123.takedown.json"), JSON.stringify({ packs: "all" }));
    assert.equal(store.archive("ABC123"), true);
    assert.deepEqual(store.takedowns(), ["ABC123"]);
    assert.equal(store.takedown("ABC123"), "all");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- after the review ----------
test("a request that cannot be done is set aside with one log line, and brings no table out of the archive", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-bad-"));
  try {
    const lines = [], restored = [];
    const store = createStore({ dir, log: (l) => lines.push(JSON.parse(l)) });
    const takedowns = { list: () => store.takedowns(), read: (c) => store.takedown(c), done: (c, a) => store.takedownDone(c, a), refuse: (c, why) => store.takedownRefuse(c, why) };
    const tables = createTables({ seed: () => 5, takedowns, index: () => [], loadOne: () => null, archived: () => ["ABC123"], restore: (c) => { restored.push(c); return false; } });
    writeFileSync(join(dir, "ABC123.takedown.json"), "{ not a request");
    writeFileSync(join(dir, "ZZZ999.takedown.json"), JSON.stringify({ packs: "all" }));
    for (let i = 0; i < 3; i++) tables.applyTakedowns();
    assert.deepEqual(restored, []);
    assert.deepEqual(store.takedowns(), []);
    assert.deepEqual(lines.map((l) => [l.event, l.table]).sort(), [["takedown-refused", "ABC123"], ["takedown-refused", "ZZZ999"]]);
    assert.equal(existsSync(join(dir, "ABC123.takedown.bad.json")), true);
    writeFileSync(join(dir, "ABC123.takedown.json"), JSON.stringify({ packs: "all" }));
    tables.applyTakedowns();
    assert.deepEqual(restored, ["ABC123"], "a good request does bring the table back");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a delete waiting for a table given at start is done as it is read in", () => {
  const { saved, save } = kept();
  const { dm, code } = seated({ save });
  add(dm, EMBER());
  let asked = "all";
  const errors = [], was = console.error;
  console.error = (l) => errors.push(l);
  let again;
  try { again = createTables({ seed: () => 5, save, load: () => [JSON.parse(saved.get(code))], takedowns: { list: () => [], read: () => asked, done: () => { asked = null; } } }); }
  finally { console.error = was; }
  assert.deepEqual(errors, []);
  assert.equal(asked, null);
  assert.deepEqual(again.get(code).packs, []);
});

test("the delete's notice is for those who sat at the table when it happened, not one who joins later", () => {
  let asked = null;
  const takedowns = { list: () => [], read: () => asked, done: () => { asked = null; } };
  const { tables, dm, player, code } = seated({ takedowns });
  add(dm, FROST());
  asked = "all"; takedowns.list = () => [code];
  tables.applyTakedowns();
  assert.match(player.last("packs").notice, /The host removed/);
  const late = client(tables);
  late.say({ t: "join", code, name: "Lee" });
  dm.say({ t: "approve", userId: late.last("welcome").userId, ok: true });
  late.say({ t: "sync" });
  assert.equal(late.raw.join("").includes("removed"), false);
  const n = player.got.length;
  player.say({ t: "sync" });
  assert.ok(player.since(n).some((m) => m.t === "packs" && /The host removed/.test(m.notice)), "the one who was there is still told");
});

test("after a delete, a table whose world and maps name what is gone still saves to a file that opens, and says what is missing", () => {
  const object = { id: "hb-ember-folk-quill-post", name: "Quill post", kind: "thing", source: "homebrew:ember-folk", tier: "auto", checked: false, states: { standing: { name: "standing", blocks: [] } }, initial: "standing", use: [], text: "A post stuck with quills." };
  let asked = null;
  const takedowns = { list: () => [], read: () => asked, done: () => { asked = null; } };
  const dir = mkdtempSync(join(tmpdir(), "hextable-gone-")), assets = createAssets({ dir });
  after(() => rmSync(dir, { recursive: true, force: true }));
  const { tables, dm, code } = seated({ takedowns, ...worldAssets(() => assets), exportAssets: (c, state, first) => assets.pack(c, { first: first ?? assetRefs(state) }) });
  add(dm, { ...EMBER(), objects: [object] });
  assert.equal(dm.last("error"), undefined);
  const world = riverPack(), row = world.tables[0].rows.find((r) => r.foes);
  row.foes = [{ monster: WRAITH, count: 1 }];
  const map = Object.values(world.maps)[0], at = map.starts[0];
  map.objects.push({ id: "post", def: object.id, level: at.level ?? map.levels[0].id, at: { q: at.q, r: at.r }, state: "standing" });
  dm.say({ t: "world", pack: world });
  assert.equal(dm.last("error"), undefined, dm.last("error")?.error);
  const live = tables.get(code).state.map;
  live.objects.push({ id: "post2", def: object.id, level: live.levels[0].id, at: { q: 0, r: 0 }, state: "standing" });
  asked = "all"; takedowns.list = () => [code];
  tables.applyTakedowns();
  dm.say({ t: "export" });
  const read = readSaved(Buffer.from(JSON.stringify(dm.last("export").table)));
  assert.equal(read.ok, true, read.error);
  const r = tables.openSaved(read.file, { name: "Dana", limits: DEFAULT_LIMITS });
  assert.equal(r.status, 201, r.body.error);
  const words = JSON.stringify(r.body);
  assert.match(words, /1 homebrew monster this file holds no pack for \(hb-ember-folk-quillwraith\)/);
  assert.match(words, /hb-ember-folk-quill-post\) was left off the maps/);
  const copy = tables.get(r.body.code);
  assert.deepEqual(copy.state.map.objects.filter((o) => o.def === object.id), []);
  assert.ok(Object.values(copy.world.data.maps).every((m) => (m.objects ?? []).every((o) => o.def !== object.id)));
  assert.ok(copy.state.world.tables[0].rows.some((x) => x.foes?.some((f) => f.monster === WRAITH)), "the row keeps its name, for when the pack is added again");
});
