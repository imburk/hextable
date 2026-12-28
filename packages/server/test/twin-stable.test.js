// The DM's stable (#2280; docs/specs/adventure-module.md, Decision 3, "Build notes: A13"): twin worlds. A module's pregenerated heroes are the DM's until one is
// offered or given: both tables add a module with the same credits through the server's own path; the hidden world's holds one hero more. Players guess at the
// stable, the DM offers one hero and gives another, and every player must be sent the same bytes in both worlds. The guards: the module's copy goes to the DM
// alone, and the table fills a hero's sheet for the DM only (tables.js). Without either, this fails.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { lintAdventure, readAdventureJson } from "../../rules/src/adventure.js";
import { PREGEN_SHEETS } from "../../rules/src/content/index.js";
import { hashOf } from "../../rules/src/content/packs.js";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { twin } from "./twin.js";

const CANARY = "CANARY-stable-4d1a";
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tables = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-stable-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  return { moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) };
};
const hero = (cls, name) => ({ ...structuredClone(PREGEN_SHEETS[cls]), name });
function prepared(secret) {
  const r = readAdventureJson(readFileSync(new URL("../../rules/test/fixtures/adventure-flooded-mill.json", import.meta.url), "utf8"));
  assert.ok(r.ok, r.problems.join("; "));
  const { manifest, data } = r.unpacked;
  data.pregens = [{ id: "brannoch", sheet: hero("fighter", "Brannoch") }, { id: "isolt", sheet: hero("wizard", "Isolt") }];
  if (secret) data.pregens.push({ id: "turncoat", sheet: hero("rogue", `${CANARY}`) });
  const unpacked = { manifest, data, found: ["a-gate", "a-oswin"] };
  const lint = lintAdventure(unpacked, { found: unpacked.found });
  assert.deepEqual(lint.problems, []);
  return { unpacked, read: { found: [], pictures: {} }, lint, hash: `sha256:${hashOf(unpacked)}` };
}
const add = (secret) => (w) => {
  const r = w.tables.addModule(w.code, w.last("dm", "welcome").token, prepared(secret), {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
};

test("stable: players are sent nothing of a module's heroes until the DM offers or gives one, and then only that hero", () => {
  const seen = {};
  const guess = (id) => ({ type: "addCharacter", stable: `flooded-mill/${id}` });
  twin({
    players: ["Pat", "Sam"],
    tables,
    steps: [
      { by: "Pat", act: guess("turncoat") },                                   // a player cannot, and learns nothing of what is there: the same words
      { by: "Sam", act: guess("brannoch") },
      { by: "Sam", send: { t: "sync" } },
      { by: "dm", act: { ...guess("brannoch"), sheet: hero("rogue", "Forged by the client") } },
      { by: "dm", act: (w) => ({ ...guess("isolt"), user: w.ids.Sam, userName: "Sam" }) },
      { by: "Pat", act: (w) => ({ type: "claim", entity: Object.values(w.state.entities).find((e) => e.name === "Brannoch").id, user: w.ids.Pat, userName: "Pat" }) },
      { by: "dm", send: { t: "undo" } },
      { by: "dm", send: { t: "redo" } },
      { by: "dm", act: { type: "retire", module: "flooded-mill" } },
      { by: "dm", act: guess("brannoch"), allowError: true },                  // retired: no stable
      { by: "Pat", act: guess("turncoat") },
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { if (w.variant === "hidden") { seen.dm = JSON.stringify(w.raw.dm); seen.state = w.state; } },
    ],
  }, { hide: add(true), plain: add(false) });
  assert.ok(seen.dm.includes(CANARY), "the hidden world's DM was sent the module with its third hero");
  const names = Object.values(seen.state.entities).map((e) => e.name);
  assert.ok(names.includes("Brannoch") && names.includes("Isolt"), "the two heroes are in play, after the module was retired too");
  assert.ok(!names.includes("Forged by the client"), "the table filled the sheet from its own copy");
  assert.equal(Object.values(seen.state.entities).find((e) => e.name === "Isolt").ownerName, "Sam");
});
