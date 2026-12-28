// Moving an evening to another server (#2281; docs/specs/adventure-module.md, stage A14, Decision 11 "The table export" and "Restoring an
// export"): the DM's Export table opened as a new table (table-import.js), then each module's zip added again, one test for each clause.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { fileCode } from "../../rules/src/adventure.js";
import { applyMapDelta, migrateMap } from "../../rules/src/map.js";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { DEFAULT_LIMITS } from "../src/limits.js";
import { readSaved } from "../src/table-import.js";
import { createTables, prepareModule, worldAssets } from "../src/tables.js";

const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha = (b) => createHash("sha256").update(b).digest("hex");

// The example module with a small world (so that there are places to park), after `change`.
async function prepared(change = () => {}) {
  const m = assemble(FOLDER);
  m.data.world = { format: "hextable-world", v: 1, world: { id: "riverlands", name: "The riverlands", version: 1, root: "cave" },
    nodes: [{ id: "cave", kind: "scene", name: "The cave" }, { id: "mill-yard", kind: "map", parent: "cave", map: "mill", name: "The mill yard" }] };
  m.data.start.node = "mill-yard";
  change(m);
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  const r = await prepareModule(Buffer.from(await writeModuleZip(m)), { readZip: readModuleZip });
  assert.ok(r.ok, JSON.stringify(r.problems));
  return r;
}
const edition = (version, change = () => {}) => (m) => { m.manifest.module = { ...m.manifest.module, version }; change(m); };

