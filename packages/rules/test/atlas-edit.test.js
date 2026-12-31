// Travel W5b (docs/specs/travel.md, Decision 13; #2152): the atlas editor's engine side, `atlasEdit` (pins, routes, a navigation map from an uploaded picture, its scale), its limits and marks, what becomes of
// the DM's drawing when a world is loaded again, and the world file written from the pack and the index together.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { knownOf, playerPin, showPlace, showRoute } from "../src/known.js";
import { nodeIdFor, pinOf } from "../src/places.js";
import { newGame } from "../src/scenario.js";
import { playerView, viewEvents } from "../src/view.js";
import { fillMap, indexOf, indexProblem, lintRoute, loadWorld, storedWorld, worldFile } from "../src/worldpack.js";
import cave from "../src/content/maps/cave.js";
import { JPEG, PNG, riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error ?? r.problems?.join("; ")); return r; };
const json = (x) => JSON.stringify(x);
const IDS = { a1: "store-continent-0001", a2: "store-port-00000002" }, NEW = "store-uploaded-0003";
const FILES = { [IDS.a1]: { data: PNG, name: "Continent" }, [IDS.a2]: { data: JPEG }, [NEW]: { data: PNG, name: "The\u200b valley.png" } };
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
function loaded(pack = riverPack()) {
  const r = ok(loadWorld(pack)), data = storedWorld(r.pack, IDS);
  return { index: indexOf(data, r.hash), record: { data, assets: Object.fromEntries(Object.entries(IDS).map(([k, id]) => [k, { id }])) } };
}
// The party on the city plan, at the tavern's pin.
function table(pack) {
  const s = newGame(5), w = loaded(pack);
  ok(apply(s, { type: "worldIndex", index: w.index }, DM));
  ok(apply(s, { type: "loadMap", node: "port" }, DM));
  ok(apply(s, { type: "place", who: PARTY, node: "port", pin: "p-tavern" }, DM));
  return { s, w };
}
const edit = (s, a, ctx = DM) => apply(s, { type: "atlasEdit", ...a }, ctx);
const did = (s, a) => ok(edit(s, a)).events.find((e) => e.type === "atlasEdited");
function refused(s, a, words, ctx = DM) {
  const before = json(s), r = edit(s, a, ctx);
  assert.equal(r.ok, false, `${json(a)} should be refused`); assert.match(r.error, words); assert.match(r.error, /^[A-Z"].*[.)]$/);
  assert.equal(json(s), before, "a refused edit changes nothing");
}
const pins = (s, id = "port") => s.world.nodes[id].pins;
const pin = (s, id) => Object.values(s.world.nodes).flatMap((n) => n.pins ?? []).find((p) => p.id === id);
const route = (s, id) => s.world.routes.find((r) => r.id === id);
const SQUARE = { op: "pin", do: "add", node: "port", at: [1400, 1300], name: "The square" };

test("a pin dropped on the city plan is sent to no player until the DM shows it", () => {
  const { s } = table(), before = json(playerView(s, PAT));
  const e = did(s, { op: "pin", do: "add", node: "port", at: [350, 900], name: " The old mill " });
  assert.deepEqual(pins(s).at(-1), { id: "the-old-mill", at: [350, 900], name: "The old mill", added: true, edited: true, held: true });
  assert.deepEqual([e.op, e.do, e.node, e.pin, e.text], ["pin", "add", "port", "the-old-mill", "A pin was put on The port city: The old mill"]);
  assert.equal(json(playerView(s, PAT)), before, "a player's view is what it was");
  assert.deepEqual(viewEvents([e], s, PAT), []);
  refused(s, { op: "pin", do: "show", node: "port", pin: "the-old-mill" }, /^Only the DM/, PAT);
  assert.equal(did(s, { op: "pin", do: "show", node: "port", pin: "the-old-mill" }).text, "A pin of The port city was shown to the players: The old mill");
  refused(s, { op: "pin", do: "show", node: "port", pin: "the-old-mill" }, /The players know of The old mill already\./);
  const at = playerPin(s, "port", "the-old-mill"), sent = Object.values(playerView(s, PAT).atlas.nodes).flatMap((n) => n.pins ?? []).find((p) => p.id === at && p.name === "The old mill");
  assert.deepEqual(sent, { id: at, name: "The old mill", at: [350, 900] }, "shown: its name and where, and none of its marks");
});

test("a route between two pins takes its miles from the scale, and follows the scale and its pins; a jump takes its time", () => {
  const { s } = table();
  did(s, SQUARE); did(s, { op: "pin", do: "add", node: "port", at: [1100, 1800], name: "The quay" });
  // 900 pixels at 120 feet for each 100: 1,080 feet.
  const e = did(s, { op: "route", do: "add", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "the-quay" }, mode: "foot" });
  assert.equal(e.route, "a-tavern-the-quay");
  assert.deepEqual(route(s, e.route), { id: e.route, node: "port", from: "p-tavern", to: "the-quay", mode: "foot", miles: 0.2045, scaled: true, added: true, edited: true });
  did(s, { op: "pin", do: "change", node: "port", pin: "the-quay", at: [1100, 1350] }); assert.equal(route(s, e.route).miles, 0.1023);
  did(s, { op: "scale", node: "port", miles: 6, points: [[0, 0], [0, 300]] }); assert.deepEqual([s.world.nodes.port.miles, s.world.nodes.port.feet, s.world.nodes.port.edited], [2, undefined, true]);
  assert.equal(route(s, e.route).miles, 9);
  const clock = s.clock; ok(apply(s, { type: "jump", pin: "the-quay" }, DM)); assert.equal(s.clock - clock, 180, "9 miles at 3 miles an hour");
  // A distance or time of its own takes the place of the scale's; taken away again, the scale's is back.
  did(s, { op: "route", do: "change", route: e.route, minutes: 20, name: "The lane", road: true }); assert.deepEqual([route(s, e.route).miles, route(s, e.route).minutes, route(s, e.route).scaled], [undefined, 20, undefined]);
  did(s, { op: "scale", node: "port", feet: 120 }); assert.equal(route(s, e.route).miles, undefined);
  did(s, { op: "route", do: "change", route: e.route, minutes: null }); assert.equal(route(s, e.route).miles, 0.1023);
  // Between places: its own miles, one way unless it comes back.
  const far = did(s, { op: "route", do: "add", name: "The river", from: "keep", to: { node: "port", pin: "the-quay" }, back: { node: "keep", entry: "gate" }, mode: "foot", hours: 5 });
  assert.equal(far.route, "the-river");
  ok(apply(s, { type: "journey", route: "a-tavern-the-quay" }, DM));
  refused(s, { op: "route", do: "remove", route: "a-tavern-the-quay" }, /on a journey by that route/);
  refused(s, { op: "pin", do: "remove", node: "port", pin: "p-tavern" }, /on a journey by that route/);
});

test("limits: a pin past 100 on a map, a map past 300 and nine deep, a route past 500 are refused with nothing changed", () => {
  const { s } = table();
  for (let i = pins(s).length; i < 100; i++) did(s, { op: "pin", do: "add", node: "port", at: [i, i], name: "A house" });
  assert.equal(new Set(pins(s).map((p) => p.id)).size, 100, "every id its own");
  refused(s, SQUARE, /has 100 pins; a place has at most 100\./);
  const way = { op: "route", do: "add", from: { node: "port", pin: "a-house" }, to: { node: "port", pin: "a-house-2" }, mode: "foot" };
  while (s.world.routes.length < 499) s.world.routes.push({ id: `r-${s.world.routes.length}`, node: "port", from: "a-house", to: "a-house-2", mode: "foot", minutes: 1 });
  did(s, way); refused(s, way, /has 500 routes; a world has at most 500\./);
  const map = (parent, name = "A cellar") => ({ op: "node", do: "add", name, image: NEW, size: [800, 600], scale: "site", parent });
  let at = "port"; for (let i = 3; i <= 8; i++) at = did(s, map(at)).node;
  refused(s, map(at), /Places nest 8 deep at most\./);
  while (Object.keys(s.world.nodes).length < 300) did(s, map("port"));
  refused(s, map("port"), /at most 300 places\./);
  assert.ok(ok(worldFile(s, loaded().record, FILES)), "a world at its limits is still a file");
});

test("what a pack could not hold cannot be drawn, and only the DM draws", () => {
  const { s } = table(), way = { op: "route", do: "add", from: { node: "port", pin: "p-tavern" }, to: "keep", mode: "foot", miles: 3 };
  const map = { op: "node", do: "add", name: "The valley", image: NEW, size: [800, 600], scale: "region", parent: "continent" };
  for (const [a, words] of [
    [{ op: "pins" }, /changes a pin, a route, a node or a scale/], [{ op: "constructor", do: "add" }, /changes a pin/], [{ op: "pin", do: "toString" }, /"do" can be: add, change, show, remove\./], [{ op: "pin" }, /"do" can be/],
    [{ ...SQUARE, node: "keep" }, /is not a navigation map/], [{ ...SQUARE, node: "@road" }, /no place "@road"/], [{ ...SQUARE, node: "__proto__" }, /no place/], [{ ...SQUARE, at: [2401, 0] }, /is not on its picture/], [{ ...SQUARE, at: undefined }, /is not on its picture/],
    [{ ...SQUARE, name: "x".repeat(61) }, /1 to 60 letters/], [{ ...SQUARE, name: "A\u202emill" }, /cannot be shown/], [{ ...SQUARE, to: "nowhere" }, /not in this world: "nowhere"/], [{ ...SQUARE, to: "port" }, /its own place/],
    [{ ...SQUARE, entry: "door" }, /leads nowhere/], [{ ...SQUARE, to: "tavern", entry: "attic" }, /map does not have: "attic"/], [{ ...SQUARE, battle: ["tavern-map"] }, /Name a battle map by its place/], [{ ...SQUARE, added: false }, /does not set "added"/],
    [{ op: "pin", do: "change", node: "port", pin: "p-tavern" }, /Say what to change/], [{ op: "pin", do: "change", node: "port", pin: "p-keep", name: "X" }, /has no pin "p-keep"/], [{ op: "pin", do: "change", node: "port", pin: "p-tavern", name: null }, /needs a name/],
    [{ op: "pin", do: "remove", node: "port", pin: "p-tavern" }, /stand at A tavern\. Move them all first\./],
    [{ ...way, mode: "swim" }, /mode "swim"/], [{ ...way, hours: 2 }, /give one of miles, hours or minutes/], [{ ...way, miles: undefined }, /give one\./], [{ ...way, to: way.from }, /two different places or pins/], [{ ...way, to: undefined }, /"to" is a place's id/],
    [{ ...way, to: { node: "keep", entry: "attic" } }, /an entry that "keep" does not have/], [{ ...way, encounters: { table: "road-table", every: 60 } }, /does not set "encounters"/], [{ ...way, aboard: "keep" }, /not a vessel of this world/],
    [{ op: "route", do: "change", route: "nope", name: "X" }, /no route "nope"/], [{ op: "route", do: "change", route: "road", miles: null }, /gives no miles, hours or minutes/],
    [{ ...map, image: "x" }, /isn't a file of this table/], [{ ...map, scale: "tactical" }, /its scale must be/], [{ ...map, size: [0, 5] }, /size of its picture/], [{ ...map, parent: undefined }, /The continent is the top/], [{ ...map, parent: "nowhere" }, /no place "nowhere"/], [{ ...map, miles: 1, feet: 1 }, /give one/],
    [{ op: "node", do: "change", node: "tavern", name: "Inn" }, /not a navigation map/], [{ op: "node", do: "remove", node: "port" }, /is the world pack's/],
    [{ op: "scale", node: "port" }, /miles or in feet/], [{ op: "scale", node: "port", feet: 0 }, /above 0/], [{ op: "scale", node: "port", feet: 10, points: [[5, 5], [5, 5]] }, /are the same/], [{ op: "scale", node: "port", feet: 10, points: [[5, 5], [5, 5000]] }, /two points on the picture/],
  ]) refused(s, a, words);
  for (const a of [SQUARE, { ...SQUARE, node: "nowhere" }, { op: "nothing" }]) refused(s, a, /^Only the DM can change the atlas\.$/, PAT);
  const none = newGame(5); refused(none, SQUARE, /This table has no world\./);
});

test("a navigation map is added under a place, renamed, and removed only when nothing is in it; what led there leads nowhere", () => {
  const { s } = table();
  const id = did(s, { op: "node", do: "add", name: "The valley", image: NEW, size: [800, 600], scale: "region", parent: "continent", miles: 2, terrain: "forest" }).node;
  assert.deepEqual(s.world.nodes[id], { id: "the-valley", kind: "nav", name: "The valley", scale: "region", parent: "continent", image: NEW, size: [800, 600], miles: 2, terrain: "forest", pins: [], added: true, edited: true });
  const inn = did(s, { op: "pin", do: "add", node: id, at: [10, 10], name: "The mouth" }).pin, out = did(s, { op: "pin", do: "add", node: "continent", at: [10, 10], name: "To the valley", to: id }).pin;
  did(s, { op: "route", do: "add", from: { node: "continent", pin: "p-port" }, to: { node: id, pin: inn }, mode: "foot", miles: 9 });
  assert.equal(did(s, { op: "node", do: "change", node: id, name: "The dale", terrain: null }).text, "The valley was renamed The dale"); assert.equal(s.world.nodes[id].terrain, undefined);
  ok(apply(s, { type: "place", who: ["rogue"], node: id, pin: inn }, DM));
  refused(s, { op: "node", do: "remove", node: id }, /is kept at The dale/); refused(s, { op: "pin", do: "remove", node: id, pin: inn }, /stands at The mouth/);
  ok(apply(s, { type: "place", who: ["rogue"], node: "port", pin: "p-tavern" }, DM));
  const e = did(s, { op: "node", do: "remove", node: id });
  assert.equal(e.text, "A navigation map was removed: The dale (1 pin that led there leads nowhere now, 1 route went with it)");
  assert.equal(s.world.nodes[id], undefined); assert.equal(pin(s, out).to, undefined); assert.equal(s.world.routes.length, 1);
  // The players had been told of it, the rogue having been there: another map, pin or route of the same name is another thing to them.
  assert.ok(knownOf(s).nodes.includes(id)); assert.equal(nodeIdFor(s, "The valley"), "the-valley-2");
  const before = json(playerView(s, PAT)); did(s, { op: "node", do: "add", name: "The valley", image: NEW, size: [800, 600], scale: "region", parent: "continent" }); assert.equal(json(playerView(s, PAT)), before);
});

test("a pin or route removed and another made of its name is not known to the players because the first was", () => {
  const { s } = table(), mill = { op: "pin", do: "add", node: "port", at: [350, 900], name: "The mill" }, lane = { op: "route", do: "add", name: "The lane", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "the-mill" }, mode: "foot" };
  did(s, mill); did(s, lane); assert.equal(showPlace(s, { node: "port", pin: "the-mill" }), null); assert.equal(showRoute(s, { route: "the-lane" }), null);
  assert.equal(playerView(s, PAT).atlas.routes.length, 1);
  assert.match(did(s, { op: "pin", do: "remove", node: "port", pin: "the-mill" }).text, /and 1 route that ended there/);
  const before = json(playerView(s, PAT));
  assert.equal(did(s, mill).pin, "the-mill-2"); assert.equal(did(s, { ...lane, to: { node: "port", pin: "the-mill-2" } }).route, "the-lane-2");
  assert.equal(json(playerView(s, PAT)), before);
});

test("undo takes an edit back, and its label is the DM's alone", () => {
  const { s } = table(), h = createHistory(), was = json(s.world), before = mark(s), a = { type: "atlasEdit", ...SQUARE };
  const r = ok(apply(s, a, DM)), label = describeStep(a, r.events, before, s);
  assert.deepEqual([label.label, label.shown], ["A pin was put on The port city: The square", null]);
  h.record(before, s, label); assert.notEqual(json(s.world), was);
  h.undo(s); assert.equal(json(s.world), was);
});

test("the world file written from the pack and the index gives a fresh table the same atlas; the pack the table keeps is unchanged", () => {
  const { s, w } = table(), kept = json(w.record);
  const id = did(s, { op: "node", do: "add", name: "The valley", image: NEW, size: [800, 600], scale: "region", parent: "continent" }).node;
  did(s, { op: "pin", do: "add", node: "continent", at: [10, 10], name: "The valley", to: id }); did(s, { op: "pin", do: "change", node: "continent", pin: "p-keep", at: [1, 2], name: "Greywatch" }); did(s, SQUARE);
  did(s, { op: "route", do: "add", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "the-square" }, mode: "foot", minutes: 3 }); did(s, { op: "scale", node: "port", feet: 200 });
  const file = worldFile(s, w.record, FILES); ok(file); assert.deepEqual(file.left, []); assert.equal(json(w.record), kept);
  assert.ok(!/"(added|edited|scaled|held)"/.test(json(file.pack))); assert.deepEqual(Object.keys(file.pack.assets), ["a1", "a2", "picture-1"]); assert.equal(file.pack.assets["picture-1"].name, "The  valley.png");
  const again = ok(loadWorld(json(file.pack))), index = indexOf(storedWorld(again.pack, { ...IDS, "picture-1": NEW }), again.hash), s2 = newGame(6);
  assert.equal(indexProblem(index), null); ok(apply(s2, { type: "worldIndex", index }, DM));
  const bare = (x) => JSON.parse(json(x, null), (k, v) => (["added", "edited", "scaled", "held", "hash", "at", "came", "familiar"].includes(k) && (v === true || k !== "at" || !Array.isArray(v)) ? undefined : v));
  assert.deepEqual(bare(s2.world), bare(s.world));
  // And into the table it came from: what was drawn is the pack's from now on, once.
  ok(apply(s, { type: "worldIndex", index }, DM)); assert.deepEqual(bare(s.world), bare(s2.world)); assert.ok(!/"(added|edited)"/.test(json(s.world)));
  // A battle map made at the table goes in with its map; what cannot go in is said: the picture of a map that is not there.
  ok(apply(s, { type: "nodeAdd", node: { name: "The mill", kind: "map", parent: "port" }, map: structuredClone(w.record.data.maps["tavern-map"]) }, DM)); did(s, { op: "pin", do: "change", node: "port", pin: "the-square", to: "the-mill" });
  const more = ok(worldFile(s, { data: storedWorld(again.pack, { ...IDS, "picture-1": NEW }), assets: { a1: { id: IDS.a1 }, a2: { id: IDS.a2 }, "picture-1": { id: NEW } } }, FILES)); assert.deepEqual(more.left, []); assert.equal(more.pack.nodes.find((n) => n.id === "the-mill").map, "made-the-mill");
  const { [NEW]: _, ...few } = FILES; assert.deepEqual(worldFile(s, { data: storedWorld(again.pack, IDS), assets: {} }, few).problems.length, 1);
});

test("a world begun at the table, with no pack: its first map is the top, and its file is a world", () => {
  const s = newGame(5), map = { op: "node", do: "add", name: "My land", image: NEW, size: [800, 600], scale: "world", miles: 10 };
  assert.equal(worldFile(s, null, FILES).ok, false);
  did(s, map); const city = did(s, { ...map, name: "My city", scale: "city", parent: "my-land" }).node; did(s, { op: "pin", do: "add", node: "my-land", at: [5, 5], name: "The city", to: city });
  ok(apply(s, { type: "nodeAdd", node: { name: "A hut", kind: "scene" } }, DM));
  const f = ok(worldFile(s, null, FILES)); assert.deepEqual(f.pack.world, { id: "my-land", name: "My land", version: 1, root: "my-land" }); assert.equal(f.pack.nodes.find((n) => n.id === "a-hut").parent, "my-land"); assert.deepEqual(Object.keys(f.pack.assets), ["picture-1"]);
});

test("a world loaded again keeps what the DM drew, and says what it could not keep", () => {
  const { s } = table(), v2 = riverPack(); v2.world.version = 2;
  did(s, { ...SQUARE, to: "tavern", entry: "door" }); did(s, { op: "pin", do: "change", node: "port", pin: "p-tavern", name: "The Gull" }); did(s, { op: "pin", do: "add", node: "port", at: [0, 0], name: "The post", to: "keep", entry: "gate" });
  const id = did(s, { op: "node", do: "add", name: "The valley", image: NEW, size: [800, 600], scale: "region", parent: "port" }).node; did(s, { op: "pin", do: "add", node: id, at: [1, 1], name: "The ford", to: "keep" });
  did(s, { op: "route", do: "add", name: "The lane", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "the-square" }, mode: "foot" }); did(s, { op: "route", do: "add", name: "The trail", from: "keep", to: id, mode: "foot", miles: 4 });
  v2.nodes = v2.nodes.filter((n) => n.id !== "keep"); v2.nodes[0].pins.shift(); v2.routes = []; delete v2.maps["keep-map"]; v2.nodes.find((n) => n.id === "port").feet = 240;
  const clash = structuredClone(v2); clash.nodes[0].pins.push({ id: "the-square", at: [1, 1], name: "Other" });
  const was = json(s), no = apply(s, { type: "worldIndex", index: loaded(clash).index }, DM); assert.match(no.error, /The pack has a pin "the-square"/); assert.equal(json(s), was);
  const old = structuredClone(s), text = ok(apply(s, { type: "worldIndex", index: loaded(v2).index }, DM)).events.find((e) => e.type === "worldLoaded").text;
  assert.deepEqual(pin(s, "the-square"), pin(old, "the-square")); assert.deepEqual([pin(s, "the-post").to, pin(s, "the-post").entry, pin(s, "the-ford").to], [undefined, undefined, undefined]); assert.equal(s.world.nodes[id].added, true);
  assert.deepEqual([route(old, "the-lane").miles, route(s, "the-lane")], [0.1136, { ...route(old, "the-lane"), miles: 0.2273 }], "by the new pack's scale"); assert.equal(route(s, "the-trail"), undefined); assert.equal(pin(s, "p-tavern").name, "A tavern");
  assert.match(text, /The post, The ford led to places the new pack lacks, and lead nowhere now\. The trail was drawn at this table on what the new pack lacks, and is gone\. The Gull was changed at this table, and is as the new pack has it\./);
  for (const who of PARTY) assert.equal(pinOf(s, who), "p-tavern");
  // The table's own pack says nothing of any of this: an index with a mark in it is refused.
  for (const spoil of [(x) => { x.nodes.port.pins[0].added = true; }, (x) => { x.routes = [{ id: "x", added: true }]; }, (x) => { x.nodes.port.edited = true; }]) { const x = loaded(v2).index; spoil(x); assert.match(indexProblem(x), /mark only the table makes|pins that are not pins/); }
});

test("a pin led to another place takes the table there, its map put in as for any pin", () => {
  const { s, w } = table();
  did(s, { op: "pin", do: "add", node: "port", at: [3, 3], name: "The hatch", to: "keep", entry: "gate" }); ok(apply(s, { type: "jump", pin: "the-hatch" }, DM));
  ok(apply(s, fillMap(s, { type: "enter", pin: "the-hatch" }, w.record.data), DM)); assert.deepEqual([s.place, s.world.came.keep], ["keep", "gate"]);
  did(s, { op: "pin", do: "change", node: "port", pin: "the-hatch", to: "tavern" }); assert.equal(pin(s, "the-hatch").entry, undefined, "the entry was the keep's");
});

test("a pin that leads to a place the players know is held back too, until the DM shows it or they stand at it", () => {
  const { s } = table(), seen = () => Object.values(playerView(s, PAT).atlas.nodes).flatMap((n) => n.pins ?? []).map((p) => p.name).sort();
  assert.ok(knownOf(s).nodes.includes("continent")); const before = json(playerView(s, PAT)), names = seen();
  const up = did(s, { op: "pin", do: "add", node: "port", at: [1, 1], name: "The pass", to: "continent" }).pin; assert.equal(json(playerView(s, PAT)), before);
  // One led there afterwards, the pack's own included.
  const later = did(s, { op: "pin", do: "add", node: "port", at: [2, 2], name: "The hatch" }).pin; did(s, { op: "pin", do: "change", node: "port", pin: later, to: "continent" }); did(s, { op: "pin", do: "change", node: "continent", pin: "p-keep", to: "port" });
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM)); assert.deepEqual(seen(), names, "nor after the next action");
  did(s, { op: "pin", do: "show", node: "port", pin: up }); assert.deepEqual(seen(), [...names, "The pass"].sort());
  ok(apply(s, { type: "jump", pin: later }, DM)); assert.deepEqual(seen(), [...names, "The hatch", "The pass"].sort());
  // Going out of a place, the party comes to the pin they know of that leads back, not to the one held back.
  ok(apply(s, { type: "leave" }, DM)); assert.equal(pinOf(s, "fighter"), "p-port"); assert.deepEqual(seen(), [...names, "The hatch", "The pass"].sort());
});

