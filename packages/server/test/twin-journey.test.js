// Travel W6 (docs/specs/travel.md, Decisions 6 and 12; #2150): a journey in twin worlds. What the DM alone knows (the name of a route nobody was shown and of the place it leads to, its encounter table, a creature nobody has
// met on the road or aboard, a crew hidden on the vessel) is in nothing a player is sent, and changes none of it. Through the table server, which lends the pack's maps for the vessel and the arrival.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { showPlace, showRoute } from "../../rules/src/known.js";
import { ROAD } from "../../rules/src/places.js";
import { view } from "../../rules/src/view.js";
import { unknown } from "../../rules/src/vision.js";
import { createAssets } from "../src/assets.js";
import { weigh } from "../src/table-import.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const base = ({ inPack = false, known = false } = {}) => ({
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-journey-")); dirs.push(dir); return worldAssets(() => createAssets({ dir })); },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    const p = w.pack = riverPack();
    p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" });
    p.routes.push({ id: "stream", from: "keep", to: { node: "port", pin: "p-tavern" }, mode: "boat", aboard: "barge", miles: 40, current: 3, hoursPerDay: 24 });
    delete p.routes[0].encounters; p.tables = [];
    // Both worlds of a pack test roll a table in secret, once, at the end of the tenth hour; what it holds is what differs. Both stop the road (players are told that much, #2361), for different reasons.
    if (inPack) { p.routes[0].encounters = { table: "plain-table", every: 600, roll: "engine" }; p.tables = [{ id: "plain-table", name: "Plain table", die: "1d20", rows: [{ range: [1, 20], scene: true }] }]; w.putIn(); }
    w.dm.say({ t: "world", pack: p });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
    for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
    w.must({ type: "loadMap", node: "keep" });
    if (known) assert.equal(showPlace(w.state, { node: "port", pin: "p-tavern" }), null);
  },
});
const events = (r, who, type) => r.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === type));
const dm = (act) => ({ by: "dm", act });
const pats = (act) => ({ by: "Pat", act, allowError: true });
const onTheRoad = [
  dm({ type: "journey", route: "road" }), { by: "Pat", act: { type: "say", as: "fighter", text: "Off we go." } },
  pats({ type: "journeyStep", hours: 3 }), pats({ type: "journey", route: "road" }), pats({ type: "journeyEnd", arrive: "now" }), pats({ type: "leave" }), pats({ type: "loadMap", node: "port" }),
  dm({ type: "journeyStep", hours: 2 }), dm({ type: "check", actor: "rogue", skill: "perception", dc: 10 }), dm({ type: "journeyStep" }), dm({ type: "journeyStep", push: true }), dm({ type: "rest" }),
  dm({ type: "journeyStep", hours: 1, pace: "slow" }), dm({ type: "journeyEnd", arrive: false }), { by: "dm", send: { t: "undo" } }, { by: "Sam", send: { t: "history", types: ["journeyBegan", "journeyed", "journeyPace", "journeyEnded", "manual"] } },
];
const CANARY = /CANARY/;

test("a journey on a route nobody was shown, to a place nobody knows: its name, the place's, its terrain and its encounter table change nothing a player is sent (twin)", () => {
  const res = twin({ ...base({ inPack: true }), steps: onTheRoad }, (w) => {
    const p = w.pack, r = p.routes[0];
    p.nodes.find((n) => n.id === "port").name = "CANARY city"; p.nodes.find((n) => n.id === "port").pins[0].name = "CANARY pin";
    Object.assign(r, { name: "CANARY road", terrain: "coastal", encounters: { table: "canary-table", every: 600, roll: "engine" } });
    p.tables = [{ id: "canary-table", name: "CANARY table", die: "1d20", rows: [{ range: [1, 20], text: "CANARY wolves", foes: [{ monster: "wolf", count: "1d4+1" }] }] }];
  });
  for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) {
    assert.ok(events(r, who, "journeyBegan").length >= 1 && events(r, who, "journeyed").length >= 3 && events(r, who, "save").length >= 4, "the journey was played");
    assert.ok(!CANARY.test(JSON.stringify(r.raw[who])) && !JSON.stringify(r.raw[who]).includes(ROAD));
  }
  assert.ok(events(res.hidden, "dm", "manual").some((e) => /CANARY road has an encounter table/.test(e.text)), "the hidden case happened");
  assert.equal(events(res.hidden, "dm", "encounterCheck")[0].stop, "fight", "the table was rolled in secret and found the wolves"); assert.equal(events(res.plain, "dm", "encounterCheck")[0].stop, "scene");
});

