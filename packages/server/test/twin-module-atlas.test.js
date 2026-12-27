// The atlas in a module on the table server (#2222; docs/specs/adventure-module.md, stage A11; docs/specs/travel.md, "Adventure modules"): twin worlds.
// Both tables get the example module with a world, through the server's own path (`tables.addModule`): a region map with a pin to the mill, and the
// mill as a place. The hidden world's module has a place more that the party has not been to (a hideout), the pin that leads to it (first on the
// map, so that a pin numbered by its place in the pack would tell), a route to it and an encounter table, each with a canary in its name. The DM
// begins the module, takes the party up to the region map and back in by the pin; a player names the hidden pin by the DM's own id. Every player
// must be sent the same bytes in both worlds. The guard is that players are sent the places they know, renumbered (rules known.js and
// view-places.js), and never the index: with the hideout made known in the hidden world only, this fails (tried while writing it).
//
// The second test is not about hidden things: it drives one table, twice over, through the same path to show two modules' worlds in one atlas and
// the party taken from one to the other along a link, the maps filled by the server from its own copies of the modules.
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
const CANARY = "CANARY-2222";
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha = (b) => createHash("sha256").update(b).digest("hex");

async function prepare(change) {
  const m = assemble(FOLDER);
  change(m);
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  return prepareModule(Buffer.from(await writeModuleZip(m)), { readZip: readModuleZip });
}
async function prepared(change) {
  const p = await prepare(change);
  assert.ok(p.ok, JSON.stringify(p.problems));
  return p;
}
const world = (more) => ({ format: "hextable-world", v: 1, world: { id: "riverlands", name: "The riverlands", version: 1, root: "riverlands" },
  nodes: [
    { id: "riverlands", kind: "nav", scale: "region", name: "The riverlands", image: "a-ledger", size: [400, 300], miles: 10,
      pins: [...(more ? [{ id: "p-hideout", at: [300, 200], name: `${CANARY} pin`, to: "hideout" }] : []), { id: "p-mill", at: [40, 60], name: "The mill", to: "mill-yard" }] },
    ...(more ? [{ id: "hideout", kind: "scene", parent: "riverlands", name: `${CANARY} hideout` }] : []),
    { id: "mill-yard", kind: "map", parent: "riverlands", map: "mill", name: "The mill yard" },
  ],
  routes: more ? [{ id: "track", name: `${CANARY} track`, from: "mill-yard", to: "hideout", mode: "foot", miles: 2, encounters: { table: "on-the-track", every: 60, roll: "engine" } }] : [],
  tables: more ? [{ id: "on-the-track", name: `${CANARY} table`, die: "1d6", rows: [{ range: [1, 6], text: `${CANARY} wolves`, foes: [{ monster: "wolf", count: 2 }] }] }] : [],
});
const withWorld = (more) => (m) => { m.data.world = world(more); m.data.start.node = "mill-yard"; };

