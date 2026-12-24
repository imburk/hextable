// #1844 (model packs, M3b, commit 1; docs/specs/model-packs.md, Decision 4): the `{ t: "models", models, rigs, by, objects }` frame. Each member is sent the sheet
// of their own view (never the manifest, a name, a size or a creature they were not sent), after an update, only when it differs from the last they were sent,
// outside the numbering of updates; also when the DM puts, replaces or removes the pack (the route of modelpack-http.js tells the table), and on sitting down. A table
// with no pack sends none at all. The scripts are the twin harness's: the same table in two worlds that differ only in a creature the DM hid (alive, dead, or
// nobody), through the real table server; every player must be sent the same frames in both worlds, and the test must fail without the per-view filter.
//   own     the hidden creature's model is its own (a goblin's); nobody else the party can see uses it.
//   shared  it shares a model with a creature the party sees (a wolf).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { createLimits } from "../src/limits.js";
import { createModelFiles, savedRecord } from "../src/modelfiles.js";
import { handleModelpack, modelHooks, modelpackRoute, sheetFor } from "../src/modelpack-http.js";
import { readSaved } from "../src/table-import.js";
import { ROGUE, KNIGHT, BARBARIAN, MAGE, makePack } from "./modelpack-fixtures.js";
import { twinRun } from "./twin.js";

const temp = [];
after(() => { for (const d of temp) rmSync(d, { recursive: true, force: true }); });
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };
const NEAR = { q: 5, r: 0 };         // beside Pat's wizard at 4,0

const PACK = makePack({
  models: { "wolf-m": { bytes: KNIGHT, ids: ["wolf"] }, "goblin-m": { bytes: BARBARIAN, ids: ["goblin-warrior"], rig: "r1" }, "undead-m": { bytes: MAGE } },
  rigs: { r1: ROGUE }, types: { undead: "undead-m" },
});
const GOBLIN = PACK.shaOf["goblin-m"], GOBLIN_RIG = PACK.shaOf["rig:r1"], WOLF = PACK.shaOf["wolf-m"], UNDEAD = PACK.shaOf["undead-m"];