test("a held pin stays held when a world is loaded again, and one the players were told of does not", () => {
  const { s, w } = table(), add = (name) => did(s, { op: "pin", do: "add", node: "port", at: [1, 1], name, to: "continent" }).pin;
  const a = add("The pass"), b = add("The hatch"); did(s, { op: "pin", do: "show", node: "port", pin: b });
  const own = ok(worldFile(s, w.record, FILES)), v2 = riverPack(); v2.world.version = 2;
  for (const pack of [v2, { ...own.pack, world: { ...own.pack.world, version: 3 } }]) {
    ok(apply(s, { type: "worldIndex", index: loaded(pack).index }, DM));
    assert.deepEqual([pin(s, a).held, pin(s, b).held], [true, undefined]);
    assert.ok(playerPin(s, "port", b)); assert.equal(playerPin(s, "port", a), null);
  }
});

test("a map made at the table is not replaced by a pack's of the same id: refused, unless it is that map come back", () => {
  const { s } = table(), id = did(s, { op: "node", do: "add", name: "Mill", image: NEW, size: [800, 600], scale: "site", parent: "port" }).node;
  const withMill = (name, size) => { const p = riverPack(); p.world.version = 2; p.nodes.push({ id, kind: "nav", scale: "site", parent: "continent", name, image: "a1", size }); return { type: "worldIndex", index: loaded(p).index }; };
  for (const [name, size] of [["The windmill", [800, 600]], ["Mill", [801, 600]]]) {
    const was = json(s), r = apply(s, withMill(name, size), DM);
    assert.match(r.error ?? "", /The pack has a place "mill", and a place of that id was made at this table \(Mill\)\./); assert.equal(json(s), was);
  }
  ok(apply(s, withMill("Mill", [800, 600]), DM)); assert.deepEqual([s.world.nodes[id].added, s.world.nodes[id].parent], [undefined, "continent"]);
});