const hidden = await prepared(withWorld(true)), plain = await prepared(withWorld(false));
const tables = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-atlas-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  return { moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) };
};
const add = (p, alias) => (w) => {
  const r = w.tables.addModule(w.code, w.last("dm", "welcome").token, p, alias ? { alias } : {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
// The pictures' ids are made at random in each world: those a player may be sent (the region map, the gate scene, the miller's portrait).
const pictures = (w) => { const d = w.last("dm", "module").module.data; return [...new Set([d.world.nodes[0].image, ...d.scenes.map((x) => x.image), ...d.npcs.map((x) => x.portrait), ...d.handouts.map((x) => x.asset)].filter((x) => typeof x === "string"))]; };
const dm = (act) => ({ by: "dm", act });

test("a module's atlas: places the party has not been to, the pins and routes that lead to them and its encounter tables reach no player", () => {
  const seen = { dm: null, nodes: null, body: null };
  twin({
    players: ["Pat", "Sam"],
    tables,
    mask: pictures,
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(w.state.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam" });
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 2 } }, allowError: true },
      { by: "Sam", act: { type: "loadMap", node: "flooded-mill/hideout" } },                    // a player cannot, and is told the same of a place that is and one that is not
      dm({ type: "stage", begin: "flooded-mill" }),                                           // the start map in play is its place: the party is at the mill yard
      (w) => { assert.equal(w.t.state.place, "flooded-mill/mill-yard"); },
      { by: "Sam", send: { t: "sync" } },
      dm({ type: "endScene" }),
      dm({ type: "loadMap", node: "flooded-mill/riverlands" }),                                // up to the region map: the mill is kept as left
      (w) => { assert.ok(w.t.state.map.holding && w.t.state.parked["flooded-mill/mill-yard"]); },
      { by: "Pat", act: { type: "enter", pin: "flooded-mill/p-hideout" } },                     // the DM's own id of the hidden pin
      { by: "Pat", act: { type: "jump", pin: "flooded-mill/p-hideout" } },
      { by: "Sam", act: { type: "journey", route: "flooded-mill/track" } },
      dm({ type: "advanceTime", minutes: 10 }),
      dm({ type: "enter", pin: "flooded-mill/p-mill" }),
      (w) => { assert.equal(w.t.state.place, "flooded-mill/mill-yard"); },
      { by: "dm", send: { t: "undo" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { if (w.variant === "hidden") { seen.dm = JSON.stringify(w.raw.dm); seen.nodes = Object.keys(w.t.state.world.nodes); } },
    ],
  }, { hide: (w) => { seen.body = add(hidden)(w); }, plain: add(plain) });
  // The hidden thing happened: the hidden world's atlas holds the hideout, its DM was sent it, and the server said how many places joined.
  assert.deepEqual(seen.nodes, ["flooded-mill/riverlands", "flooded-mill/hideout", "flooded-mill/mill-yard"]);
  assert.ok(seen.dm.includes(`${CANARY} hideout`) && seen.dm.includes(`${CANARY} track`));
  assert.deepEqual(seen.body.atlas, { places: 3 });
  assert.deepEqual(seen.body.unsupported, [], "the atlas is joined here, so the report does not name it as left out");
});

test("two modules with atlases join one table's atlas, and a link route takes the party from one to the other; a world naming a map its module lacks is refused", async () => {
  const mill = await prepared((m) => {
    withWorld(false)(m);
    m.data.links = [{ to: "drowned-chapel", text: "The ledger names the chapel downriver.", from: "mill-yard", node: "chapel-steps", miles: 6, name: "The river path", back: true }];
  });
  const chapel = await prepared((m) => {
    Object.assign(m.manifest.module, { id: "drowned-chapel", title: "The Drowned Chapel" });
    m.data.links = [];
    m.data.world = { format: "hextable-world", v: 1, world: { id: "chapel", name: "The chapel grounds", version: 1, root: "chapel-steps" }, nodes: [{ id: "chapel-steps", kind: "map", map: "mill", name: "The chapel steps" }] };
  });
  const both = (w) => {
    add(mill)(w);
    w.act("dm", { type: "advanceTime", minutes: 5 });
    const body = add(chapel)(w);
    assert.deepEqual(body.atlas, { places: 1 });
    const ws = w.t.state.world;
    assert.deepEqual(Object.keys(ws.nodes), ["flooded-mill/riverlands", "flooded-mill/mill-yard", "drowned-chapel/chapel-steps"]);
    assert.deepEqual(Object.keys(ws.atlases), ["flooded-mill", "drowned-chapel"]);
    assert.deepEqual(ws.routes.map((r) => [r.id, r.from, r.to, r.link]), [["flooded-mill/link-1", "flooded-mill/mill-yard", "drowned-chapel/chapel-steps", true]]);
    // The atlas changed by a route that is not a step of the game: the step before it cannot be undone across it.
    assert.equal(w.last("dm", "undo")?.undo ?? 0, 0);
  };
  twin({
    players: ["Pat"],
    tables,
    mask: (w) => [w.t.state.world.nodes["flooded-mill/riverlands"].image],
    final: false,
    steps: [
      dm({ type: "loadMap", node: "flooded-mill/mill-yard" }),                                 // into the first module's place from the atlas: the server fills its map
      (w) => { assert.deepEqual([w.t.state.place, w.t.state.map.from, w.t.state.campaign.current], ["flooded-mill/mill-yard", "flooded-mill/mill", "flooded-mill"]); },
      dm({ type: "journey", route: "flooded-mill/link-1" }),
      dm({ type: "journeyEnd", arrive: "now" }),                                               // the far place's map is lent by the server from the other module
      (w) => {
        const s = w.t.state;
        assert.deepEqual([s.place, s.map.from, s.campaign.current, s.campaign.modules["drowned-chapel"].status], ["drowned-chapel/chapel-steps", "drowned-chapel/mill", "drowned-chapel", "begun"]);
        assert.ok(s.parked["flooded-mill/mill-yard"], "the mill is kept as it was left");
      },
      { ...dm({ type: "stage", begin: "flooded-mill" }), allowError: true },                   // refused: the mill is kept in the atlas
      (w) => { assert.match(w.last("dm", "error").error, /The mill yard is kept in the atlas as the party left it/); assert.equal(w.t.state.place, "drowned-chapel/chapel-steps"); },
      dm({ type: "journey", route: "flooded-mill/link-1", dir: "back" }),
      dm({ type: "journeyEnd", arrive: "now" }),
      (w) => { assert.equal(w.t.state.place, "flooded-mill/mill-yard"); },
    ],
  }, { hide: both, plain: both });
  const bad = await prepare((m) => { withWorld(false)(m); m.data.world.nodes[1].map = "keep"; m.data.start.node = "mill-yard"; });
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(" "), /world: Place "mill-yard" names a battle map the module does not have: "keep"\./);
});