const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: [{ q: 4, r: 0 }, { q: 4, r: 2 }, { q: 4, r: 4 }, { q: 3, r: 0 }][i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  w.must({ type: "spawn", monster: "wolf", at: { q: 6, r: 2 }, name: "Biter" });
  w.must({ type: "spawn", monster: "skeleton", at: { q: 6, r: 4 }, name: "Bones" });
};
const lurker = (who, monster) => (w) => {
  w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...NEAR, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (monster) => (w) => { w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

// The hooks index.js gives createTables: the sheet of a member from the stored list (here `pack.list`, a switch the test turns), and the record a saved table keeps.
// `filter: false` is the control: every member is read as the DM.
function rig({ list = PACK.manifest, filter = true } = {}) {
  const pack = { list }, byCode = new Map(), seen = { views: 0 };
  // The real hooks of index.js (modelpack-http.js `modelHooks`), over a list this test switches. `filter: false`: the per-view filter is out (the member's own state is not
  // given, and the table is asked as for the DM).
  const hooks = () => ({ modelHooks: { ...modelHooks(() => null, { manifest: () => pack.list }), saved: () => savedRecord(pack.list),
    sheet: (t, m, state) => { const tb = byCode.get(t.code); if (!tb) return null; return modelHooks(() => tb, { manifest: () => pack.list }).sheet(t, filter ? m : { ...m, role: "dm" }, filter ? state : undefined); } } });
  return { pack, hooks, seen, join: (w) => byCode.set(w.code, { ...w.tables, viewOf: (...a) => { seen.views++; return w.tables.viewOf(...a); } }) };
}
const frames = (w, who) => w.raw[who].filter((m) => m.t === "models");
const refs = (f) => f.models.map((m) => m.ref);

const SCRIPT = (r) => ({
  players: ["Pat", "Sam"],
  tables: r.hooks,
  setup(w) { r.join(w); field(w); w.putIn(); },
  steps: [
    { by: "Pat", send: { t: "sync" } },
    { by: "dm", act: { type: "check", actor: "cleric", skill: "athletics" }, allowError: true },
    { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } },
  ],
});

const WHO = ["alive", "dead", "nobody"];
for (const [kind, monster] of [["own", "goblin-warrior"], ["shared", "wolf"]]) {
  for (const who of WHO) {
    test(`a ${kind} model of a hidden creature (${who}): players are sent the same models frames in both worlds, and the reveal is told`, () => {
      const r = rig();
      const res = twinRun(SCRIPT(r), { hide: lurker(who, monster), plain: burn(monster) });
      assert.deepEqual(res.diffs, [], "no player was sent anything different over the socket, models frames included");
      for (const [name, run] of [["plain", res.plain], ["hidden", res.hidden]]) {
        const w = run.w;
        assert.equal(!!byName(w, "Lurker"), name === "hidden" && who !== "nobody", `${name}: the creature is in the state only in the hidden world, and not when nobody is there`);
        for (const p of ["Pat", "Sam"]) {
          const f = frames(w, p);
          assert.ok(f.length >= 1, `${name}: ${p} was sent a models frame`);
          const last = f.at(-1);
          assert.ok(refs(last).includes(WOLF) && refs(last).includes(UNDEAD), "the wolf and the skeleton they see have their models");
          assert.ok(!refs(last).includes(GOBLIN) && !last.rigs.includes(GOBLIN_RIG), "the goblin's model and its rig are not in it");
          assert.equal(Object.keys(last.by).length, 2, "two creatures in it: the ones they see");
          assert.deepEqual(Object.keys(last).sort(), ["by", "models", "objects", "rigs", "t"], "a sheet and nothing else (no name, no list, no count of the pack)");
          assert.ok(f.every((m) => !("seq" in m)), "outside the numbering of updates");
        }
        const ups = w.raw.Pat.filter((m) => m.t === "update");
        assert.deepEqual(ups.map((u) => u.seq), ups.map((_, i) => i + 1), "updates are numbered one after the other, with no gap a frame could have left");
      }
      // The reveal: in the hidden world only, then Pat is told of the goblin's model (a creature of their own view now).
      if (who === "nobody") return;
      const w = res.hidden.w, before = frames(w, "Pat").length, id = byName(w, "Lurker").id;
      w.must({ type: "reveal", actor: id, hidden: false });
      const f = frames(w, "Pat");
      assert.equal(f.length, before + 1, "one new frame for the reveal");
      assert.ok(id in f.at(-1).by, "the creature is in the sheet now");
      if (kind === "own") assert.ok(refs(f.at(-1)).includes(GOBLIN) && f.at(-1).rigs.includes(GOBLIN_RIG), "its own model and rig too");
      else assert.deepEqual(refs(f.at(-1)).sort(), refs(f.at(-2)).sort(), "the same models: it shares the wolf's");
      const n = frames(w, "Pat").length;
      w.must({ type: "check", actor: "cleric", skill: "athletics" });
      assert.equal(frames(w, "Pat").length, n, "an update that changes nothing of the sheet sends no frame");
    });
  }
}

// The control: with the per-view filter out (every member read as the DM) the hidden creature's model reaches the players, and the comparison fails.
test("control: with the per-view filter out, the worlds are told apart and the hidden model reaches a player", () => {
  const r = rig({ filter: false });
  const res = twinRun(SCRIPT(r), { hide: lurker("alive", "goblin-warrior"), plain: burn("goblin-warrior") });
  assert.ok(res.diffs.length > 0, "the players are sent different bytes in the two worlds");
  assert.ok(res.diffs.some((d) => /models|by|rigs/.test(d.path) || /"t":"models"/.test(d.plainMsg + d.hiddenMsg)), "the difference is in a models frame");
  assert.ok(refs(frames(res.hidden.w, "Pat").at(-1)).includes(GOBLIN), "the goblin's model was sent to Pat");
});

// ---- the table without a pack, the pack coming and going ----
function seat() {
  const r = rig({ list: null });
  const res = twinRun({ ...SCRIPT(r), steps: [] }, { hide: burn("wolf"), plain: burn("wolf") });
  return { r, w: res.plain.w, res };
}
const listen = (w, who) => { const got = []; const c = w.tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) }); c.receive({ t: "resume", code: w.code, token: w.last(who, "welcome").token }); return { got, c }; };

test("a table with no pack is sent no models frame, to anyone, at any time", () => {
  const { r, w } = seat();
  for (const who of ["dm", "Pat", "Sam"]) assert.equal(frames(w, who).length, 0, `${who}: none`);
  w.must({ type: "check", actor: "cleric", skill: "athletics" });
  w.tables.modelsChanged(w.code);
  const back = listen(w, "Pat");
  assert.ok(back.got.some((m) => m.t === "update"), "sitting down is answered");
  assert.equal(back.got.filter((m) => m.t === "models").length, 0);
  assert.equal(r.pack.list, null);
});