test("#2181: a route's error names the route or its two ends, not an id", () => {
  const C = { of: "this world", node: (id) => ({ map: { id: "map", kind: "nav", pins: [{ id: "p-1", name: "Oakford" }, { id: "p-2", name: "Stonehold" }] } })[id] ?? null, hasPin: (n, p) => n.pins.some((x) => x.id === p) };
  const said = (r) => { const out = []; lintRoute(r, C, (m) => out.push(m)); return out.join(" "); };
  const route = { id: "oakford-stonehold", node: "map", from: "p-1", to: "p-2", mode: "foot" };
  assert.match(said(route), /^The route from Oakford to Stonehold gives no miles/);
  assert.match(said({ ...route, name: "The high road" }), /^Route "The high road" gives no miles/);
  assert.doesNotMatch(said(route), /oakford-stonehold/);
});

test("the log says a scale's distance rounded, and the map keeps the number (#2182)", () => {
  const { s } = table();
  const said = (pixels, miles) => [did(s, { op: "scale", node: "port", miles, points: [[0, 0], [pixels, 0]] }).text, s.world.nodes.port.miles];
  assert.deepEqual(said(261, 50), ["The scale of The port city was set: 100 pixels are 19 miles", 19.1571]);
  assert.deepEqual(said(261, 5), ["The scale of The port city was set: 100 pixels are 1.9 miles", 1.91571]);
  assert.equal(did(s, { op: "scale", node: "port", feet: 120 }).text, "The scale of The port city was set: 100 pixels are 120 feet");
});

