// Adventure places (docs/specs/adventure-places.md, "Hidden information"; #2054): twin worlds.
// Both tables get the flooded mill through the server's own path, with the same title and credits. In the hidden world every handout has `at` and
// a `found` line holding a canary, the scene has `at` and lists a handout, a note is at a cell and there is a `route`; the plain world's module has
// none of them (its notes keep their regions, which they must). The party walks out of the marked yard and back, the DM shows the handout to one
// player, opens the scene, stages an encounter and edits an item: every player must be sent the same bytes in both worlds. The guard is that the
// module's copy goes to the DM alone and the state holds only its record: sent to a player, this fails.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { prepareModule } from "../src/tables.js";
import { twin } from "./twin.js";

const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const CANARY = "CANARY-2054";
const M = "flooded-mill";
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha = (b) => createHash("sha256").update(b).digest("hex");

async function prepared(change) {
  const m = assemble(FOLDER);
  change(m.data);
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  const p = await prepareModule(Buffer.from(await writeModuleZip(m)), { readZip: readModuleZip });
  assert.ok(p.ok, JSON.stringify(p.problems));
  return p;
}
const strip = (d) => {
  delete d.route;
  for (const h of d.handouts) { delete h.at; delete h.found; }
  for (const s of d.scenes) { delete s.at; delete s.handouts; }
};
const placed = (d) => {
  strip(d);
  for (const h of d.handouts) Object.assign(h, { at: { map: "mill", region: "cellar" }, found: `${CANARY} in the desk drawer` });
  d.scenes[0].at = { map: "mill", region: "yard" };
  d.scenes[0].handouts = [d.handouts[0].id];
  d.notes[1].at = { map: "mill", level: "ground", q: 5, r: 2 };
  d.route = [{ map: "mill", region: "loft" }, { map: "mill", region: "yard" }];
};

const hidden = await prepared(placed), plain = await prepared(strip);
const tables = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-places-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  return { moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) };
};
const add = (p) => (w) => {
  const r = w.tables.addModule(w.code, w.last("dm", "welcome").token, p, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
};
const copy = (w) => w.last("dm", "module").module.data;                          // the DM's copy of the module
const walk = (by, actor, q, r) => ({ by, act: { type: "move", actor, to: { q, r } } });
const at = (w, id) => `${w.state.entities[id].pos.q},${w.state.entities[id].pos.r}`;

test("places: a module whose handout, scene and note are placed is sent to players byte for byte as the same module without places", () => {
  const seen = { walked: [], dm: "", players: "", shown: null };
  const note = (w) => { seen.walked.push(at(w, "fighter")); };
  twin({
    players: ["Pat", "Sam"],
    tables,
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(w.state.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam" });
    },
    mask: (w) => copy(w).handouts.map((h) => h.asset).filter(Boolean),          // a picture's id is the table's own random one
    steps: [
      { by: "dm", act: { type: "stage", begin: M } },
      note,
      walk("Pat", "fighter", 1, 3),                                            // out of the yard
      note,
      walk("Pat", "fighter", 1, 1),                                            // into it
      note,
      walk("Pat", "fighter", 1, 3),                                            // and out again
      // The handout as the box makes it: title, text, picture and where it came from, and nothing of its place.
      { by: "dm", act: (w) => { const h = copy(w).handouts[0]; return { type: "handout", handout: { title: h.title, text: h.text, asset: h.asset, from: `${M}/${h.id}` } }; } },
      { by: "dm", act: (w) => ({ type: "showHandout", handout: w.state.handouts.find((x) => x.from === `${M}/ledger`).id, to: [w.ids.Pat] }) },
      { by: "dm", act: { type: "endScene" } },
      { by: "dm", act: (w) => { const s = copy(w).scenes[0]; return { type: "scene", scene: { title: s.title, open: true, from: `${M}/${s.id}` } }; } },
      { by: "dm", act: { type: "stage", encounter: `${M}/loft-goblins` } },
      { by: "dm", act: { type: "prep", module: M, item: "scenes/gate", set: { notes: "The DM's own words." } } },
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", send: { t: "sync" } },
      (w) => {
        if (w.variant !== "hidden") return;
        seen.dm = JSON.stringify(w.raw.dm);
        seen.players = JSON.stringify([w.raw.Pat, w.raw.Sam]);
        seen.shown = { handout: w.state.handouts.some((x) => x.from === `${M}/ledger`), scene: w.state.scene?.open, staged: Object.hasOwn(w.state.campaign.modules[M].staged, "loft-goblins") };
      },
    ],
  }, { hide: add(hidden), plain: add(plain) });
  // The hidden thing happened: the DM of the hidden world holds the places, the party walked, and the DM did each thing.
  assert.ok(seen.dm.includes(CANARY), "the DM of the hidden world was sent the found line");
  assert.ok(!seen.players.includes(CANARY), "no player was");
  assert.deepEqual(seen.walked.slice(-2), ["1,3", "1,1"], "the fighter left the yard and came back into it");
  assert.deepEqual(seen.shown, { handout: true, scene: true, staged: true });
});
