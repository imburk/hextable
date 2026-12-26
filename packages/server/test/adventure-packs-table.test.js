// A module that carries homebrew packs, added to a table (#1727; docs/specs/adventure-module.md, "Build notes: A18"): `tables.addModule` (what POST
// /adventure/<code> calls after unpacking) takes the module's packs as the table's own, as the `pack` message would add them: the DM only, vetted before
// anything changes, shared when the table has the same pack, refused whole when it has another by that id or no room. Our own module, from the SRD.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { lintAdventure, readAdventureJson } from "../../rules/src/adventure.js";
import { hashOf } from "../../rules/src/content/packs.js";
import { PREGEN_SHEETS } from "../../rules/src/content/index.js";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { createStore } from "../src/store.js";
import { createTables } from "../src/tables.js";
import { main as ops } from "../../../scripts/ops.mjs";

const FIXTURE = new URL("../../rules/test/fixtures/adventure-flooded-mill.json", import.meta.url);
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const pack = (id = "gatehouse", extra = {}) => ({ format: "hextable-pack", v: 1, pack: { id, name: `The ${id} pack`, version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [{ id: `hb-${id}-cinder-lash`, name: "Cinder Lash", source: `homebrew:${id}`, level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"], duration: "instant",
    concentration: false, ritual: false, target: { creature: { count: 1 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers." }], ...extra });
// A module of our own: the example's mill made private, carrying `packs`, with one hero built on the first pack's spell.
function prepared(id, packs) {
  const r = readAdventureJson(readFileSync(FIXTURE, "utf8"));
  const { manifest, data } = r.unpacked;
  Object.assign(manifest.module, { id, title: `Test ${id}`, content: "private", licence: { name: "CC0-1.0", attribution: "Written for a test." } });
  manifest.needs.homebrew = packs.map((p) => ({ id: p.pack.id, version: 1, hash: hashOf(p) }));
  data.homebrew = packs;
  data.pregens = [{ id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt", spells: [...PREGEN_SHEETS.wizard.spells, `hb-${packs[0].pack.id}-cinder-lash`] } }];
  const unpacked = { manifest, data, found: ["a-gate", "a-oswin"] };
  const lint = lintAdventure(unpacked, { found: unpacked.found });
  assert.deepEqual(lint.problems, []);
  return { unpacked, read: { found: [], pictures: {} }, lint, hash: `sha256:${hashOf(unpacked)}` };
}
function world(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-adv-packs-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  const tables = createTables({ seed: () => 5, moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets), ...opts });
  const raw = { dm: [], Pat: [] };
  const member = (who) => { const s = tables.connect({ send: (m) => raw[who].push(JSON.parse(JSON.stringify(m))) }); return { say: (m) => s.receive(m) }; };
  const dm = member("dm"); dm.say({ t: "host", name: "Dana" });
  const last = (who, t) => raw[who].findLast((m) => m.t === t);
  const code = last("dm", "welcome").code, pat = member("Pat");
  pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: last("Pat", "welcome").userId, ok: true });
  return { dir, tables, code, dm, pat, raw, last, dmToken: last("dm", "welcome").token, patToken: last("Pat", "welcome").token, get t() { return tables.get(code); } };
}

test("a module's pack is the table's with the module: the record, the game's list, what the DM and a player are told, and Begin with the module's hero", () => {
  const w = world(), p = pack();
  const r = w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [p]), {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.packs, { added: ["gatehouse"], reused: [] });
  assert.deepEqual(w.t.packs.map((x) => [x.id, x.version, x.hash]), [["gatehouse", 1, hashOf(p)]]);
  assert.deepEqual(w.t.state.packs, [{ id: "gatehouse", version: 1, hash: hashOf(p) }]);
  assert.ok(w.last("dm", "packData")?.data.spells, "the DM is sent the pack");
  assert.ok(w.last("Pat", "packs")?.packs.some((x) => x.id === "gatehouse"), "a player is told the pack is there");
  assert.equal(w.last("Pat", "packData").data.monsters, undefined, "and is sent its player's copy only");
  // Begin with the module's hero: the table has the pack, so Isolt is made whole.
  w.dm.say({ t: "act", action: { type: "stage", begin: "mill-a", party: "pregens" } });
  assert.equal(w.raw.dm.findLast((m) => m.t === "error"), undefined);
  assert.deepEqual(Object.values(w.t.state.entities).filter((e) => e.side === "party").map((e) => e.name), ["Isolt"]);
  // A second module with the same pack shares it.
  const again = w.tables.addModule(w.code, w.dmToken, prepared("mill-b", [p]), {});
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.deepEqual(again.body.packs, { added: [], reused: ["gatehouse"] });
  assert.equal(w.t.packs.length, 1);
});

test("only the DM adds a module with packs; a player's try changes nothing", () => {
  const w = world();
  const r = w.tables.addModule(w.code, w.patToken, prepared("mill-a", [pack()]), {});
  assert.equal(r.status, 403);
  assert.deepEqual(w.t.packs, []);
  assert.deepEqual(w.t.state.packs, []);
  assert.deepEqual(Object.keys(w.t.state.campaign.modules), []);
});

test("a module whose pack the table cannot take is refused whole: another pack by that id, or no room for a fifth", () => {
  const w = world();
  w.dm.say({ t: "pack", op: "add", pack: pack("gatehouse", { items: [] }) });
  assert.equal(w.last("dm", "error"), undefined);
  const before = JSON.stringify([w.t.packs, w.t.state]);
  let r = w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [pack()]), {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /this table has a pack of that id with other contents \(version 1\)/);
  assert.equal(JSON.stringify([w.t.packs, w.t.state]), before, "a refusal changes nothing");
  for (const id of ["gateb", "gatec", "gated"]) w.dm.say({ t: "pack", op: "add", pack: pack(id) });
  assert.equal(w.t.packs.length, 4);
  const full = JSON.stringify([w.t.packs, w.t.state]);
  r = w.tables.addModule(w.code, w.dmToken, prepared("mill-c", [pack("gatee")]), {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /^The module's pack "gatee": /);
  assert.equal(JSON.stringify([w.t.packs, w.t.state]), full);
  assert.equal(w.tables.get(w.code).state.campaign.modules["mill-c"], undefined);
});

test("a table with a pack of its own takes a module's and begins with the module's hero (#2185)", () => {
  for (const [mine, ids] of [[pack("ember", { spells: [{ ...pack("ember").spells[0], name: "Ember Lash" }] }), ["ember", "gatehouse"]], [pack(), ["gatehouse"]]]) {
    const w = world(), p = pack();
    w.dm.say({ t: "pack", op: "add", pack: mine });
    assert.deepEqual(w.t.packs.map((x) => x.id), [mine.pack.id]);
    const r = w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [p]), {});
    assert.equal(r.status, 201, JSON.stringify(r.body));
    w.dm.say({ t: "act", action: { type: "stage", begin: "mill-a", party: "pregens" } });
    assert.equal(w.raw.dm.findLast((m) => m.t === "error"), undefined);
    assert.deepEqual(w.t.state.packs.map((x) => x.id).sort(), ids);
    assert.deepEqual(Object.values(w.t.state.entities).filter((e) => e.side === "party").map((e) => e.name), ["Isolt"]);
  }
});

test("a module is refused, changing nothing, while its pack or the table's Homebrew is switched off (#2206)", () => {
  const w = world(), p = pack();
  w.dm.say({ t: "pack", op: "add", pack: p });
  w.dm.say({ t: "pack", op: "switch", id: "gatehouse", on: false });
  const before = JSON.stringify([w.t.state, w.t.packs, w.t.homebrew]);
  const off = w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [p]), {});
  assert.equal(off.status, 409);
  assert.match(off.body.error, /the module's pack "gatehouse" switched off/);
  w.dm.say({ t: "pack", op: "switch", id: "gatehouse", on: true });
  w.dm.say({ t: "pack", op: "homebrew", on: false });
  const all = w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [p]), {});
  assert.equal(all.status, 409);
  assert.match(all.body.error, /Homebrew is switched off at this table/);
  const ignoring = (s) => { const [state, packs] = JSON.parse(s); return JSON.stringify([state.campaign, packs.map((x) => x.id), state.entities]); };
  assert.equal(ignoring(JSON.stringify([w.t.state, w.t.packs])), ignoring(before));
  w.dm.say({ t: "pack", op: "homebrew", on: true });
  assert.equal(w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [p]), {}).status, 201);
});