for (const route of ["road", "stream"]) for (const state of ["alive", "dead", "gone"]) {
  test(`a creature nobody knows of ${route === "road" ? "on the road" : "aboard"} (${state}) changes nothing a player is sent of the journey or the arrival (twin)`, () => {
    let was = false;
    const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
    const put = (w, name) => w.must({ type: "spawn", monster: "goblin-warrior", at: route === "road" ? { q: 5, r: 1 } : { q: 2, r: 2 }, name, hidden: true });
    const res = twin({ ...base({ known: true }), steps: [
      dm({ type: "journey", route }), dm({ type: "journeyStep", hours: 2 }), { by: "Sam", act: { type: "say", as: "cleric", text: "Quiet out here." } },
      dm({ type: "journeyStep", hours: 1 }), dm({ type: "journeyEnd", arrive: "time" }), { by: "Pat", send: { t: "history", types: ["journeyBegan", "journeyed", "arrived"] } },
    ] }, {
      at: 1,
      hide: (w) => { put(w, "Lurker"); const e = byName(w, "Lurker"); was = unknown(w.state, e); if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") delete w.state.entities[e.id]; },
      plain: (w) => { put(w, "Burnt"); delete w.state.entities[byName(w, "Burnt").id]; },
    });
    assert.ok(was, "the hidden case happened: the party did not know of it");
    for (const who of ["Pat", "Sam"]) { assert.ok(events(res.hidden, who, "arrived").length >= 1); assert.ok(!/Lurker/.test(JSON.stringify(res.hidden.raw[who]))); }
    assert.equal(events(res.hidden, "dm", "manual").some((e) => /Lurker/.test(e.text)), route === "road" && state === "alive", "the DM is told who stayed on the road");
  });
}

test("a saved table on the road weighs in, and the road without a journey does not", () => {
  let s = null;
  twin({ ...base(), final: false, steps: [dm({ type: "journey", route: "road" }), (w) => { s = structuredClone(w.state); }] }, () => {});
  const caps = { levels: 100, nodes: 400, parked: 400, tiles: 1e6, timeline: 1e6, road: ROAD };
  assert.equal(s.place, ROAD); assert.equal(weigh(s, caps), null);
  assert.match(weigh({ ...s, journey: null }, caps), /a place its world does not have/); assert.match(weigh({ ...s, journey: { route: 1 } }, caps), /journey in this file/);
});

// #2183: a player's journey says which way the route is gone (`dir`), only with a route they are sent: one they know, between places they know. The hidden world has the same road written the
// other way round, so that the same trip is gone "back" in it and "to" in the plain one: with no route sent, no player may be told which.
const reversed = (w) => Object.assign(w.pack.routes[0], { from: { node: "port", pin: "p-tavern" }, to: { node: "keep", entry: "gate" }, back: { node: "port", pin: "p-tavern" } });
const setOut = [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep", hours: 3 }), { by: "Sam", send: { t: "history", types: ["journeyBegan", "journeyed"] } }, dm({ type: "journeyEnd", arrive: false })];
for (const [state, shown] of [["a route nobody was shown, to a place nobody knows", false], ["a shown route to a place nobody knows", true]]) {
  test(`which way the way is gone is told of no journey: ${state} (twin)`, () => {
    const ways = [];
    const b = base({ inPack: true });
    const res = twin({
      ...b,
      setup(w) { b.setup(w); if (shown) assert.equal(showRoute(w.state, { route: "road" }), null); },
      steps: [...setOut.slice(0, 2), { by: "dm", send: { t: "history", types: ["journeyBegan"] } }, ...setOut.slice(2)],
    }, { hide: reversed });
    for (const r of [res.plain, res.hidden]) {
      for (const who of ["Pat", "Sam"]) { assert.ok(events(r, who, "journeyed").length >= 1, "the journey was played"); assert.ok(!/"dir":/.test(JSON.stringify(r.raw[who]))); }
      ways.push(JSON.stringify(r.raw.dm).match(/"dir":"(to|back)"/)?.[1]);
    }
    assert.deepEqual(ways, ["to", "back"], "the hidden case happened: the way differs");
  });
}

// #2187: a way is named by a pin only between two spots of one map, and only for those who were told of the pin; one that joins two places is named by the place. Here they know the city and not the spot on it.
const city = (w) => assert.equal(showPlace(w.state, { node: "port" }), null);
const renamed = { hide: (w) => { w.pack.nodes.find((n) => n.id === "port").pins[0].name = "CANARY pin"; w.state.world.nodes.port.pins[0].name = "CANARY pin"; }, plain: () => {} };
const bases = () => { const b = base(); return { ...b, setup(w) { b.setup(w); city(w); } }; };
const clean = (res) => { for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) assert.ok(!CANARY.test(JSON.stringify(r.raw[who]))); };

test("setting out from another place to a pin nobody was shown: the road is headed by the place, and the pin's name is told to no player (twin)", () => {
  const res = twin({ ...bases(), steps: [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep", hours: 3 }), { by: "Pat", send: { t: "history", types: ["journeyBegan", "journeyed"] } }] }, renamed);
  clean(res);
  assert.ok(JSON.stringify(res.hidden.raw.Pat).includes("On the road to The port city"), "they are told the place");
  assert.ok(events(res.hidden, "dm", "journeyBegan").some((e) => e.place === "The port city"), "set out for the place, not the spot in it");
  assert.ok(CANARY.test(JSON.stringify(res.hidden.raw.dm)), "the hidden case happened");
});

test("setting out between two spots of one map to one nobody was shown: the road has no name for them (twin)", () => {
  const b = base();
  const spots = {
    ...b,
    setup(w) {
      b.setup(w);
      w.pack.nodes.find((n) => n.id === "port").pins.push({ id: "p-docks", at: [200, 200], name: "The docks" });
      w.pack.routes.push({ id: "lane", node: "port", from: "p-tavern", to: "p-docks", mode: "foot", miles: 48 });
      w.dm.say({ t: "world", pack: w.pack });
      assert.equal(w.last("dm", "error")?.error, undefined);
      w.must({ type: "loadMap", node: "port" }); w.must({ type: "jump", pin: "p-tavern" });
    },
  };
  const hide = (w) => { w.state.world.nodes.port.pins.find((p) => p.id === "p-docks").name = "CANARY docks"; };
  const res = twin({ ...spots, steps: [dm({ type: "journey", route: "lane" }), dm({ type: "journeyStep", hours: 3 })] }, { hide, plain: () => {} });
  clean(res);
  assert.ok(JSON.stringify(res.hidden.raw.Pat).includes('"On the road"'), "they are told only that they travel");
  assert.ok(events(res.hidden, "dm", "journeyBegan").some((e) => e.place === "CANARY docks"), "the DM is told the spot: the hidden case happened");
});

test("a way being travelled to a spot nobody was shown is sent to no player, however it is written (twin)", () => {
  const b = base();
  const lane = {
    ...b,
    setup(w) {
      b.setup(w);
      w.pack.nodes.find((n) => n.id === "port").pins.push({ id: "p-docks", at: [200, 200], name: "The docks" });
      w.pack.routes.push({ id: "lane", from: { node: "port", pin: "p-tavern" }, to: { node: "port", pin: "p-docks" }, mode: "foot", miles: 48 });
      w.dm.say({ t: "world", pack: w.pack });
      assert.equal(w.last("dm", "error")?.error, undefined);
      w.must({ type: "loadMap", node: "port" }); w.must({ type: "jump", pin: "p-tavern" });
    },
  };
  const res = twin({ ...lane, steps: [dm({ type: "journey", route: "lane" }), dm({ type: "journeyStep", hours: 3 })] }, { hide: (w) => { const r = w.state.world.routes.find((x) => x.id === "lane"); r.name = "CANARY lane"; }, plain: () => {} });
  clean(res);
  assert.ok(events(res.hidden, "dm", "journeyBegan").some((e) => e.name === "CANARY lane"), "the hidden case happened");
});

test("the DM shows the pin on the way: the journey is sent from then on, under the id the way keeps once they arrive", () => {
  const b = base();
  let during = null, before = null, after = null;
  twin({
    ...b, final: false,
    setup(w) {
      b.setup(w);
      w.pack.nodes.find((n) => n.id === "port").pins.push({ id: "p-docks", at: [200, 200], name: "The docks" });
      w.pack.routes.push({ id: "lane", node: "port", from: "p-tavern", to: "p-docks", mode: "foot", miles: 48 });
      w.dm.say({ t: "world", pack: w.pack });
      w.must({ type: "loadMap", node: "port" }); w.must({ type: "jump", pin: "p-tavern" });
    },
    steps: [
      dm({ type: "journey", route: "lane" }), (w) => { before = view(w.t.state, { role: "player", userId: w.ids.Pat }); },
      dm({ type: "atlasEdit", op: "pin", do: "show", node: "port", pin: "p-docks" }), (w) => { during = view(w.t.state, { role: "player", userId: w.ids.Pat }); },
      dm({ type: "journeyEnd", arrive: "now" }), (w) => { after = view(w.t.state, { role: "player", userId: w.ids.Pat }); },
    ],
  }, () => {});
  assert.equal(before.journey, undefined, "they see only that they travel");
  assert.ok(during.journey && during.atlas.routes.some((r) => r.id === during.journey.route), "the way and how far");
  assert.equal(after.atlas.routes.find((r) => r.to?.pin && r.id === during.journey.route)?.id, during.journey.route);
});