// #2308: a map the DM has is made a place (`nodeAdd`) and a pin led to it, as the atlas's "Leads to" does with a new pin.
test("a place made from a map and the pin that leads to it: players are told nothing, the party goes in and out, it stays parked, and one undo each takes it back", () => {
  const { s, w } = table(), h = createHistory(), world = json(s.world), view = json(playerView(s, PAT));
  const step = (a) => { const before = mark(s), r = ok(apply(s, a, DM)); h.record(before, s, describeStep(a, r.events, before, s)); return r; };
  const map = { ...structuredClone(cave), name: "Back room" };
  step({ type: "nodeAdd", node: { name: "Smugglers' hole", kind: "map", parent: "port" }, map });
  step({ type: "atlasEdit", ...SQUARE, to: "smugglers-hole" });
  assert.equal(json(playerView(s, PAT)), view, "a player's view is what it was");
  h.undo(s); h.undo(s); assert.equal(json(s.world), world); assert.equal(s.parked?.["smugglers-hole"], undefined);
  h.redo(s); h.redo(s);
  const file = ok(worldFile(s, w.record, FILES));
  assert.deepEqual(file.left, []);
  assert.equal(file.pack.nodes.find((n) => n.id === "port").pins.find((p) => p.id === "the-square").to, "smugglers-hole");
  ok(apply(s, { type: "jump", pin: "the-square", minutes: 0 }, DM));
  ok(apply(s, { type: "enter", pin: "the-square" }, DM));
  assert.deepEqual([s.place, s.map.name], ["smugglers-hole", "Back room"]);
  ok(apply(s, { type: "leave" }, DM));
  assert.equal(s.parked["smugglers-hole"].map.name, "Back room");
  assert.ok(PARTY.every((id) => pinOf(s, id) === "the-square"), "out by the pin that leads there");
});

