// The atlas editor gives a pin a battle map and a route an encounter table (#2357; docs/specs/travel.md, Decisions 7 and 13): kept as a world file has them, undone, written out, kept when a world is loaded again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, fightChoices } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { playerView } from "../src/view.js";
import { carryEdits } from "../src/engine/atlasedit.js";
import { newGame } from "../src/scenario.js";
import { fillMap, indexOf, loadWorld, madeKey, storedWorld, worldFile } from "../src/worldpack.js";
import cave from "../src/content/maps/cave.js";
import { JPEG, PNG, riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error ?? r.problems?.join("; ")); return r; };
const json = (x) => JSON.stringify(x);
const IDS = { a1: "store-continent-0001", a2: "store-port-00000002" };
const FILES = { [IDS.a1]: { data: PNG, name: "Continent" }, [IDS.a2]: { data: JPEG } };
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
function loaded(pack = riverPack()) {
  const r = ok(loadWorld(pack)), data = storedWorld(r.pack, IDS);
  return { index: indexOf(data, r.hash), record: { data, assets: Object.fromEntries(Object.entries(IDS).map(([k, id]) => [k, { id }])) } };
}
function table() {
  const s = newGame(5), w = loaded();
  ok(apply(s, { type: "worldIndex", index: w.index }, DM));
  ok(apply(s, { type: "loadMap", node: "port" }, DM));
  ok(apply(s, { type: "place", who: PARTY, node: "port", pin: "p-tavern" }, DM));
  ok(apply(s, { type: "nodeAdd", node: { name: "Back room", kind: "map", parent: "port" }, map: { ...structuredClone(cave), name: "Back room" } }, DM));
  return { s, w };
}
const edit = (s, a, ctx = DM) => apply(s, { type: "atlasEdit", ...a }, ctx);
const did = (s, a) => ok(edit(s, a)).events.find((e) => e.type === "atlasEdited");
function refused(s, a, words, ctx = DM) {
  const before = json(s), r = edit(s, a, ctx);
  assert.equal(r.ok, false, `${json(a)} should be refused`); assert.match(r.error, words);
  assert.equal(json(s), before, "a refused edit changes nothing");
}
const pin = (s, id) => Object.values(s.world.nodes).flatMap((n) => n.pins ?? []).find((p) => p.id === id);
const route = (s, id) => s.world.routes.find((r) => r.id === id);
const table_ = (s, id) => s.world.tables.find((t) => t.id === id);
const TAVERN = { op: "pin", do: "change", node: "port", pin: "p-tavern" };
const WOLVES = { die: "1d4", rows: [{ range: [1, 3] }, { range: [4, 4], foes: [{ monster: "wolf", count: 2 }] }] };
const ADD = { op: "route", do: "add", from: { node: "port", pin: "p-tavern" }, to: "keep", mode: "foot", miles: 3, name: "Goat path" };

test("a pin takes a battle map: the world file's, or one made at the table; it is offered where the party stands, fought on, written out, and taken away again", () => {
  const { s, w } = table(), view = json(playerView(s, PAT));
  did(s, { ...TAVERN, battle: "tavern" });
  assert.deepEqual(pin(s, "p-tavern").battle, ["tavern-map"]);
  did(s, { ...TAVERN, battle: "back-room" });
  assert.deepEqual(pin(s, "p-tavern").battle, [madeKey("back-room")]);
  assert.equal(json(playerView(s, PAT)), view, "a player's view is what it was");
  const offered = fightChoices(s).bound.filter((b) => b.kind === "map").map((b) => b.bound);
  assert.deepEqual(offered, [madeKey("back-room"), "tavern-map"]);      // the pin's, then the city's own
  assert.equal(fightChoices(s).bound.find((b) => b.bound === madeKey("back-room")).name, "Back room");
  const file = ok(worldFile(s, w.record, FILES));
  assert.deepEqual(file.left, []);
  assert.deepEqual(file.pack.nodes.find((n) => n.id === "port").pins.find((p) => p.id === "p-tavern").battle, [madeKey("back-room")]);
  assert.equal(file.pack.maps[madeKey("back-room")].name, "Back room");
  ok(loadWorld(file.pack));
  const fight = structuredClone(s);
  ok(apply(fight, { type: "nodeAdd", node: { site: true }, bound: madeKey("back-room"), start: false }, DM));
  assert.equal(fight.map.levels.length, cave.levels.length);
  did(s, { ...TAVERN, battle: null });
  assert.equal(pin(s, "p-tavern").battle, undefined);
  refused(s, { ...TAVERN, battle: "continent" }, /not a battle map/);
  refused(s, { ...TAVERN, battle: "no-such" }, /no battle map "no-such"/);
  refused(s, { ...TAVERN, battle: "tavern" }, /^Only the DM/, PAT);
  did(s, { ...TAVERN, battle: "back-room" });
  did(s, { op: "node", do: "remove", node: "back-room" });
  assert.equal(pin(s, "p-tavern").battle, undefined, "a place that is removed takes its map from the pins that had it");
});