// One table server: its own folder, files and tables.
function server() {
  const dir = mkdtempSync(join(tmpdir(), "hextable-moving-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  const tables = createTables({ seed: () => 5, moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets), ...worldAssets(() => assets), exportAssets: (code) => assets.pack(code) });
  const seat = (code, token) => {
    const c = { sent: [] };
    c.session = tables.connect({ send: (m) => c.sent.push(JSON.parse(JSON.stringify(m))) });
    c.say = (m) => c.session.receive(m);
    c.last = (t) => c.sent.filter((x) => x.t === t).at(-1);
    c.act = (action) => { const n = c.sent.length; c.say({ t: "act", action }); assert.equal(c.sent.slice(n).find((x) => x.t === "error")?.error, undefined, action.type); };
    if (token) c.say({ t: "resume", code, token });
    return c;
  };
  return { tables, assets, seat, dir: join(dir, "assets") };
}

// An evening at the first server: the module added, its NPC edited, the party taken to its map, a region shown there, the party
// taken to another place (the mill parked) and back (the cave parked, the mill in play), and the export saved.
async function evening({ mapInPlay = true } = {}) {
  const home = server();
  const dm = home.seat();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  const module = await prepared();
  assert.equal(home.tables.addModule(code, token, module, {}).status, 201);
  dm.act({ type: "prep", module: "flooded-mill", item: "npcs/miller", set: { roleplay: "Gruff." } });
  dm.act({ type: "stage", begin: "flooded-mill" });
  const state = () => home.tables.get(code).state;
  const region = (state().map.regions ?? []).find((r) => !r.revealed);
  dm.act({ type: "revealRegion", region: region.id, on: true });
  dm.act({ type: "loadMap", node: "flooded-mill/cave" });
  if (mapInPlay) dm.act({ type: "goTo", node: "flooded-mill/mill-yard" });
  dm.say({ t: "export" });
  dm.code = code;
  return { home, dm, module, state: structuredClone(state()), file: JSON.stringify(dm.last("export").table) };
}

// The file opened on another server, the DM seated there.
function moved(file) {
  const there = server();
  const read = readSaved(Buffer.from(file));
  assert.ok(read.ok, read.error);
  const r = there.tables.openSaved(read.file, { name: "Dana", limits: DEFAULT_LIMITS });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { code, token } = r.body;
  const dm = there.seat(code, token);
  return { there, code, token, dm, opened: r.body, state: () => there.tables.get(code).state, add: (module, opts = {}) => there.tables.addModule(code, token, module, opts) };
}

// The two games as they can be compared. New by design at the other server: the dice, and the log's lines about the zips coming back. An export
// carries a parked module map whole, and the delta of the map in play (both checked for themselves below).
function canonical(state, { left = [] } = {}) {
  const s = structuredClone(state);
  delete s.rng;
  s.timeline = s.timeline.filter((e) => !(e.type === "campaign" && ["missing", "found"].includes(e.change)) && !(e.type === "worldLoaded" && e.module));
  for (const [alias, rec] of Object.entries(s.campaign.modules)) {
    const [a, m] = String(s.map.from ?? "").split("/");
    if (a === alias) delete rec.delta.maps[m];
  }
  for (const id of left) delete s.parked[id].map;
  return s;
}
const mill = (module) => migrateMap(structuredClone(module.unpacked.data.maps.mill));

test("the right zip gives the game as it was: the map in play and what the table changed, and play goes on alike", async () => {
  const e = await evening(), m = moved(e.file);
  assert.equal(m.state().campaign.modules["flooded-mill"].missing, true);
  const r = m.add(await prepared());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.module.op, "found");
  assert.deepEqual(canonical(m.state()), canonical(e.state));
  // Module file plus export: the delta of the map in play, laid on the prepared map, is the map the table has.
  const delta = m.state().campaign.modules["flooded-mill"].delta.maps.mill;
  const { from, ...played } = e.state.map;
  const { from: _, ...made } = applyMapDelta(mill(e.module), delta);
  assert.deepEqual(made, played);
  // The same steps at both tables leave the same game.
  for (const dm of [e.dm, m.dm]) { dm.act({ type: "goTo", node: "flooded-mill/cave" }); dm.act({ type: "goTo", node: "flooded-mill/mill-yard" }); }
  assert.deepEqual(canonical(m.state()), canonical(e.home.tables.get(e.dm.code).state));
});

test("a module map parked when the game was saved comes back as it was left", async () => {
  const e = await evening({ mapInPlay: false }), m = moved(e.file), place = "flooded-mill/mill-yard";
  assert.equal(e.state.parked[place].map.folded, true, "kept as changes to the module's map where the game was played");
  assert.equal(m.add(await prepared()).status, 200);
  assert.deepEqual(canonical(m.state(), { left: [place] }), canonical(e.state, { left: [place] }));
  for (const dm of [e.dm, m.dm]) dm.act({ type: "goTo", node: place });
  assert.deepEqual(m.state().map, e.home.tables.get(e.dm.code).state.map);
});

test("another file of the same edition is refused with what to do, and nothing changes", async () => {
  const e = await evening(), m = moved(e.file), was = JSON.stringify(m.state());
  const other = await prepared((x) => { x.data.scenes[0].notes = "Changed since."; });
  for (const opts of [{}, { alias: "flooded-mill" }]) {
    const r = m.add(other, opts);
    assert.equal(r.status, 409);
    assert.match(r.body.error, new RegExp(`edition 1 \\(file ${fileCode(e.module.hash)}\\).*not the same file \\(${fileCode(other.hash)}\\).*Add the zip you used before`));
    assert.equal(r.body.alias, undefined, "a second copy of the module is not what is offered");
  }
  assert.equal(JSON.stringify(m.state()), was);
});

test("a newer edition is refused with the report, and the DM's tick rebases and lists what was dropped", async () => {
  const e = await evening(), m = moved(e.file), was = JSON.stringify(m.state());
  // Edition 2 has lost the miller, whom this table edited.
  const two = await prepared(edition(2, (x) => {
    x.data.npcs = x.data.npcs.filter((n) => n.id !== "miller");
    for (const sc of x.data.scenes) sc.present = (sc.present ?? []).filter((id) => id !== "miller");
  }));
  const r = m.add(two);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.without, 1);
  assert.match(r.body.error, /played with The Flooded Mill, edition 1 .*This zip is edition 2.*1 change of yours has no place/);
  assert.equal(r.body.conflicts.length, 1);
  assert.match(r.body.conflicts[0].sentence, /miller/);
  assert.equal(JSON.stringify(m.state()), was);
  const ok = m.add(two, { accept: true });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.dropped.length, 1);
  const rec = m.state().campaign.modules["flooded-mill"];
  assert.deepEqual([rec.version, rec.missing, rec.delta.prep], [2, false, {}]);
  assert.ok(rec.delta.maps.mill.ops.length, "the map's changes still have their place and are kept");
});

