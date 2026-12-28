// The atlas in a module (docs/specs/adventure-module.md, stage A11; docs/specs/travel.md, "Adventure modules"): a module's `world` is linted with the
// module's own maps and pictures, joins the table's atlas under the module's alias beside the table's own world pack and every other module's, a link
// that names a place at both ends is a route between two modules, a module's map in play is its place, and no player is sent a place the party has
// not been to. Two modules of our own: the example's mill with a world, and a copy of it as the chapel downriver.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { atlasFor, atlasJoin, fillStage, linkRoutes, lintAdventure, moduleRecord, moduleWorld, readAdventureJson, rewriteAssets, startAdventure } from "../src/adventure.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { gridOf } from "../src/grid.js";
import { migrate } from "../src/migrate.js";
import { foldParked, PREPARED, unfold } from "../src/places.js";
import { fillMap, indexOf, indexProblem, loadWorld, nodeMapOf, storedWorld, worldFile } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const DM = { role: "dm", userId: "dm" }, TABLE = { ...DM, server: true };
const HASH = "a".repeat(64), HASH2 = "b".repeat(64);
const world = () => ({ format: "hextable-world", v: 1, world: { id: "riverlands", name: "The riverlands", version: 1, root: "riverlands" },
  nodes: [
    { id: "riverlands", kind: "nav", scale: "region", name: "The riverlands", image: "a-gate", size: [400, 300], miles: 10,
      pins: [{ id: "p-mill", at: [40, 60], name: "The mill", to: "mill-yard" }, { id: "p-cave", at: [300, 200], name: "Smugglers' cave", to: "smugglers-cave" }] },
    { id: "mill-yard", kind: "map", parent: "riverlands", map: "mill", name: "The mill yard" },
    { id: "smugglers-cave", kind: "scene", parent: "riverlands", name: "The smugglers' cave" },
  ],
  routes: [{ id: "cart-track", from: "mill-yard", to: "smugglers-cave", mode: "foot", miles: 2, encounters: { table: "track", every: 60, roll: "engine" } }],
  tables: [{ id: "track", name: "On the track", die: "1d6", rows: [{ range: [1, 5] }, { range: [6, 6], text: "Wolves.", foes: [{ monster: "wolf", count: 2 }] }] }],
});
function mill(f = () => {}) {
  const { manifest, data } = readAdventureJson(FIXTURE).unpacked;
  data.world = world();
  data.start.node = "mill-yard";
  data.links = [{ to: "drowned-chapel", text: "The ledger names the chapel downriver.", from: "mill-yard", node: "chapel-steps", miles: 6, back: true, name: "The river path" }];
  const u = { manifest, data, found: ["a-gate", "a-oswin"] };
  f(u.data, u.manifest);
  return u;
}
function chapel(f = () => {}) {
  const { manifest, data } = readAdventureJson(FIXTURE).unpacked;
  Object.assign(manifest.module, { id: "drowned-chapel", title: "The Drowned Chapel" });
  data.links = [];
  data.world = { format: "hextable-world", v: 1, world: { id: "chapel", name: "The chapel grounds", version: 1, root: "chapel-steps" }, nodes: [{ id: "chapel-steps", kind: "map", map: "mill", name: "The chapel steps" }] };
  const u = { manifest, data, found: ["a-gate", "a-oswin"] };
  f(u.data, u.manifest);
  return u;
}
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const no = (s, a, ctx = DM) => { const was = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false, `${a.type} should be refused`); assert.equal(JSON.stringify(s), was, "a refused action changes nothing"); return r.error; };
const lint = (u, opts = {}) => lintAdventure(u, { found: u.found, atlas: true, ...opts });
// The table's side, as the server does it: its copies of the modules, the join, and the fill.
const copy = (u) => ({ manifest: u.manifest, data: rewriteAssets(u.data, { "a-gate": "tablefile-gate-0001", "a-oswin": "tablefile-oswin-001" }).data });
function table(f) {
  const mods = { "flooded-mill": copy(mill(f)) };
  const s = startAdventure(mill(f), 3, { hash: HASH, atlas: true, assets: { "a-gate": "tablefile-gate-0001", "a-oswin": "tablefile-oswin-001" } });
  const ctx = () => ({ ...DM, nodeMap: (id) => nodeMapOf(s, id, atlasFor(null, mods, s.campaign)) });
  const act = (a) => apply(s, fillStage(s, mods, fillMap(s, a, atlasFor(null, mods, s.campaign, { prepared: a.type === "resetPlace" || a.stale === "reset" }))), ctx());
  const add = (alias, u, hash) => { ok(s, { type: "campaign", add: moduleRecord(alias, u, hash) }, TABLE); mods[alias] = copy(u); return ok(s, atlasJoin(alias, mods, s.campaign), TABLE); };
  return { s, mods, act, add, must: (a) => { const r = act(a); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; } };
}

