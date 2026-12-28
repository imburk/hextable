// A module that names a creature from a homebrew pack it does not carry (#2218; docs/specs/adventure-module.md, Decision 3): POST /adventure/<code>
// reads it with that table's own packs, and with no other table's; a table without the pack is told which one it is and what to do.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { CONTENT } from "../../rules/src/content/index.js";
import { installed } from "../../rules/src/content/registry.js";
import { newGame } from "../../rules/src/scenario.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { adventureRoute, createModuleFiles, handleAdventure, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { TOKEN_HEADER } from "../src/assets-http.js";
import { createLimits } from "../src/limits.js";
import { createTables } from "../src/tables.js";

const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const WRAITH = "hb-ember-folk-quillwraith", NAME = "Zorblax Quillwraith";
const EMBER = { format: "hextable-pack", v: 1, pack: { id: "ember-folk", name: "Ember folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  monsters: [{ ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: WRAITH, name: NAME, source: "homebrew:ember-folk", checked: false, text: "A wraith of quills." }] };

// The example module with one creature of the pack in its first encounter; it names the pack and does not carry it.
async function zip() {
  const m = assemble(FOLDER);
  assert.deepEqual(m.problems, []);
  m.manifest.module = { ...m.manifest.module, content: "private" };
  m.manifest.needs.homebrew = [{ id: "ember-folk", version: 1 }];
  m.data.encounters[0].creatures[0].monster = WRAITH;
  const bytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: bytes.length, sha256: sha(bytes) };
  return Buffer.from(await writeModuleZip(m));
}

const dir = mkdtempSync(join(tmpdir(), "hextable-adv-wanted-"));
const assets = createAssets({ dir: join(dir, "assets") });
const tables = createTables({ seed: () => 5, moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) });
const limits = createLimits({ uploadGraceMs: 60_000 });
const server = createServer((req, res) => handleAdventure(req, res, adventureRoute(req.url), { tables, limits, addr: "10.0.0.1", readZip: readModuleZip }));
const port = new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
server.unref();
after(() => { server.closeAllConnections?.(); server.close(); rmSync(dir, { recursive: true, force: true }); });

function table() {
  const sent = [], s = tables.connect({ send: (m) => sent.push(JSON.parse(JSON.stringify(m))) });
  s.receive({ t: "host", name: "Dana" });
  const { code, token } = sent.findLast((m) => m.t === "welcome");
  return { sent, say: (m) => s.receive(m), code, token, get t() { return tables.get(code); } };
}
async function post(w, body) {
  const r = await fetch(`http://127.0.0.1:${await port}/adventure/${w.code}`, { method: "POST", headers: { "content-type": "application/zip", [TOKEN_HEADER]: w.token }, body });
  return { status: r.status, body: await r.json() };
}
const kept = (w) => JSON.stringify([w.t.state, w.t.packs]);
const SAYS = /^This module needs the homebrew pack "ember-folk" \(version 1\), which it does not carry and this table does not have\. At your table, add the pack \(or switch it on\) in Homebrew packs, then add the module again\.$/;

test("a module that wants a pack is added to the table that has it, and Begin brings the pack's creature", async () => {
  const w = table();
  w.say({ t: "pack", op: "add", pack: EMBER });
  const r = await post(w, await zip());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(installed(), null, "nothing of the table's packs stays lent");
  w.say({ t: "act", action: { type: "stage", begin: r.body.module.alias } });
  assert.equal(w.sent.findLast((m) => m.t === "error"), undefined);
  assert.ok(Object.values(w.t.state.entities).some((e) => e.name.startsWith(NAME)), "the pack's creature is on the map");
});

test("a table without the pack is told which and what to do, nothing is kept, and another table's copy is not lent to it (#2218)", async () => {
  const has = table(), bare = table();
  has.say({ t: "pack", op: "add", pack: EMBER });
  has.say({ t: "act", action: { type: "advanceTime", minutes: 10 } });       // its overlay is built and in the cache
  const before = kept(bare);
  const r = await post(bare, await zip());
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.match(r.body.problems[0], SAYS);
  assert.ok(!JSON.stringify(r.body).includes(NAME), "nothing of the other table's pack is in the answer");
  assert.equal(kept(bare), before);
  // The same table takes it once it has the pack.
  bare.say({ t: "pack", op: "add", pack: EMBER });
  assert.equal((await post(bare, await zip())).status, 201);
});

test("a pack that is switched off, or a table with Homebrew off, is as good as missing", async () => {
  for (const [off, on] of [[{ op: "switch", id: "ember-folk", on: false }, { op: "switch", id: "ember-folk", on: true }], [{ op: "homebrew", on: false }, { op: "homebrew", on: true }]]) {
    const w = table();
    w.say({ t: "pack", op: "add", pack: EMBER });
    w.say({ t: "pack", ...off });
    const r = await post(w, await zip());
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(r.body.problems[0], SAYS);
    w.say({ t: "pack", ...on });
    assert.equal((await post(w, await zip())).status, 201);
  }
});