test("a newer edition with nothing to drop still waits for the DM's tick", async () => {
  const e = await evening(), m = moved(e.file), two = await prepared(edition(2));
  const r = m.add(two);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body.conflicts, []);
  assert.equal(m.state().campaign.modules["flooded-mill"].version, 1);
  assert.equal(m.add(two, { accept: true }).status, 201);
});

test("an older edition is refused, and says which to add", async () => {
  const home = server(), dm = home.seat();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  assert.equal(home.tables.addModule(code, token, await prepared(edition(2)), {}).status, 201);
  dm.say({ t: "export" });
  const m = moved(JSON.stringify(dm.last("export").table)), was = JSON.stringify(m.state());
  const r = m.add(await prepared());
  assert.equal(r.status, 409);
  assert.match(r.body.error, /edition 2 .*This zip is edition 1, which is older\. Add edition 2/);
  assert.equal(JSON.stringify(m.state()), was);
});

test("with no zip the table plays, is told what it needs, and refuses only the way into the module", async () => {
  const e = await evening(), m = moved(e.file);
  assert.deepEqual(m.opened.notes, [`The adventure module The Flooded Mill (edition 1, file ${fileCode(e.module.hash)}) is marked missing: a saved table does not hold the module's own file. Add the zip again from the adventure panel.`], "and no world pack is said to be missing: the atlas is the module's");
  assert.deepEqual(m.dm.last("modules").missing, ["flooded-mill"]);
  assert.equal(m.dm.last("world"), undefined);
  assert.deepEqual(m.state().campaign.modules["flooded-mill"].delta.prep, e.state.campaign.modules["flooded-mill"].delta.prep, "the changes are kept untouched");
  const clock = m.state().clock;
  m.dm.act({ type: "advanceTime", minutes: 10 });
  assert.equal(m.state().clock, clock + 10);
  m.dm.say({ t: "act", action: { type: "stage", begin: "flooded-mill" } });
  assert.match(m.dm.last("error").error, /not on this table/);
});

test("a module under another alias is taken back without the DM naming it", async () => {
  const home = server(), dm = home.seat();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  const module = await prepared();
  assert.equal(home.tables.addModule(code, token, module, { alias: "mill-two" }).status, 201);
  dm.say({ t: "export" });
  const m = moved(JSON.stringify(dm.last("export").table));
  const r = m.add(module);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.module.alias, r.body.module.op], ["mill-two", "found"]);
});

// ---------- a module's pictures the game showed (the export names them by hash; the zip brings them back under the names the game has) ----------
const FEET = { feet: [40, 40], origin: [-20, -20] };
// The example with a second picture, "a-face", a floor under the mill and both used by its scene and its miller.
const pictured = () => prepared((m) => {
  const bytes = Buffer.concat([Buffer.from(m.pictures["a-ledger"]), Buffer.from([1])]);
  m.pictures["a-face"] = bytes;
  m.manifest.pictures["a-face"] = { ...m.manifest.pictures["a-ledger"], file: "pictures/face.png", bytes: bytes.length, sha256: sha(bytes) };
  m.data.maps.mill.levels[0].image = { asset: "a-ledger", ...FEET };
  m.data.npcs.find((n) => n.id === "miller").portrait = "a-face";
  m.data.scenes.find((x) => x.id === "gate").image = "a-face";
});