test("a pin is not led away from a place where someone of the party is and no other pin leads", () => {
  const { s, w } = table();
  ok(apply(s, fillMap(s, { type: "enter", pin: "p-tavern", who: ["rogue"] }, w.record.data), DM));
  ok(apply(s, { type: "goTo", node: "port" }, DM));
  refused(s, { ...TAVERN, to: null }, /is at .*only this pin leads there/);
  refused(s, { ...TAVERN, to: "back-room" }, /only this pin leads there/);
  did(s, { ...TAVERN, battle: "tavern" });      // its battle map is not the way there
  did(s, { op: "pin", do: "add", node: "port", at: [10, 10], name: "The back door", to: "tavern" });
  did(s, { ...TAVERN, to: null });
});

test("a route's encounter table is written, changed, taken from the world and removed, in the world file's format, and rolled on a journey", () => {
  const { s, w } = table(), h = createHistory();
  const step = (a) => { const before = mark(s), r = ok(apply(s, a, DM)); h.record(before, s, describeStep(a, r.events, before, s)); return r; };
  step({ type: "atlasEdit", ...ADD });
  const made = json(s.world), view = json(playerView(s, PAT));
  step({ type: "atlasEdit", op: "table", do: "set", route: "goat-path", name: "On the path", ...WOLVES, every: 30, roll: "engine" });
  assert.deepEqual(route(s, "goat-path").encounters, { table: "on-the-path", every: 30, roll: "engine" });
  assert.deepEqual(table_(s, "on-the-path"), { id: "on-the-path", name: "On the path", ...WOLVES, added: true, edited: true });
  assert.equal(json(playerView(s, PAT)), view, "a player's view is what it was");
  h.undo(s); assert.equal(json(s.world), made); h.redo(s);
  did(s, { op: "table", do: "set", route: "goat-path", rows: [{ range: [1, 4], foes: [{ monster: "goblin-warrior", count: "1d4" }] }] });
  assert.equal(table_(s, "on-the-path").rows[0].foes[0].monster, "goblin-warrior");
  did(s, { op: "table", do: "set", route: "goat-path", every: 60, roll: null });
  assert.deepEqual(route(s, "goat-path").encounters, { table: "on-the-path", every: 60 });
  const file = ok(worldFile(s, w.record, FILES));
  assert.deepEqual(file.pack.tables.find((t) => t.id === "on-the-path"), { id: "on-the-path", name: "On the path", die: "1d4", rows: table_(s, "on-the-path").rows });
  ok(loadWorld(file.pack));
  for (const [a, words] of [
    [{ rows: [] }, /has no rows/], [{ die: "d" }, /needs a die/], [{ rows: [{ range: [1, 9] }] }, /not inside what 1d4 rolls/], [{ rows: [{ range: [1, 1], foes: [{ monster: "nothing-here", count: 1 }] }] }, /not in the game's content/],
    [{ rows: [{ range: [1, 1], foes: [{ monster: "wolf", count: 0 }] }] }, /whole number/], [{ name: "x".repeat(61) }, /60/], [{ rows: [{ range: [1, 1], text: "a\u202eb" }] }, /control character/], [{ every: 0 }, /every/], [{ roll: "me" }, /rolled by/],
    [{ table: "nope" }, /no encounter table "nope"/],
  ]) refused(s, { op: "table", do: "set", route: "goat-path", ...a }, words);
  refused(s, { op: "table", do: "set", route: "goat-path", ...WOLVES }, /^Only the DM/, PAT);
  did(s, { op: "table", do: "set", route: "goat-path", table: "road-table" });
  assert.equal(route(s, "goat-path").encounters.table, "road-table");
  did(s, { op: "table", do: "set", route: "goat-path", table: "on-the-path" });
  did(s, { op: "table", do: "remove", route: "goat-path" });
  assert.deepEqual([route(s, "goat-path").encounters, table_(s, "on-the-path")], [undefined, undefined]);
  did(s, { op: "table", do: "remove", route: "road" });
  assert.ok(table_(s, "road-table"), "the pack's own table stays");
  refused(s, { op: "table", do: "remove", route: "road" }, /no encounter table/);
});

test("a world loaded again keeps the tables written and the battle maps bound at the table", () => {
  const { s } = table();
  did(s, ADD);
  did(s, { op: "table", do: "set", route: "goat-path", name: "On the road", ...WOLVES, every: 30, roll: "dm" });
  did(s, { op: "pin", do: "add", node: "port", at: [10, 10], name: "The yard", battle: "back-room" });
  did(s, { op: "pin", do: "add", node: "port", at: [20, 20], name: "The cellar", battle: "tavern" });
  const made = table_(s, "on-the-road");
  ok(apply(s, { type: "worldIndex", index: loaded().index }, DM));
  assert.deepEqual(table_(s, route(s, "goat-path").encounters.table), made);
  assert.deepEqual([pin(s, "the-yard").battle, pin(s, "the-cellar").battle], [[madeKey("back-room")], ["tavern-map"]]);
  // A pack that takes the id for another table: the table made here takes another, and its route with it.
  const p = riverPack(); p.tables.push({ id: "on-the-road-2", name: "Another", die: "1d4", rows: [{ range: [1, 4] }] }); p.tables[0].id = "on-the-road"; p.routes[0].encounters.table = "on-the-road";
  ok(apply(s, { type: "worldIndex", index: loaded(p).index }, DM));
  const now = route(s, "goat-path").encounters.table;
  assert.notEqual(now, "on-the-road"); assert.deepEqual(table_(s, now).rows, WOLVES.rows);
});

const loose = () => { const t = table(); ok(apply(t.s, { type: "loadMap", map: { ...structuredClone(cave), name: "The glade" } }, DM)); return t; };

test("the map in play as a pin's fight map is a copy kept as a place the players are told nothing of, in one edit that does both or nothing", () => {
  const { s, w } = loose(), h = createHistory(), was = json(s.world), view = json(playerView(s, PAT));
  for (const [a, words] of [[{ ...TAVERN, battle: "@play", name: "x".repeat(61) }, /60 letters/], [{ ...TAVERN, battle: "@play", at: [9999, 9] }, /not on its picture/],
    [{ op: "pin", do: "add", node: "port", at: [9999, 9], name: "Out", battle: "@play" }, /not on its picture/]]) refused(s, a, words);
  const before = mark(s), a = { type: "atlasEdit", ...TAVERN, battle: "@play" }, r = ok(apply(s, a, DM));
  h.record(before, s, describeStep(a, r.events, before, s));
  assert.deepEqual([pin(s, "p-tavern").battle, s.world.nodes["the-glade"].parent, s.place ?? null, s.parked["the-glade"].map.name], [[madeKey("the-glade")], "port", null, "The glade"]);
  assert.equal(json(playerView(s, PAT)), view, "a player's view is what it was");
  ok(loadWorld(ok(worldFile(s, w.record, FILES)).pack));
  h.undo(s);
  assert.deepEqual([json(s.world), s.parked?.["the-glade"]], [was, undefined], "one undo takes both back");
  const there = table();
  refused(there.s, { ...TAVERN, battle: "@play" }, /is .* already: name that place/);
});

test("a module's own table is put on no route of the pack", () => {
  const { s } = table();
  s.world.tables.push({ ...structuredClone(table_(s, "road-table")), id: "mod/road-table", name: "Theirs" });
  refused(s, { op: "table", do: "set", route: "road", table: "mod/road-table" }, /module's own table/);
});

test("what is not text where text is wanted is refused in words, and nothing throws", () => {
  const { s } = table(), bad = { toString: null, valueOf: null };
  did(s, ADD);
  for (const a of [{ table: bad }, { roll: bad, ...WOLVES, name: "T", every: 30 }, { name: "T", die: "1d4", rows: [{ range: [1, 4], foes: [{ monster: bad, count: 1 }] }], every: 30 }, { name: bad, ...WOLVES, every: 30 }, { name: "T", die: bad, rows: WOLVES.rows, every: 30 }, { every: bad }])
    refused(s, { op: "table", do: "set", route: "goat-path", ...a }, /./);
  for (const a of [{ ...TAVERN, battle: bad }, { ...TAVERN, to: bad }, { ...TAVERN, entry: bad }, { op: "route", do: "change", route: "goat-path", mode: bad }, { op: "route", do: "change", route: "goat-path", terrain: bad },
    { op: "node", do: "add", name: "V", image: "store-uploaded-0003", size: [5, 5], scale: bad, parent: bad }, { op: "node", do: "add", name: "V", image: "store-uploaded-0003", size: [5, 5], scale: bad, parent: "continent" }]) refused(s, a, /./);
});

test("a module's route on a table made here follows it when a new pack takes its id", () => {
  const made = { id: "on-the-road", name: "Mine", die: "1d4", rows: [{ range: [1, 4] }], added: true, edited: true };
  const theirs = { id: "mod/way", from: "mod/a", to: "mod/b", mode: "foot", miles: 1, encounters: { table: made.id, every: 30 } };
  const packs = { id: "road", from: "a", to: "b", mode: "foot", miles: 1, encounters: { table: made.id, every: 30 } };
  const next = { nodes: {}, routes: [structuredClone(theirs), structuredClone(packs)], tables: [{ id: made.id, name: "The pack's", die: "1d6", rows: [{ range: [1, 6] }] }] };
  carryEdits({ nodes: {}, routes: [], tables: [made] }, next, undefined);
  const now = next.tables.find((t) => t.name === "Mine").id;
  assert.notEqual(now, made.id);
  assert.deepEqual(next.routes.map((r) => r.encounters.table), [now, made.id]);
});