test("the map in play made a place from a pin: the party is shown there, and leaving parks it and brings them to that pin", () => {
  const s = newGame(5), w = loaded();
  ok(apply(s, { type: "worldIndex", index: w.index }, DM));
  const name = s.map.name;
  const h = createHistory(), was = json(s.world);
  for (const a of [{ type: "nodeAdd", node: { name: "The valley", kind: "map", parent: "port" }, here: true }, { type: "atlasEdit", ...SQUARE, to: "the-valley" }]) { const before = mark(s), r = ok(apply(s, a, DM)); h.record(before, s, describeStep(a, r.events, before, s)); }
  assert.equal(s.place, "the-valley");
  h.undo(s); h.undo(s); assert.deepEqual([s.place ?? null, json(s.world), s.map.name], [null, was, name]);
  h.redo(s); h.redo(s);
  ok(apply(s, { type: "leave" }, DM));
  assert.equal(s.parked["the-valley"].map.name, name);
  assert.ok(PARTY.every((id) => pinOf(s, id) === "the-square"));
});

// #2318 (DEBT T510): a place made at the table is in the saved file with its map, and is renamed and removed in the editor.
const MILL = (w) => ({ type: "nodeAdd", node: { name: "The mill", kind: "map", parent: "port" }, map: structuredClone(w.record.data.maps["tavern-map"]) });
const withMill = () => { const t = table(); ok(apply(t.s, MILL(t.w), DM)); did(t.s, { op: "pin", do: "add", node: "port", at: [20, 20], name: "The mill", to: "the-mill" }); return t; };