// An evening where the game shows both pictures: the floor under the map, a handout, a scene's picture and a portrait.
async function shown({ parked = false } = {}) {
  const home = server(), dm = home.seat();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  const module = await pictured();
  assert.equal(home.tables.addModule(code, token, module, {}).status, 201);
  dm.act({ type: "stage", begin: "flooded-mill" });
  const data = dm.last("module")?.module.data ?? dm.last("modules").modules[0].data;
  const ledger = data.handouts[0].asset, face = data.npcs.find((n) => n.id === "miller").portrait;
  assert.equal(data.maps.mill.levels[0].image.asset, ledger);
  dm.act({ type: "handout", handout: { title: "The ledger", asset: ledger } });
  dm.act({ type: "showHandout", handout: home.tables.get(code).state.handouts.at(-1).id, to: "all" });
  dm.act({ type: "scene", scene: { title: "The gate", image: face, open: true } });
  dm.act({ type: "sceneNpc", npc: { name: "Oswin", portrait: face } });
  if (parked) dm.act({ type: "loadMap", node: "flooded-mill/cave" });
  const save = () => { dm.say({ t: "export" }); return JSON.stringify(dm.last("export").table); };
  return { home, dm, code, module, ledger, face, file: save(), state: () => home.tables.get(code).state };
}
const player = (m) => {
  const pat = m.there.seat();
  pat.say({ t: "join", code: m.code, name: "Pat" });
  m.dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  return pat;
};
const whole = (c) => { c.say({ t: "sync" }); return c.last("update").state; };
// The bytes behind a name at a table, by hash.
const held = (m, id) => { const f = m.there.assets.get(m.code, id); return f ? sha(readFileSync(f.path)) : null; };
const hashOf = (module, pid) => module.unpacked.manifest.pictures[pid].sha256;

test("pictures the game showed come back with the zip: handout, scene, portrait and floor, without the DM showing them again", async () => {
  const e = await shown(), m = moved(e.file), { ledger, face } = e;
  const note = m.opened.notes.filter((n) => n.startsWith("Pictures waiting"));
  assert.equal(note.length, 1);
  for (const words of ["the handout “The ledger”", "the scene “The gate”", "the portrait of “Oswin”", "the floor of"]) assert.ok(note[0].includes(words), `${words} in ${note[0]}`);
  assert.doesNotMatch(m.opened.notes.join(" "), /left out/);
  // The game keeps the names; nobody is sent one before its picture is here.
  assert.equal(m.state().handouts.at(-1).asset, ledger);
  assert.deepEqual([held(m, ledger), held(m, face)], [null, null]);
  const pat = player(m);
  whole(pat); whole(m.dm);
  for (const c of [pat, m.dm]) {
    c.say({ t: "history", limit: 200 });
    const all = JSON.stringify(c.sent.filter((x) => x.t === "update" || x.t === "history"));
    assert.ok(!all.includes(ledger) && !all.includes(face), "no name of a picture that is not here");
  }
  assert.equal(whole(pat).handouts.at(-1).title, "The ledger");
  assert.equal(m.state().scene.image, face, "sending a view changes nothing");
  const had = pat.sent.length;
  assert.equal(m.add(e.module).status, 200);
  assert.ok(pat.sent.slice(had).some((x) => JSON.stringify(x).includes(ledger)), "the player is sent it by the update itself");
  for (const c of [pat, m.dm]) {
    const view = whole(c);
    assert.deepEqual([view.handouts.at(-1).asset, view.scene.image, view.scene.present.at(-1).portrait, view.map.levels[0].image.asset], [ledger, face, face, ledger]);
  }
  assert.deepEqual([held(m, ledger), held(m, face)], [hashOf(e.module, "a-ledger"), hashOf(e.module, "a-face")]);
  assert.equal(m.dm.last("module").module.data.handouts[0].asset, ledger, "the module's copy names them the same");
});