test("the DM puts a pack, replaces it, removes it: each member is told only when their sheet changed; a connection that sits down is told", () => {
  const { r, w } = seat();
  const sizes = () => ["dm", "Pat", "Sam"].map((who) => frames(w, who).length);
  r.pack.list = PACK.manifest;
  w.tables.modelsChanged(w.code);
  assert.deepEqual(sizes(), [1, 1, 1], "put: everyone has a sheet to be told");
  assert.ok(refs(frames(w, "dm")[0]).length >= 2 && refs(frames(w, "Pat")[0]).length === 2, "the DM's sheet is its own; Pat's is the wolf's and the skeleton's");
  w.tables.modelsChanged(w.code);
  assert.deepEqual(sizes(), [1, 1, 1], "the same list again: nothing is sent");
  // Replaced by a list that no longer has the skeleton's model: Pat's sheet shrinks, the DM's too.
  const next = structuredClone(PACK.manifest); delete next.byType; delete next.models["undead-m"];
  r.pack.list = next;
  w.tables.modelsChanged(w.code);
  assert.deepEqual(sizes(), [2, 2, 2]);
  assert.deepEqual(refs(frames(w, "Pat").at(-1)), [WOLF]);
  // Replaced by one that names nothing the table has: an empty sheet is sent once (the model is to be put away), and not again.
  const none = structuredClone(PACK.manifest); none.byId = { "no-such-creature": "wolf-m" }; delete none.byType;
  r.pack.list = none;
  w.tables.modelsChanged(w.code);
  assert.deepEqual(frames(w, "Pat").at(-1), { t: "models", models: [], rigs: [], by: {}, objects: {} });
  w.tables.modelsChanged(w.code);
  assert.deepEqual(sizes(), [3, 3, 3]);
  // Back, and then removed.
  r.pack.list = PACK.manifest;
  w.tables.modelsChanged(w.code);
  const back = listen(w, "Pat");
  const order = back.got.map((m) => m.t);
  assert.ok(order.indexOf("models") > order.indexOf("update"), "a connection that comes back is told after its whole view");
  assert.equal(back.got.filter((m) => m.t === "models").length, 1);
  assert.ok(!("seq" in back.got.find((m) => m.t === "models")));
  r.pack.list = null;
  w.tables.modelsChanged(w.code);
  assert.deepEqual(frames(w, "Pat").at(-1), { t: "models", models: [], rigs: [], by: {}, objects: {} }, "removed: the sheet goes empty");
  assert.deepEqual(back.got.at(-1), { t: "models", models: [], rigs: [], by: {}, objects: {} }, "and the new connection is told as well");
  const n = sizes();
  w.tables.modelsChanged(w.code);
  assert.deepEqual(sizes(), n, "and nothing after");
});

test("the frame carries what the party's creatures carry (`items`) when the sheet has it, is sent again when only that changed, and has no such key when there is none (#2128)", () => {
  const { r, w } = seat(), sword = structuredClone(PACK.manifest); sword.byItem = { longsword: "wolf-m" };
  r.pack.list = PACK.manifest; w.tables.modelsChanged(w.code);
  assert.ok(!("items" in frames(w, "Pat").at(-1)));
  const n = frames(w, "Pat").length, carried = Object.values(w.state.entities).some((e) => e.side === "party" && Array.isArray(e.hands) && (e.attacks ?? []).some((a) => a.weapon === "longsword"));
  assert.ok(carried, "somebody in the party carries a longsword");
  r.pack.list = sword; w.tables.modelsChanged(w.code);
  assert.equal(frames(w, "Pat").length, n + 1, "only the items changed");
  const f = frames(w, "Pat").at(-1); assert.equal(f.models[f.items.longsword].ref, WOLF);
});

test("a failure in the model code never stops an update being sent", () => {
  const boom = { calls: 0 };
  const res = twinRun({ players: ["Pat"], tables: () => ({ modelHooks: { sheet: () => { boom.calls++; throw new Error("the sheet is broken"); }, saved: () => { throw new Error("no"); } } }),
    setup(w) { field(w); }, steps: [{ by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } }] }, { hide: burn("wolf"), plain: burn("wolf") });
  const w = res.plain.w;
  assert.ok(boom.calls > 3, "the hook was asked");
  assert.ok(w.raw.Pat.filter((m) => m.t === "update").length > 3, "the updates were all sent");
  assert.equal(frames(w, "Pat").length, 0);
  w.must({ type: "check", actor: "cleric", skill: "athletics" });
  assert.ok(w.raw.dm.at(-1).t === "update", "the DM is sent the next update too");
});

test("a table whose export is asked for has the pack's record, and no file; with none, no key", () => {
  const exported = (w) => { w.dm.say({ t: "export" }); return w.raw.dm.findLast((m) => m.t === "export").table; };
  const { r, w } = seat();
  assert.ok(!("modelPack" in exported(w)), "no pack, no key");
  r.pack.list = PACK.manifest;
  const t = exported(w);
  assert.deepEqual(Object.keys(t.modelPack).sort(), ["hash", "id", "name", "version"]);
  assert.equal(t.modelPack.id, "test-pack"); assert.equal(t.modelPack.name, "Test pack"); assert.match(t.modelPack.hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(t).includes(GOBLIN), "no file hash, no list in the saved table");
  const read = readSaved(Buffer.from(JSON.stringify(t)));
  assert.equal(read.ok, true);
  assert.deepEqual(read.file.modelPack, t.modelPack, "the file is read back with the record");
  const none = { ...t }; delete none.modelPack;
  assert.equal(readSaved(Buffer.from(JSON.stringify(none))).file.modelPack, null);
  assert.equal(readSaved(Buffer.from(JSON.stringify({ ...t, modelPack: { id: 1, name: "x", version: "no", hash: "zz" } }))).file.modelPack, null, "a record not of that shape is not kept");
  const edited = structuredClone(PACK.manifest); edited.version = 2;
  assert.notEqual(savedRecord(edited).hash, savedRecord(PACK.manifest).hash, "another edition has another hash");
  assert.equal(savedRecord({ ...PACK.manifest, models: { ...PACK.manifest.models } }).hash, savedRecord(PACK.manifest).hash, "and the same list the same one, whatever the order of its keys");
});