// #2253 (T462 1): the pack goes after the module is added.
test("Begin after the module's pack is removed or switched off is refused by the pack's name, and nothing changes (#2253)", async () => {
  for (const [off, name] of [[{ op: "switch", id: "ember-folk", on: false }, "Ember folk"], [{ op: "remove", id: "ember-folk" }, "ember-folk"]]) {
    const w = table();
    w.say({ t: "pack", op: "add", pack: EMBER });
    const r = await post(w, await zip());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    w.say({ t: "pack", ...off });
    assert.ok(!w.t.state.packs?.length, "the pack is off the game");
    const words = (then) => `This module needs the pack "${name}" and the table does not have it on. Add it or switch it on in Homebrew packs, then ${then}.`;
    for (const [action, then] of [[{ type: "stage", begin: r.body.module.alias }, "Begin"], [{ type: "stage", encounter: `${r.body.module.alias}/${assemble(FOLDER).data.encounters[0].id}` }, "stage it"]]) {
      const before = JSON.stringify(w.t.state);
      w.say({ t: "act", action });
      assert.equal(w.sent.findLast((m) => m.t === "error")?.error ?? w.sent.findLast((m) => m.t === "error")?.message, words(then));
      assert.equal(JSON.stringify(w.t.state), before);
    }
  }
});

// #2253 (T462 2): another version than the module asks for is said, and it goes on.
test("a table with another version of the pack takes the module and the DM is told once (#2253)", async () => {
  const w = table();
  w.say({ t: "pack", op: "add", pack: { ...EMBER, pack: { ...EMBER.pack, version: 2 } } });
  const r = await post(w, await zip());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const notes = r.body.unsupported.filter((u) => u.section === "needs");
  assert.deepEqual(notes.map((u) => u.sentence), ['This module asks for version 1 of the pack "Ember folk"; this table has version 2, and that is the one it uses.']);
  // A module that names nothing from the pack is read without it (no packs lent), and is told the same.
  const m = assemble(FOLDER);
  m.manifest.module = { ...m.manifest.module, content: "private" };
  m.manifest.needs.homebrew = [{ id: "ember-folk", version: 1 }];
  const plain = table();
  plain.say({ t: "pack", op: "add", pack: { ...EMBER, pack: { ...EMBER.pack, version: 2 } } });
  const p = await post(plain, Buffer.from(await writeModuleZip(m)));
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal(p.body.unsupported.filter((u) => u.section === "needs").length, 1);
});

// #2253 (review): a pack the module only names is asked of what the Begin fills, not of the whole module.
async function laterZip(edit) {
  const m = assemble(FOLDER);
  m.manifest.module = { ...m.manifest.module, content: "private" };
  edit(m);
  const bytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: bytes.length, sha256: sha(bytes) };
  return Buffer.from(await writeModuleZip(m));
}
const errorOf = (w) => w.sent.findLast((m) => m.t === "error")?.error ?? w.sent.findLast((m) => m.t === "error")?.message;
async function added(edit, pack = EMBER) {
  const w = table();
  w.say({ t: "pack", op: "add", pack });
  const r = await post(w, await laterZip(edit));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { w, begin: { type: "stage", begin: r.body.module.alias }, alias: r.body.module.alias };
}
const OFF = { t: "pack", op: "switch", id: "ember-folk", on: false };
const later = (m) => { m.manifest.needs.homebrew = [{ id: "ember-folk", version: 1 }]; const e = m.data.encounters.find((x) => x.id === "loft-goblins"); assert.notEqual(e.stage, "start"); e.creatures[0].monster = WRAITH; };

test("a needed pack that only a later encounter uses stops neither Begin nor going back to the start map (#2253)", async () => {
  const first = await added(later);
  first.w.say(OFF);
  first.w.say({ t: "act", action: first.begin });
  assert.equal(errorOf(first.w), undefined);
  assert.ok(first.w.t.state.map.from.startsWith(first.alias));
  // Gone back to: the start's creatures are staged already, so nothing of the pack is placed by it.
  const back = await added((m) => { m.manifest.needs.homebrew = [{ id: "ember-folk", version: 1 }]; m.data.encounters[0].creatures[0].monster = WRAITH; });
  back.w.say({ t: "act", action: back.begin });
  back.w.say({ t: "act", action: { type: "loadMap", map: newGame(5).map } });       // the party is somewhere else
  assert.ok(!back.w.t.state.map.from);
  back.w.say(OFF);
  back.w.sent.length = 0;
  back.w.say({ t: "act", action: back.begin });
  assert.equal(errorOf(back.w), undefined);
  assert.ok(back.w.t.state.map.from.startsWith(back.alias));
});

test("a pack the module never listed, switched off afterwards, is still named (#2253)", async () => {
  const { w, begin } = await added((m) => { m.data.encounters[0].creatures[0].monster = WRAITH; });
  w.say(OFF);
  w.say({ t: "act", action: begin });
  assert.match(errorOf(w), /^This module needs the pack "Ember folk" and the table does not have it on\./);
});

test("a longer pack id's creature is not the shorter pack's (#2253)", async () => {
  const TWO = "hb-ember-folk-two-quillwraith";
  const two = { ...EMBER, pack: { ...EMBER.pack, id: "ember-folk-two", name: "Ember folk too" }, monsters: [{ ...EMBER.monsters[0], id: TWO, source: "homebrew:ember-folk-two" }] };
  const w = table();
  w.say({ t: "pack", op: "add", pack: two });       // "ember-folk" is named by the module and is not at the table (a table cannot hold both)
  const r = await post(w, await laterZip((m) => { m.manifest.needs.homebrew = [{ id: "ember-folk", version: 1 }]; m.data.encounters[0].creatures[0].monster = TWO; }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  w.say({ t: "act", action: { type: "stage", begin: r.body.module.alias } });
  assert.equal(errorOf(w), undefined);
  assert.ok(Object.values(w.t.state.entities).some((e) => e.tpl === TWO));
});