test("a floor of a parked place waits too, and a game moved twice before the zip still gets every picture", async () => {
  const e = await shown({ parked: true }), m = moved(e.file);
  assert.equal(m.state().parked["flooded-mill/mill-yard"].map.levels[0].image.asset, e.ledger);
  m.dm.say({ t: "export" });
  const again = moved(JSON.stringify(m.dm.last("export").table));
  assert.ok(again.opened.notes.some((n) => n.startsWith("Pictures waiting")));
  assert.equal(again.add(e.module).status, 200);
  again.dm.act({ type: "goTo", node: "flooded-mill/mill-yard" });
  assert.equal(whole(again.dm).map.levels[0].image.asset, e.ledger);
  assert.deepEqual([held(again, e.ledger), held(again, e.face)], [hashOf(e.module, "a-ledger"), hashOf(e.module, "a-face")]);
});

test("a picture whose zip never comes is harmless: the table plays on, survives a restart of its files, and is sent to nobody", async () => {
  const e = await shown(), m = moved(e.file), pat = player(m);
  m.dm.act({ type: "advanceTime", minutes: 10 });
  m.dm.act({ type: "handout", handout: { id: m.state().handouts.at(-1).id, title: "The ledger, again" } });
  assert.equal(whole(pat).handouts.at(-1).asset, undefined);
  assert.equal(m.state().handouts.at(-1).asset, e.ledger);
  m.dm.act({ type: "removeHandout", handout: m.state().handouts.at(-1).id });
  assert.deepEqual([...createAssets({ dir: m.there.dir }).awaited(m.code).keys()].sort(), [e.ledger, e.face].sort(), "read from disk again");
});

test("a name from an uploaded file only ever takes a picture of this table with the hash it gave", async () => {
  const e = await shown(), there = server(), other = there.seat();
  other.say({ t: "host", name: "Olga" });
  const theirs = there.assets.put(other.last("welcome").code, Buffer.from(e.module.read.pictures["a-face"]), { name: "theirs" }).record.id;
  const file = JSON.parse(e.file), ledgerSha = hashOf(e.module, "a-ledger");
  // The handout names a path, the scene another table's picture, and the floor keeps its name but claims a hash nothing has.
  file.state.handouts.at(-1).asset = "../../../../etc/passwd";
  file.state.scene.image = theirs;
  file.integrity.shown = [{ id: "../../../../etc/passwd", sha256: ledgerSha }, { id: theirs, sha256: ledgerSha }, { id: e.ledger, sha256: "0".repeat(64) }, { id: e.face, sha256: "nonsense" }, null];
  const read = readSaved(Buffer.from(JSON.stringify(file)));
  const r = there.tables.openSaved(read.file, { name: "Dana", limits: DEFAULT_LIMITS });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { code, token } = r.body, state = () => there.tables.get(code).state;
  assert.equal(state().handouts.at(-1).asset, undefined, "a path is no name");
  assert.deepEqual([...there.assets.awaited(code).keys()].sort(), [theirs, e.ledger].sort());
  const bytes = readFileSync(there.assets.get(other.last("welcome").code, theirs).path);
  assert.equal(there.assets.put(code, bytes, { name: "x", id: e.ledger }).ok, false, "other bytes may not take an awaited name");
  assert.equal(there.assets.put(code, bytes, { name: "x", id: "A".repeat(22) }).ok, false, "nor any bytes a name nobody waits for");
  assert.equal(there.assets.put(code, bytes, { name: "x", id: "../x" }).ok, false);
  assert.equal(there.tables.addModule(code, token, e.module, {}).status, 200);
  // The name another table also has is, here, a file of this table with the hash the file gave; the other table's is untouched.
  assert.equal(sha(readFileSync(there.assets.get(code, theirs).path)), ledgerSha);
  assert.ok(there.assets.get(code, theirs).path.includes(code));
  assert.equal(sha(readFileSync(there.assets.get(other.last("welcome").code, theirs).path)), hashOf(e.module, "a-face"));
  assert.equal(there.assets.get(code, e.ledger), null, "no picture of the hash claimed");
});