test("a module's world lints with the module's maps and pictures, and is named where no atlas will join it", () => {
  const r = lint(mill());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.unsupported, []);
  assert.ok(!r.unused.includes("a-gate"), "the picture of its navigation map is used");
  const solo = lintAdventure(mill(), { found: ["a-gate", "a-oswin"] });
  assert.ok(solo.ok);
  assert.deepEqual(solo.unsupported.map((x) => x.section), ["world"]);
  assert.match(solo.unsupported[0].sentence, /solo game is not given it yet/);
});

test("a world that refers to a map its module lacks is refused, and so is what a module's world may not hold", () => {
  const first = (f) => { const r = lint(mill(f)); assert.equal(r.ok, false); return r.problems.join(" | "); };
  assert.match(first((d) => { d.world.nodes[1].map = "keep"; }), /world: Place "mill-yard" names a battle map the module does not have: "keep"\./);
  assert.match(first((d) => { d.world.maps = { mill: structuredClone(d.maps.mill) }; }), /world: A world inside a module has no "maps" of its own: its battle maps are the module's\./);
  assert.match(first((d) => { d.world.assets = { a1: { kind: "image", data: "AAAA" } }; }), /has no "assets" of its own: its pictures are the module's/);
  assert.match(first((d) => { d.world.nodes[0].image = "a-nowhere"; }), /world: Place "riverlands" names a picture the module does not have: "a-nowhere"\./);
  assert.match(first((d) => { d.world.nodes.push({ id: "mill-again", kind: "map", parent: "riverlands", map: "mill" }); }), /Places "mill-yard" and "mill-again" both show the map "mill": in a module each map is one place\./);
  assert.match(first((d) => { d.world.nodes[0].pins[0].to = "nowhere"; }), /leads to a place that is not in the module: "nowhere"/);
  assert.match(first((d) => { d.world.tables[0].rows[1].foes[0].monster = "no-such-beast"; }), /names a monster that is not in the game's content/);
  assert.match(first((d) => { d.world = []; }), /world: must be an object\./);
  // The start and the links.
  assert.match(first((d) => { d.start.node = "smugglers-cave"; }), /start\/node: the place "smugglers-cave" does not show the start map "mill"/);
  assert.match(first((d) => { d.start.node = "nowhere"; }), /start\/node: the place "nowhere" is not in this module's world\./);
  assert.match(first((d) => { delete d.world; d.links = []; }), /start\/node: the module has no world for it to be a place of\./);
  assert.match(first((d) => { delete d.links[0].node; }), /links\/0: a link between places names both/);
  assert.match(first((d) => { d.links[0].from = "nowhere"; }), /links\/0\/from: the place "nowhere" is not in this module's world\./);
  assert.match(first((d) => { delete d.links[0].miles; delete d.links[0].name; }), /links\/0: the route gives no miles, hours or minutes/);
  assert.match(first((d) => { d.links[0].mode = "cannon"; }), /links\/0: Route "The river path" has mode "cannon"/);
  assert.match(first((d) => { d.links = [{ to: "drowned-chapel", text: "Words.", miles: 3 }]; }), /links\/0: "miles" is for a link between two places/);
  // A link that is only words is as it was.
  assert.deepEqual(lint(mill((d) => { d.links = [{ to: "drowned-chapel", text: "Words." }]; })).problems, []);
});

test("a module's world joins the atlas under its alias, and its start map in play is its place", () => {
  const { s } = table();
  assert.deepEqual(Object.keys(s.world.nodes), ["flooded-mill/riverlands", "flooded-mill/mill-yard", "flooded-mill/smugglers-cave"]);
  const top = s.world.nodes["flooded-mill/riverlands"], yard = s.world.nodes["flooded-mill/mill-yard"];
  assert.deepEqual(top.pins.map((p) => [p.id, p.to]), [["flooded-mill/p-mill", "flooded-mill/mill-yard"], ["flooded-mill/p-cave", "flooded-mill/smugglers-cave"]]);
  assert.equal(top.image, "tablefile-gate-0001", "its picture is the table's file");
  assert.deepEqual([yard.parent, yard.map, yard.kind], ["flooded-mill/riverlands", "flooded-mill/mill", "map"]);
  assert.deepEqual(s.world.routes.map((r) => [r.id, r.from, r.to, r.encounters.table]), [["flooded-mill/cart-track", "flooded-mill/mill-yard", "flooded-mill/smugglers-cave", "flooded-mill/track"]]);
  assert.deepEqual(s.world.tables.map((t) => t.id), ["flooded-mill/track"]);
  assert.deepEqual(s.world.atlases, { "flooded-mill": { id: "riverlands", name: "The riverlands", version: 1, hash: HASH, root: "flooded-mill/riverlands" } });
  assert.equal(s.world.id, null, "the table has no world pack of its own");
  // Begin took the party to the start map, which is the place `start.node` names.
  assert.equal(s.map.from, "flooded-mill/mill");
  assert.equal(s.place, "flooded-mill/mill-yard");
  assert.equal(Object.keys(s.parked ?? {}).length, 0);
  // The start is as a Begin gives it: the dark cellar, the rats.
  assert.equal(s.map.levels.find((l) => l.id === "cellar").light, "dark");
  assert.ok(Object.values(s.entities).some((e) => e.enc === "flooded-mill/cellar-rats"));
});

test("two modules with atlases join one table's atlas, and a link is a route that takes the party from one to the other and back", () => {
  const t = table(), { s } = t;
  const mine = () => JSON.stringify(Object.entries(s.world.nodes).filter(([id]) => id.startsWith("flooded-mill/"))), before = mine();
  const r = t.add("drowned-chapel", chapel(), HASH2);
  assert.match(r.events.find((e) => e.type === "worldLoaded").text, /The chapel grounds, the atlas of The Drowned Chapel, joined the atlas of this table: 1 place, 0 routes, 0 encounter tables\. 1 route joins the modules of this campaign\./);
  assert.equal(mine(), before, "the first module's places are exactly as they were");
  assert.deepEqual(Object.keys(s.world.nodes).map((id) => id.split("/")[0]), ["flooded-mill", "flooded-mill", "flooded-mill", "drowned-chapel"]);
  assert.ok(s.world.nodes["drowned-chapel/chapel-steps"]);
  assert.deepEqual(Object.keys(s.world.atlases), ["flooded-mill", "drowned-chapel"]);
  const link = s.world.routes.find((x) => x.link);
  assert.deepEqual(link, { id: "flooded-mill/link-1", from: "flooded-mill/mill-yard", to: "drowned-chapel/chapel-steps", mode: "foot", name: "The river path", miles: 6, back: { node: "flooded-mill/mill-yard" }, link: true });
  // The way there.
  t.must({ type: "journey", route: "flooded-mill/link-1" });
  t.must({ type: "journeyEnd", arrive: "now" });
  assert.equal(s.place, "drowned-chapel/chapel-steps");
  assert.equal(s.map.from, "drowned-chapel/mill", "the map of a module's place is that module's map");
  assert.ok(s.parked["flooded-mill/mill-yard"], "the mill is kept as the party left it");
  assert.ok(Object.values(s.parked["flooded-mill/mill-yard"].entities).some((e) => e.enc === "flooded-mill/cellar-rats"), "with the rats");
  const c = s.campaign.modules["drowned-chapel"];
  assert.deepEqual([s.campaign.current, c.status, c.entered], ["drowned-chapel", "begun", ["mill"]]);
  assert.ok(Object.values(s.entities).filter((e) => e.side === "party").length >= 4);
  // A Begin of the mill would start it again beside the one the atlas keeps: the table refuses to fill it.
  assert.throws(() => fillStage(s, t.mods, { type: "stage", begin: "flooded-mill" }), /The mill yard is kept in the atlas as the party left it\. Go there from the atlas/);
  // And back, to the mill as it was left.
  t.must({ type: "journey", route: "flooded-mill/link-1", dir: "back" });
  t.must({ type: "journeyEnd", arrive: "now" });
  assert.equal(s.place, "flooded-mill/mill-yard");
  assert.equal(s.campaign.current, "flooded-mill");
  assert.ok(Object.values(s.entities).some((e) => e.enc === "flooded-mill/cellar-rats"));
  assert.ok(s.parked["drowned-chapel/chapel-steps"]);
});

test("the party goes into a module's places from the atlas, and a place put back is as the module prepared it", () => {
  const t = table(), { s } = t;
  t.add("drowned-chapel", chapel(), HASH2);
  // A client's own map is never played where the module has one.
  t.must({ type: "loadMap", node: "drowned-chapel/chapel-steps", map: { format: 2, id: "forged" } });
  assert.equal(s.map.id, "mill");
  assert.equal(s.map.from, "drowned-chapel/mill");
  assert.equal(s.map.levels.find((l) => l.id === "cellar").light, "dark", "its start light, the first time");
  t.must({ type: "loadMap", node: "flooded-mill/riverlands" });
  assert.ok(s.map.holding);
  t.must({ type: "enter", pin: "flooded-mill/p-mill" });
  assert.equal(s.place, "flooded-mill/mill-yard");
  t.must({ type: "resetPlace", node: "drowned-chapel/chapel-steps" });
  assert.equal(s.parked["drowned-chapel/chapel-steps"].map.from, "drowned-chapel/mill");
});

test("a world pack of the table's own and the modules' worlds leave each other alone", () => {
  const t = table(), { s } = t;
  const pack = loadWorld(riverPack());
  assert.ok(pack.ok, JSON.stringify(pack.problems));
  const stored = storedWorld(pack.pack, {});
  ok(s, { type: "loadMap", node: "flooded-mill/smugglers-cave" });            // nobody is in a fight or on a battle map of the pack
  const mine = JSON.stringify(Object.entries(s.world.nodes).filter(([id]) => id.startsWith("flooded-mill/")));
  const r = ok(s, { type: "worldIndex", index: indexOf(stored, pack.hash) }, TABLE);
  assert.ok(!r.events.find((e) => e.type === "worldLoaded").gone.length);
  assert.equal(s.world.id, "river-country");
  assert.equal(JSON.stringify(Object.entries(s.world.nodes).filter(([id]) => id.startsWith("flooded-mill/"))), mine, "the module's places are as they were");
  assert.ok(s.world.nodes.keep && s.world.routes.some((x) => x.id === "road") && s.world.routes.some((x) => x.id === "flooded-mill/cart-track"));
  assert.ok(s.world.tables.some((x) => x.id === "flooded-mill/track") && s.world.atlases["flooded-mill"]);
  // A second module joins: the pack's places and the first module's stay.
  const packs = JSON.stringify(Object.entries(s.world.nodes).filter(([id]) => !id.startsWith("drowned-chapel/")));
  t.add("drowned-chapel", chapel(), HASH2);
  assert.equal(JSON.stringify(Object.entries(s.world.nodes).filter(([id]) => !id.startsWith("drowned-chapel/"))), packs);
  assert.deepEqual([s.world.id, s.world.root], ["river-country", "continent"]);
  assert.ok(s.world.routes.some((x) => x.id === "road") && s.world.routes.some((x) => x.link));
  // The fill gives the pack's maps and the modules' from one atlas.
  const atlas = atlasFor(stored, t.mods, s.campaign);
  assert.equal(fillMap(s, { type: "loadMap", node: "keep" }, atlas).map.id, stored.maps["keep-map"].id);
  assert.equal(fillMap(s, { type: "loadMap", node: "drowned-chapel/chapel-steps" }, atlas).map.id, "mill");
});

test("Save the atlas writes the table's own world and leaves the modules' places out, saying so", () => {
  const t = table(), { s } = t;
  // An atlas that is only a module's has nothing of the table's to save.
  assert.deepEqual(worldFile(s, null, {}), { ok: false, problems: ["The atlas of this table is its modules' own: there is nothing of the table's to save."] });
  const pack = loadWorld(riverPack());
  const stored = storedWorld(pack.pack, {}), record = { data: stored, assets: Object.fromEntries(Object.keys(pack.pack.assets).map((k) => [k, { id: k }])) };
  const files = Object.fromEntries(Object.entries(pack.pack.assets).map(([k, a]) => [k, { data: a.data }]));
  ok(s, { type: "loadMap", node: "flooded-mill/smugglers-cave" });
  ok(s, { type: "worldIndex", index: indexOf(stored, pack.hash) }, TABLE);
  t.add("drowned-chapel", chapel(), HASH2);
  // The DM draws a pin of the table's own map that leads into a module, and a route from that pin.
  ok(s, { type: "atlasEdit", op: "pin", do: "add", node: "port", at: [100, 100], name: "The mill road", to: "flooded-mill/mill-yard" });
  const pin = s.world.nodes.port.pins.find((p) => p.name === "The mill road").id;
  ok(s, { type: "atlasEdit", op: "route", do: "add", name: "Along the quay", from: { node: "port", pin }, to: { node: "port", pin: "p-tavern" }, mode: "foot", minutes: 10 });
  const file = worldFile(s, record, files);
  assert.ok(file.ok, JSON.stringify(file.problems));
  assert.deepEqual(file.left, [
    "The 3 places of The riverlands, with their routes and encounter tables, are an adventure module's own, and are left out.",
    "The place of The chapel grounds, with its routes and encounter tables, is an adventure module's own, and is left out.",
    "The mill road of The port city leads to a place of an adventure module, and is left out.",
    "Along the quay goes to a place that is left out, and is left out too.",
  ]);
  assert.ok(!JSON.stringify(file.pack).includes("flooded-mill") && !JSON.stringify(file.pack).includes("drowned-chapel"));
  assert.deepEqual(file.pack.nodes.map((n) => n.id).sort(), pack.pack.nodes.map((n) => n.id).sort());
  assert.deepEqual(file.pack.routes.map((r) => r.id).sort(), pack.pack.routes.map((r) => r.id).sort());
  assert.deepEqual(file.pack.tables.map((x) => x.id), pack.pack.tables.map((x) => x.id));
  assert.ok(loadWorld(file.pack).ok, "and it is a pack any table takes");
});

test("a new edition of a module's world takes the place of the old: a place the party is kept at stays, marked gone", () => {
  const t = table(), { s } = t;
  t.add("drowned-chapel", chapel(), HASH2);
  t.must({ type: "loadMap", node: "drowned-chapel/chapel-steps" });
  const next = mill((d) => { d.world.nodes[1].id = "mill-court"; d.world.nodes[0].pins[0].to = "mill-court"; d.world.routes = []; d.world.tables = []; d.start.node = "mill-court"; d.links[0].from = "mill-court"; });
  assert.deepEqual(lint(next).problems, []);
  t.mods["flooded-mill"] = copy(next);
  const r = ok(s, atlasJoin("flooded-mill", t.mods, s.campaign), TABLE);
  assert.deepEqual(r.events.find((e) => e.type === "worldLoaded").gone, ["flooded-mill/mill-yard"]);
  assert.equal(s.world.nodes["flooded-mill/mill-yard"].gone, true);
  assert.ok(s.world.nodes["flooded-mill/mill-court"] && s.world.nodes["drowned-chapel/chapel-steps"]);
  assert.deepEqual(s.world.routes.map((x) => [x.id, x.from]), [["flooded-mill/link-1", "flooded-mill/mill-court"]]);
  assert.deepEqual(s.world.tables, []);
  // What the DM drew on a module's map: a pin, and a route from it to one of the module's own pins. An edition without that pin takes the route with it.
  ok(s, { type: "atlasEdit", op: "pin", do: "add", node: "flooded-mill/riverlands", at: [200, 100], name: "A hut" });
  const hut = s.world.nodes["flooded-mill/riverlands"].pins.find((p) => p.name === "A hut").id;
  ok(s, { type: "atlasEdit", op: "route", do: "add", name: "The hut path", from: { node: "flooded-mill/riverlands", pin: hut }, to: { node: "flooded-mill/riverlands", pin: "flooded-mill/p-cave" }, mode: "foot", minutes: 30 });
  assert.ok(s.world.routes.some((x) => x.name === "The hut path"));
  t.mods["flooded-mill"] = copy(mill((d) => { d.world.nodes[1].id = "mill-court"; d.world.nodes[0].pins = [{ ...d.world.nodes[0].pins[0], to: "mill-court" }]; d.world.routes = []; d.world.tables = []; d.start.node = "mill-court"; d.links[0].from = "mill-court"; }));
  const again = ok(s, atlasJoin("flooded-mill", t.mods, s.campaign), TABLE);
  assert.match(again.events.find((e) => e.type === "worldLoaded").text, /1 route that ended at a place, a pin or an entry it no longer has is gone\./);
  assert.ok(!s.world.routes.some((x) => x.name === "The hut path"), "no route is left pointing at a pin that is gone");
  assert.ok(s.world.nodes["flooded-mill/riverlands"].pins.some((p) => p.id === hut), "the DM's own pin is kept");
  assert.deepEqual(s.world.routes.map((x) => x.id), ["flooded-mill/link-1"]);
  // A link of a module whose file the table has lost for now is not taken away when another module joins; one at the joining module's own end is worked out again.
  const { "flooded-mill": _lost, ...without } = t.mods;
  ok(s, atlasJoin("drowned-chapel", without, s.campaign), TABLE);
  assert.deepEqual(s.world.routes.map((x) => x.id), [], "the chapel is at its far end, and the mill's file is not there to say so");
  ok(s, atlasJoin("flooded-mill", t.mods, s.campaign), TABLE);
  assert.deepEqual(s.world.routes.map((x) => x.id), ["flooded-mill/link-1"], "the file is back, and so is the route");
  // A module with no world any more: its places leave, but for the one kept.
  t.mods["flooded-mill"] = copy(mill((d) => { delete d.world; delete d.start.node; d.links = []; }));
  ok(s, atlasJoin("flooded-mill", t.mods, s.campaign), TABLE);
  assert.deepEqual(Object.keys(s.world.nodes).filter((id) => id.startsWith("flooded-mill/")), ["flooded-mill/mill-yard"]);
  assert.deepEqual(Object.keys(s.world.atlases), ["drowned-chapel"]);
  assert.deepEqual(s.world.routes, []);
});

test("the engine takes a module's world only as the table makes it", () => {
  const t = table(), { s } = t;
  const join = atlasJoin("flooded-mill", t.mods, s.campaign);
  assert.match(no(s, { ...join, module: "no-such-module" }, TABLE), /No such module in this campaign\./);
  assert.match(no(s, join, { role: "player", userId: "pat" }), /Only the DM can load a world\./);
  assert.match(no(s, { ...join, links: undefined }, TABLE), /The routes between modules come with the action/);
  const plain = structuredClone(join);
  plain.index.nodes.keep = { id: "keep", kind: "scene", name: "A keep" };
  assert.match(no(s, plain, TABLE), /Place "keep" of the index is not a place\./);
  assert.equal(indexProblem(join.index, { alias: "flooded-mill" }), null);
  assert.match(indexProblem(join.index, { alias: "drowned-chapel" }), /is not a place|is not under/);
  assert.match(indexProblem(join.index), /is not a place/, "and a world pack's index holds no module's ids");
  const forged = { ...join, links: [{ id: "link-9", from: "flooded-mill/mill-yard", to: "flooded-mill/smugglers-cave", mode: "foot", miles: 1, link: true }] };
  assert.match(no(s, forged, TABLE), /A route between modules is not one the table makes\./);
  const astray = { ...join, links: [{ id: "flooded-mill/link-1", from: "flooded-mill/mill-yard", to: "drowned-chapel/chapel-steps", mode: "foot", miles: 1, link: true }] };
  assert.match(no(s, astray, TABLE), /a place that is not in this world/);
  // A link whose module is not in the campaign, or whose place the other lacks, is no route.
  assert.deepEqual(linkRoutes(t.mods, s.campaign), []);
  assert.equal(moduleWorld("x", { data: {} }), null);
});

test("a player is sent nothing of a module's places the party has not been to", () => {
  const t = table(), { s } = t;
  t.add("drowned-chapel", chapel(), HASH2);
  const seen = JSON.stringify(view(s, { role: "player", userId: "pat" }));
  for (const word of ["smugglers", "Smugglers", "chapel-steps", "chapel steps", "cart-track", "river path", "On the track", "flooded-mill/", "drowned-chapel/"]) assert.ok(!seen.includes(word), word);
  assert.ok(JSON.stringify(view(s, DM)).includes("Smugglers' cave"));
});

test("a game with no module's world is as it was", () => {
  const s = newGame(3);
  ok(s, { type: "advanceTime", minutes: 10 });
  assert.equal(s.world ?? null, null);
  assert.equal(s.place ?? null, null);
  assert.deepEqual(atlasFor(null, {}, s.campaign), null);
  const plain = startAdventure(mill(), 3, { hash: HASH });
  assert.equal(plain.world ?? null, null, "a game that is not given the atlas does not join it");
  assert.equal(plain.place ?? null, null);
});

// DEBT T465 (1): a parked module map is kept as the table's changes to the module's map.
const YARD = "flooded-mill/mill-yard";
const lent = (t) => (id) => nodeMapOf(t.s, id, atlasFor(null, t.mods, t.s.campaign));
function left(how = () => {}) {
  const t = table();
  t.add("drowned-chapel", chapel(), HASH2);
  how(t);
  const was = JSON.stringify(t.s.map);
  t.must({ type: "loadMap", node: "drowned-chapel/chapel-steps" });
  return { ...t, was, base: () => lent(t)(`${PREPARED}flooded-mill/mill`) };
}

test("a parked module map is kept as the table's changes, and comes back exactly as it was left", () => {
  const t = left(({ s }) => { s.map.regions[0].revealed = !s.map.regions[0].revealed; });
  const map = t.s.parked[YARD].map;
  assert.deepEqual([map.folded, map.from, map.name, map.edition, map.levels], [true, "flooded-mill/mill", JSON.parse(t.was).name, 1, []]);
  assert.ok(JSON.stringify(map).length < t.was.length / 2);
  assert.equal(JSON.stringify(unfold(map, t.base())), t.was);
  assert.equal(t.base().from, undefined, "what is lent is the module's own, without the table's changes");
  assert.ok(!JSON.stringify(view(t.s, { role: "player", userId: "pat" })).includes("folded"), "a player is sent nothing of it");
  // The place cap and the party's way back are as for a whole map.
  t.must({ type: "goTo", node: YARD });
  assert.deepEqual(t.s.map.levels.map((l) => Object.keys(l.tiles).length), JSON.parse(t.was).levels.map((l) => Object.keys(l.tiles).length));
  assert.equal(t.s.map.regions[0].revealed, JSON.parse(t.was).regions[0].revealed);
  assert.equal(t.s.parked["drowned-chapel/chapel-steps"].map.folded, true);
});

test("a module whose file is not at hand does not lose the place", () => {
  // Lost before the party leaves: the whole map is kept.
  const whole = table();
  whole.add("drowned-chapel", chapel(), HASH2);
  delete whole.mods["flooded-mill"];
  whole.must({ type: "loadMap", node: "drowned-chapel/chapel-steps" });
  assert.ok(whole.s.parked[YARD].map.levels.length > 0 && !whole.s.parked[YARD].map.folded);
  // Lost after: the changes stay, going there is refused and changes nothing, and the file back is the map back.
  const t = left(), mine = t.mods["flooded-mill"];
  delete t.mods["flooded-mill"];
  const was = JSON.stringify(t.s), r = t.act({ type: "goTo", node: YARD });
  assert.equal(r.ok, false);
  assert.match(r.error, /add the module again first/);
  assert.equal(JSON.stringify(t.s), was);
  // A saved game keeps the folded map as it is through migrate().
  const saved = migrate(structuredClone({ ...t.s, version: 39 }));
  assert.deepEqual(saved.parked[YARD].map, t.s.parked[YARD].map);
  t.mods["flooded-mill"] = mine;
  t.must({ type: "goTo", node: YARD });
});

test("a saved game with a whole parked map still loads, and is folded when the party next travels", () => {
  const t = left();
  t.s.parked[YARD].map = unfold(t.s.parked[YARD].map, t.base());
  t.s.version = 39;
  migrate(t.s);
  assert.ok(t.s.parked[YARD].map.levels.length > 0 && !t.s.parked[YARD].map.folded, "loaded whole, as saved");
  t.must({ type: "loadMap", node: "flooded-mill/smugglers-cave" });
  assert.equal(t.s.parked[YARD].map.folded, true);
});

test("a map something is read from or changed on while it lies there is kept whole", () => {
  const t = left(), map = unfold(t.s.parked[YARD].map, t.base());
  for (const [what, hold] of [["a lasting effect", (rec) => { rec.effects = [{ id: "fx1", parts: [] }]; }], ["a portal", (rec) => { rec.map.objects[0].portal = { fx: "fx1" }; }]]) {
    const s = structuredClone(t.s);
    s.parked[YARD].map = structuredClone(map);
    hold(s.parked[YARD]);
    foldParked(s, () => t.base());
    assert.ok(!s.parked[YARD].map.folded, what);
  }
});

test("an edition update makes the folded places whole first, and is refused without the old edition's maps", () => {
  const t = left(), update = { type: "campaign", update: { ...moduleRecord("flooded-mill", mill((_d, m) => { m.module.version = 2; }), "c".repeat(64)) } };
  assert.match(no(t.s, update, TABLE), /add that edition again first/);
  ok(t.s, update, { ...TABLE, nodeMap: lent(t) });
  assert.equal(JSON.stringify(t.s.parked[YARD].map), t.was);
});

test("what a Begin kept of a map is let go once the atlas keeps the place", () => {
  const t = table(), { s } = t;
  s.campaign.modules["flooded-mill"].delta.maps.mill = { edition: 1, ops: [] };
  t.add("drowned-chapel", chapel(), HASH2);
  assert.ok(s.campaign.modules["flooded-mill"].delta.maps.mill, "kept while the map is in play");
  t.must({ type: "loadMap", node: "drowned-chapel/chapel-steps" });
  assert.deepEqual(s.campaign.modules["flooded-mill"].delta.maps, {});
});

// A mill with a permanent circle beside the party's first start, the party gone on to the chapel, and the wizard able to come back by spell.
function circled() {
  const t = table((d) => {
    const m = d.maps.mill, at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: at.level ?? m.levels[0].id, state: "inscribed" });
    m.entries = [...(m.entries ?? []), { id: "circle", name: "The circle", kind: "circle", object: "ring" }];
    m.starts.push({ ...at, entry: "circle" });
  });
  // A module's map may give a circle no sigil (the map linter refuses one), so the test writes it on the atlas's own entry.
  t.s.world.nodes[YARD].entries.find((en) => en.id === "circle").sigil = "Sun over wave";
  t.add("drowned-chapel", chapel(), HASH2);
  t.must({ type: "loadMap", node: "drowned-chapel/chapel-steps" });
  assert.equal(t.s.parked[YARD].map.folded, true, "a place with a circle is folded like any other");
  Object.assign(t.s.entities.wizard, { level: 9, slots: { 5: 2, 7: 2 }, slotsMax: { 5: 2, 7: 2 }, spells: ["teleport", "teleportation-circle"] });
  t.must({ type: "setting", key: "autoEngage", value: false });
  t.must({ type: "sigil", who: "wizard", node: YARD, entry: "circle" });
  return t;
}

test("a party Teleport into a folded place is lent its map and arrives", () => {
  const t = circled(), { s } = t;
  const r = t.must({ type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: YARD, entry: "circle", targets: Object.keys(s.entities).filter((id) => id !== "wizard" && s.entities[id].side === "party") });
  assert.equal(s.place, YARD, JSON.stringify(r.events.filter((e) => e.type === "manual")));
  assert.ok(s.map.levels.length > 0 && s.map.objects.some((o) => o.id === "ring"));
  assert.equal(s.parked["drowned-chapel/chapel-steps"].map.folded, true);
});

test("a step into a Teleportation Circle portal takes the party into a folded place", () => {
  const t = circled(), { s } = t;
  const at = s.entities.wizard.pos;
  const cell = gridOf(s.map).neighbors(at).find((h) => apply(structuredClone(s), { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: YARD, entry: "circle", at: { q: h.q, r: h.r } }, DM).ok
    && !Object.values(s.entities).some((e) => e.pos.q === h.q && e.pos.r === h.r));
  t.must({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: YARD, entry: "circle", at: { q: cell.q, r: cell.r } });
  const r = t.must({ type: "move", actor: "wizard", to: { q: cell.q, r: cell.r } });
  assert.equal(s.place, YARD, JSON.stringify(r.events.filter((e) => e.type === "manual")));
  assert.ok(s.entities.wizard && s.map.levels.length > 0);
});