// ---- the routes tell the table ----
test("the DM's PUT of the list and DELETE of the pack, over HTTP, send the frames", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-mf-")); temp.push(dir);
  const limits = createLimits({});
  const models = createModelFiles({ dir, limits: limits.config });
  const byCode = new Map();
  const res = twinRun({ players: ["Pat", "Sam"], tables: () => ({ modelHooks: { sheet: (t, m) => { const l = models.manifest(t.code), tb = byCode.get(t.code); return l && tb ? sheetFor(tb, t, m, l) : null; }, saved: () => null } }),
    setup(w) { byCode.set(w.code, w.tables); field(w); }, steps: [] }, { hide: burn("wolf"), plain: burn("wolf") });
  const w = res.plain.w;
  const server = createServer((req, rs) => handleModelpack(req, rs, modelpackRoute(req.url), { models, tables: w.tables, limits, addr: "10.0.0.1", online: () => true }));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const base = `http://127.0.0.1:${server.address().port}`, token = w.last("dm", "welcome").token;
    const call = (method, path, body, type) => fetch(base + path, { method, body, headers: { "x-hextable-token": token, ...(type && { "content-type": type }) } });
    assert.equal(frames(w, "Pat").length, 0);
    assert.equal((await call("PUT", `/modelpack/${w.code}`, JSON.stringify(PACK.manifest), "application/json")).status, 200);
    assert.equal(frames(w, "Pat").length, 1, "Pat is sent their sheet when the DM puts the list");
    assert.deepEqual(refs(frames(w, "Pat")[0]).sort(), [UNDEAD, WOLF].sort());
    assert.equal((await call("PUT", `/modelpack/${w.code}`, JSON.stringify(PACK.manifest), "application/json")).status, 200);
    assert.equal(frames(w, "Pat").length, 1, "the same list: no new frame");
    // A refused list sends nothing.
    assert.equal((await call("PUT", `/modelpack/${w.code}`, "{}", "application/json")).status, 422);
    assert.equal(frames(w, "Pat").length, 1);
    assert.equal((await call("DELETE", `/modelpack/${w.code}`)).status, 204);
    assert.deepEqual(frames(w, "Pat").at(-1), { t: "models", models: [], rigs: [], by: {}, objects: {} });
    assert.equal(frames(w, "Pat").length, 2);
  } finally { server.close(); }
});

// ---- the cost of an update ----
test("with a pack, an update does not build a second view for each member: the hook is given the state they were just sent, and its sheet is the one their own view gives", () => {
  const r = rig();
  const res = twinRun(SCRIPT(r), { hide: lurker("alive", "goblin-warrior"), plain: burn("goblin-warrior") });
  const w = res.hidden.w;
  assert.ok(frames(w, "Pat").length >= 1, "frames were sent");
  assert.equal(r.seen.views, 0, "no view was built for a sheet: every update, join and sync gave the hook the state it had just built");
  // What the hook was given is what each member was sent: its sheet is the sheet of their own view (the one a file's permission is worked out from).
  for (const [who, member] of [["dm", { role: "dm", id: w.ids.dm }], ["Pat", { role: "player", id: w.ids.Pat }], ["Sam", { role: "player", id: w.ids.Sam }]]) {
    const own = sheetFor(w.tables, w.t, member, PACK.manifest);
    const told = w.raw[who].filter((m) => m.t === "update").at(-1);
    const fromSent = modelHooks(() => w.tables, { manifest: () => PACK.manifest }).sheet(w.t, member, w.raw[who].findLast((m) => m.t === "update" && m.state)?.state);
    assert.deepEqual(frames(w, who).at(-1) && { models: frames(w, who).at(-1).models, rigs: frames(w, who).at(-1).rigs, by: frames(w, who).at(-1).by, objects: frames(w, who).at(-1).objects }, own, `${who}: the last frame is the sheet of their own view`);
    assert.ok(told, `${who} was sent updates`);
    assert.ok(fromSent, "the sheet of a state they were sent can be made");
  }
});