test("Save the atlas writes a place made at the table with its map as it is, less the party's memory; a fresh table and this one take the file", () => {
  const { s, w } = withMill();
  s.parked["the-mill"].map.seen = { tiles: {} };
  ok(apply(s, { type: "nodeAdd", node: { name: "The yard", kind: "scene", parent: "port" } }, DM));
  const file = ok(worldFile(s, w.record, FILES)); assert.deepEqual(file.left, []); assert.equal(file.made, undefined);
  const node = file.pack.nodes.find((n) => n.id === "the-mill");
  assert.deepEqual([node.map, file.pack.maps[node.map].seen, file.pack.nodes.find((n) => n.id === "port").pins.at(-1).to], ["made-the-mill", undefined, "the-mill"]);
  const again = ok(loadWorld(json(file.pack))), data = storedWorld(again.pack, IDS), index = indexOf(data, again.hash), s2 = newGame(6);
  ok(apply(s2, { type: "worldIndex", index }, DM));
  ok(apply(s2, fillMap(s2, { type: "loadMap", node: "the-mill" }, data), DM)); assert.equal(s2.place, "the-mill");
  // Into the table it came from: the place is the pack's from now on, and what is kept of it stays.
  const kept = json(s.parked["the-mill"]);
  ok(apply(s, { type: "worldIndex", index }, DM)); assert.equal(s.world.nodes["the-mill"].added, undefined); assert.equal(json(s.parked["the-mill"]), kept);
});

