// #2357 (docs/specs/travel.md, Decisions 12 and 13): the DM gives a pin the players know a battle map and a route they know an encounter table, in twin worlds. Nothing of either is in anything a player is sent,
// and neither changes what they are sent. Through the table server. (The guard is `view-places.js`, which sends a pin and a route by the fields it names.)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import cave from "../../rules/src/content/maps/cave.js";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { playerPin, showPlace, showRoute } from "../../rules/src/known.js";
import { madeKey } from "../../rules/src/worldpack.js";
import { createAssets } from "../src/assets.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const base = {
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-atlas-tables-")); dirs.push(dir); const kept = createAssets({ dir }); return { ...worldAssets(() => kept), exportAssets: (code, state, first) => kept.pack(code, { first }) }; },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    w.dm.say({ t: "world", pack: riverPack() });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
    for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
    w.must({ type: "loadMap", node: "port" });
    w.must({ type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-tavern" });
    for (const pin of ["p-port", "p-keep"]) assert.equal(showPlace(w.state, { node: "continent", pin }), null);
    assert.equal(showPlace(w.state, { node: "keep" }), null);      // with these, both ends of the road
    assert.equal(showRoute(w.state, { route: "road" }), null);
  },
};
const edit = (more) => ({ type: "atlasEdit", ...more }), same = edit({ op: "scale", node: "port", feet: 120 });      // the scale it has: an edit that draws nothing
const rows = [{ range: [1, 3] }, { range: [4, 4], text: "CANARY ambush", foes: [{ monster: "goblin-warrior", count: 3 }] }];
const hidden = [
  { type: "nodeAdd", node: { name: "CANARY cellar", kind: "map", parent: "port" }, map: { ...structuredClone(cave), name: "CANARY cellar" } },
  edit({ op: "pin", do: "change", node: "port", pin: "p-tavern", battle: "canary-cellar" }),
  edit({ op: "pin", do: "add", node: "port", at: [40, 40], name: "CANARY yard", battle: "tavern" }),
  edit({ op: "table", do: "set", route: "road", table: "road-table", name: "CANARY road", die: "1d4", rows, every: 90, roll: "dm" }),
];
const steps = [
  { by: "Pat", act: edit({ op: "table", do: "remove", route: "road" }), allowError: true }, { by: "Sam", act: edit({ op: "pin", do: "change", node: "port", pin: "p-tavern", battle: null }), allowError: true },
  { by: "dm", act: same }, { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } }, { by: "Sam", send: { t: "history", types: ["atlasEdited", "time"] } },
];

test("a pin's battle map and a route's encounter table change nothing a player is sent (twin)", () => {
  let left = null, pin = null, route = null;
  const res = twin({ ...base, steps }, {
    hide: (w) => { for (const a of hidden) w.must(a); left = JSON.stringify(w.state.world); pin = w.state.world.nodes.port.pins[0]; route = w.state.world.routes[0]; },
    plain: (w) => { for (const _ of hidden) w.must(same); },
  });
  assert.deepEqual([pin.battle, route.encounters], [[madeKey("canary-cellar")], { table: "road-table", every: 90, roll: "dm" }], "the hidden case happened");
  assert.ok(left.includes("CANARY ambush"));
  for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) {
    const said = JSON.stringify(r.raw[who]);
    assert.ok(said.includes('"routes":[{') && said.includes("A tavern"), "they know the pin and the route");
    assert.ok(!/CANARY|canary|"battle":|"encounters":|"tables":/.test(said));
  }
});

// The map in play as a pin's fight map: a copy kept as a place, and nothing of its name, or a marker of the party at it, is sent.
test("the map in play kept with a pin as its fight map changes nothing a player is sent (twin)", () => {
  let made = null, place = "?";
  const loose = { ...base, setup(w) { base.setup(w); w.must({ type: "loadMap", map: { ...structuredClone(cave), name: "CANARY glade" } }); } };
  const res = twin({ ...loose, steps }, {
    hide: (w) => { w.must(edit({ op: "pin", do: "change", node: "port", pin: "p-tavern", battle: "@play" })); made = w.state.world.nodes["canary-glade"]; place = w.state.place ?? null; },
    plain: (w) => { w.must(same); },
  });
  assert.deepEqual([made?.parent, place], ["port", null], "the hidden case happened: a place, and the table not at it");
  for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) {
    const said = JSON.stringify(r.raw[who]);
    assert.ok(said.includes("A tavern"), "they know the pin");
    assert.ok(!/canary-glade|made-canary|"battle":/.test(said));
  }
});

// #2392: a player's "Go there" along a way that has an encounter table tells the DM alone that no check was rolled. With the table or without, what a player is sent is the same: views, patches, events,
// errors, message counts and sequence numbers.
test("a player's step along a way with an encounter table is sent the same as along one with none; only the DM is told (twin)", () => {
  const lane = { id: "lane", node: "continent", from: "p-keep", to: "p-port", name: "The lane", mode: "foot", miles: 16 };
  const walk = {
    ...base,
    setup(w) {
      const pack = riverPack();
      pack.routes.push(lane);
      w.dm.say({ t: "world", pack });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "loadMap", node: "continent" });
      w.must({ type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "continent", pin: "p-keep" });
      for (const pin of ["p-keep", "p-port"]) assert.equal(showPlace(w.state, { node: "continent", pin }), null);
      assert.equal(showRoute(w.state, { route: "lane" }), null);
    },
  };
  const go = (w) => ({ type: "jump", pin: playerPin(w.t.state, "continent", "p-port") });
  const res = twin({ ...walk, steps: [
    { by: "Pat", act: go },
    { by: "Pat", act: go, allowError: true },      // already there: the refusal too
    { by: "Sam", act: go },
    { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } },
    { by: "Sam", send: { t: "history", types: ["jumped", "time", "manual"] } },
  ] }, {
    hide: (w) => w.must(edit({ op: "table", do: "set", route: "lane", table: "road-table", name: "CANARY road", die: "1d4", rows, every: 90, roll: "engine" })),
    plain: (w) => w.must(edit({ op: "scale", node: "continent", miles: 25 })),
  });
  const notes = (w) => JSON.stringify(w.raw.dm).match(/That way has an encounter table, and no check was rolled/g) ?? [];
  assert.ok(notes(res.hidden).length > 0 && notes(res.plain).length === 0, "the DM is told, where there is a table");
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("went from The keep to The port city"), "who went where");
  for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) {
    const said = JSON.stringify(r.raw[who]);
    assert.ok(said.includes('"jumped"'), "they are told of the step");
    assert.ok(!/encounter table|encounterCheck|"encounters"|road-table|CANARY|no check/i.test(said));
  }
});