test("the operator's delete takes the content a module's kept copy still carries after the table removed the pack, and the script sees it (#2206)", () => {
  let dir;
  const store = () => createStore({ dir });
  const takedowns = { list: () => store().takedowns(), read: (c) => store().takedown(c), done: (c, a) => store().takedownDone(c, a) };
  const w = world({ takedowns });
  dir = w.dir;
  assert.equal(w.tables.addModule(w.code, w.dmToken, prepared("mill-a", [pack()]), {}).status, 201);
  w.dm.say({ t: "pack", op: "remove", id: "gatehouse" });
  assert.deepEqual(w.t.packs, [], "the table's own copy is gone");
  const files = createModuleFiles({ dir }), carried = () => files.read(w.code, "mill-a").data.homebrew.map((d) => d.pack.id);
  assert.deepEqual(carried(), ["gatehouse"]);
  writeFileSync(join(dir, `${w.code}.json`), JSON.stringify(w.t));
  const run = (...argv) => { const out = []; const status = ops([...argv, "--data", dir], {}, (l) => out.push(l), (l) => out.push(l)); return { status, out: out.join("\n") }; };
  assert.match(run("packs", "list", w.code).out, /gatehouse .*only in an adventure module's kept copy.*spells 1/);
  const asked = run("packs", "delete", w.code, "gatehouse");
  assert.equal(asked.status, 0, asked.out);
  const seen = w.raw.Pat.length;
  w.tables.applyTakedowns();
  assert.deepEqual(carried(), []);
  assert.deepEqual(w.last("dm", "module").module.data.homebrew, []);
  assert.match(w.last("dm", "packs").notice, /The host removed a homebrew pack \(1 spell\)/);
  assert.equal(w.raw.Pat.slice(seen).some((m) => m.notice), false, "a player had nothing of it in play");
  assert.deepEqual(store().takedowns(), []);
});