test("a made place too many for the file is left out with why, and the rest is saved", () => {
  const { s, w } = withMill();
  s.parked["the-mill"].map.name = "";
  const file = ok(worldFile(s, w.record, FILES));
  assert.match(file.left.join(" "), /The mill is a battle map made at this table that does not fit in the file, and is left out\./);
  assert.equal(file.pack.nodes.some((n) => n.id === "the-mill"), false);
});

test("a place made at the table is renamed and removed; not with the table or a creature there, nor the pack's, and nothing of it goes to a player", () => {
  const { s } = withMill(), before = json(playerView(s, PAT));
  refused(s, { op: "node", do: "change", node: "the-mill", scale: "site" }, /Only the name/);
  refused(s, { op: "node", do: "change", node: "the-mill", name: "" }, /needs a name/);
  assert.equal(did(s, { op: "node", do: "change", node: "the-mill", name: " The old mill " }).text, "The mill was renamed The old mill");
  assert.equal(json(playerView(s, PAT)), before);
  refused(s, { op: "node", do: "remove", node: "keep" }, /.*/);
  refused(s, { op: "node", do: "remove", node: "the-mill" }, /^Only the DM/, PAT);
  ok(apply(s, { type: "loadMap", node: "the-mill" }, DM));
  refused(s, { op: "node", do: "remove", node: "the-mill" }, /The table is at The old mill\./);
  ok(apply(s, { type: "loadMap", node: "port", who: PARTY.filter((id) => id !== "rogue") }, DM));
  refused(s, { op: "node", do: "remove", node: "the-mill" }, /is at The old mill\. Bring/);
  const t = withMill().s, was = json(playerView(t, PAT));
  assert.equal(did(t, { op: "node", do: "remove", node: "the-mill" }).text, "A place was removed: The mill (1 pin that led there leads nowhere now)");
  assert.deepEqual([t.world.nodes["the-mill"], t.parked["the-mill"], pins(t).at(-1).to], [undefined, undefined, undefined]);
  assert.equal(json(playerView(t, PAT)), was);
  // One the players know: it leaves their atlas, and the pin to it stays.
  const u = withMill().s; did(u, { op: "pin", do: "show", node: "port", pin: "the-mill" }); ok(apply(u, { type: "loadMap", node: "the-mill" }, DM)); ok(apply(u, { type: "loadMap", node: "port" }, DM));
  assert.match(json(playerView(u, PAT).atlas), /The mill/);
  did(u, { op: "node", do: "remove", node: "the-mill" });
  assert.equal(Object.values(playerView(u, PAT).atlas.nodes).some((n) => n.name === "The mill"), false);
});

