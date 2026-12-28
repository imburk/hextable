// A parked module map kept as its changes, on the table server (#2256; docs/specs/adventure-module.md, stage A11, DEBT T465 (1)): the table lends the
// module's prepared maps from its own copies, the journal holds what was lent so that a replay comes out the same, an export is whole, a restart and an
// edition update lose no place.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { replayGame } from "../../../scripts/replay.mjs";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { createJournal } from "../src/journal.js";
import { createTables, prepareModule } from "../src/tables.js";

const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha = (b) => createHash("sha256").update(b).digest("hex");

async function prepared(version) {
  const m = assemble(FOLDER);
  m.manifest.module = { ...m.manifest.module, version };
  m.data.world = { format: "hextable-world", v: 1, world: { id: "riverlands", name: "The riverlands", version: 1, root: "cave" },
    nodes: [{ id: "cave", kind: "scene", name: "The cave" }, { id: "mill-yard", kind: "map", parent: "cave", map: "mill", name: "The mill yard" }] };
  m.data.start.node = "mill-yard";
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  const p = prepareModule(Buffer.from(await writeModuleZip(m)), { readZip: readModuleZip });
  const r = await p;
  assert.ok(r.ok, JSON.stringify(r.problems));
  return r;
}

test("a parked module map is folded on the table: replayed, exported whole, kept through a restart and made whole by an edition update", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-folded-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") }), moduleFiles = createModuleFiles({ dir });
  const journal = createJournal({ dir, log: () => {} });
  const saved = new Map(), save = (t) => saved.set(t.code, JSON.stringify(t));
  const make = () => createTables({ seed: () => 5, journal, save, load: () => [...saved.values()].map((x) => JSON.parse(x)), moduleFiles, moduleAssets: moduleAssets(() => assets) });
  let tables = make();
  const conn = () => { const c = { sent: [] }; c.session = tables.connect({ send: (m) => c.sent.push(JSON.parse(JSON.stringify(m))) }); c.say = (m) => c.session.receive(m); c.last = (t) => c.sent.filter((x) => x.t === t).at(-1); return c; };
  let dm = conn();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.last("welcome");
  const state = () => tables.get(code).state, parked = () => state().parked["flooded-mill/mill-yard"].map;
  const act = (action) => { const n = dm.sent.length; dm.say({ t: "act", action }); assert.equal(dm.sent.slice(n).find((x) => x.t === "error")?.error, undefined, action.type); };
  assert.equal(tables.addModule(code, token, await prepared(1), {}).status, 201);
  act({ type: "stage", begin: "flooded-mill" });
  const was = JSON.stringify(state().map);
  act({ type: "loadMap", node: "flooded-mill/cave" });
  assert.equal(parked().folded, true);
  assert.ok(JSON.stringify(parked()).length < was.length / 2);
  dm.say({ t: "export" });
  const out = dm.last("export").table.state.parked["flooded-mill/mill-yard"].map;
  assert.equal(JSON.stringify(out), was, "an export carries the whole map");
  act({ type: "goTo", node: "flooded-mill/mill-yard" });
  assert.equal(state().map.from, "flooded-mill/mill");
  act({ type: "goTo", node: "flooded-mill/cave" });
  // The journal holds the maps the table lent, so a replay comes out the same.
  await journal.idle();
  const files = (ext) => readdirSync(dir).filter((n) => n.startsWith(`${code}.journal.`) && n.endsWith(ext)).sort();
  const read = (n) => readFileSync(join(dir, n), "utf8");
  const r = replayGame(JSON.parse(read(files(".snapshot.json")[0])), files(".jsonl").map((name) => ({ name, text: read(name), loadSnapshot: (x) => JSON.parse(read(x)) })));
  assert.equal(r.ok, true, JSON.stringify(r.diverged));
  // A restart, then edition 2: the place is whole again and still there.
  tables = make();
  dm = conn();
  dm.say({ t: "resume", code, token });
  assert.equal(parked().folded, true);
  assert.equal(tables.addModule(code, token, await prepared(2), {}).status, 201);
  assert.equal(JSON.stringify(parked()), was);
  act({ type: "goTo", node: "flooded-mill/mill-yard" });
});