const saved = (s, w) => { const file = ok(worldFile(s, w.record, FILES)), again = ok(loadWorld(json(file.pack))); return { file, index: indexOf(storedWorld(again.pack, IDS), again.hash) }; };

test("the saved map has no glyph and no outline: both name a spell of this game", () => {
  const { s, w } = withMill(), map = s.parked["the-mill"].map, level = map.levels[0].id;
  map.objects[0].outlined = { colour: "blue", dim: 10, fx: ["fx1"] };
  map.objects.push({ id: "glyph-1", def: "glyph", level, at: { q: 1, r: 1 }, state: "hidden", glyph: { fx: "fx1", on: "enter" } });
  const { file } = saved(s, w), out = file.pack.maps["made-the-mill"];
  assert.deepEqual(file.left, []); assert.ok(out.objects.length > 0); assert.equal(out.objects.some((o) => o.glyph || o.outlined), false);
  assert.ok(map.objects[0].outlined && map.objects.some((o) => o.glyph), "the table keeps its own");
});

test("two made places whose long names start the same keep keys of their own, and the table takes its own file", () => {
  const { s, w } = table(), names = ["one", "two"].map((x) => `Aaaaaaaaaa bbbbbbbbbb cccccccccc dd ${x}`);
  for (const name of names) ok(apply(s, { ...MILL(w), node: { ...MILL(w).node, name } }, DM));
  const { file, index } = saved(s, w), keys = file.pack.nodes.filter((n) => n.name?.startsWith("Aaaa")).map((n) => n.map);
  assert.equal(new Set(keys).size, 2); assert.ok(keys.every((k) => k.length <= 40), keys.join());
  ok(apply(s, { type: "worldIndex", index }, DM));
  assert.equal(Object.values(s.world.nodes).filter((n) => n.added).length, 0);
});

test("a made place renamed after the save: the table still takes its own file, and the file's name stands", () => {
  const { s, w } = withMill(), { index } = saved(s, w), kept = json(s.parked["the-mill"]);
  did(s, { op: "node", do: "change", node: "the-mill", name: "The old mill" });
  ok(apply(s, { type: "worldIndex", index }, DM));
  assert.deepEqual([s.world.nodes["the-mill"].name, s.world.nodes["the-mill"].added, json(s.parked["the-mill"])], ["The mill", undefined, kept]);
});

test("every refusal for a journey under way says where it is ended (#2389)", () => {
  const { s } = table();
  did(s, SQUARE); did(s, { op: "pin", do: "add", node: "port", at: [1100, 1800], name: "The quay" });
  const way = did(s, { op: "route", do: "add", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "the-quay" }, mode: "foot" }).route;
  ok(apply(s, { type: "journey", route: way }, DM));
  const where = /end it first \(open the atlas, then "End the journey"\)\.$/;
  refused(s, { op: "route", do: "remove", route: way }, where);
  for (const a of [{ type: "jump", pin: "the-square" }, { type: "goTo", node: "keep" }, { type: "place", who: ["rogue"], node: "keep" }, { type: "loadMap", node: "port" }]) assert.match(apply(s, a, DM).error, where, a.type);
  for (const file of ["travel.js", "atlasedit.js"]) assert.doesNotMatch(readFileSync(new URL(`../src/engine/${file}`, import.meta.url), "utf8"), /end it first[.'`]/, file);
});
