// Fights at any level (docs/specs/travel.md, Decision 7; build row W7): the "Fight here" chooser's data, a site made for a fight and left again, foes at the encounter distance, and an encounter check on the road.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, fightChoices } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import { fightMap, STOCK_MAPS } from "../src/content/maps/index.js";
import { showPlace, showRoute } from "../src/known.js";
import { lintMap } from "../src/map.js";
import { arrivalSpots, pinOf } from "../src/places.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { fillMap, indexOf, loadWorld, nodeMapOf, TRAVEL_TERRAIN } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, PARTY = ["fighter", "rogue", "cleric", "wizard"];
const json = (x) => JSON.stringify(x);
const of = (ev, type) => ev.filter((e) => e.type === type);
function table(edit = () => {}, seed = 5) {
  const pack = riverPack();
  edit(pack);
  const s = newGame(seed);
  for (const e of Object.values(s.entities)) if (e.side !== "party") delete s.entities[e.id];
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  for (const id of PARTY) s.entities[id].owner = "pat";
  const run = (action, ctx = DM) => apply(s, fillMap(s, action, pack, ctx.role), { ...ctx, nodeMap: (id) => nodeMapOf(s, id, pack) });
  const ok = (action, ctx) => { const r = run(action, ctx); assert.ok(r.ok, `${json(action).slice(0, 200)}: ${r.error}`); return r.events; };
  const no = (action, words, ctx) => { const before = json(s), r = run(action, ctx); assert.equal(r.ok, false, `${json(action).slice(0, 200)} should be refused`); assert.match(r.error, words); assert.equal(json(s), before, "a refused action changes nothing"); };
  return { s, pack, ok, no };
}
const SITE = { type: "nodeAdd", node: { site: true } };
const atPort = (g) => { g.ok({ type: "loadMap", node: "port" }); g.ok({ type: "place", who: PARTY, node: "port", pin: "p-tavern" }); return g; };

test("every stock map has a terrain, and a near and a far end beside it that five can be set down at; the map itself is unchanged", () => {
  for (const m of STOCK_MAPS) {
    assert.ok(m.terrain.length && m.terrain.every((t) => TRAVEL_TERRAIN.includes(t)), m.id);
    assert.equal(m.map.entries, undefined);
    const f = fightMap(m.id);
    assert.deepEqual(lintMap(f), []); assert.deepEqual(f.entries.map((e) => e.kind), ["near", "far"]);
    const near = arrivalSpots(f, 5, "near").spots, far = arrivalSpots(f, 5, "far").spots;
    assert.deepEqual(arrivalSpots(f, 5).spots, arrivalSpots(m.map, 5).spots, "arriving by no entry is as before");
    assert.ok(gridOf(f).dist(near[0], far[0]) * 5 >= 40, m.id);
  }
  assert.equal(fightMap("constructor"), null);
});

test("the chooser on the city plan: the pin's own battle map, then the maps bound to the pin and the plan, then the stock maps of its terrain", () => {
  const { s, ok } = atPort(table((p) => { p.maps["street-map"] = structuredClone(p.maps["keep-map"]); const port = p.nodes.find((n) => n.id === "port"); port.battle = ["street-map"]; port.pins.push({ id: "p-square", at: [300, 300], name: "The square" }); }));
  let c = fightChoices(s);
  assert.deepEqual([c.pin, c.terrain], ["p-tavern", "urban"]);
  assert.deepEqual(c.bound.map((x) => [x.kind, x.node ?? x.bound]), [["place", "tavern"], ["map", "street-map"]]);
  assert.deepEqual(c.stock.map((x) => x.stock).slice(0, 3), ["tavern", "keep", "undercroft"]); assert.equal(c.stock.length, STOCK_MAPS.length); assert.ok(!c.stock[3].fits);
  ok({ type: "jump", pin: "p-square", minutes: 0 });
  c = fightChoices(s); assert.deepEqual(c.bound.map((x) => x.bound), ["street-map"]);
  ok({ type: "loadMap", node: "keep" }); assert.equal(fightChoices(s), null, "a battle map is fought on as it is");
});

test("a fight called on the city plan: the group drops into the bound map, and leaving returns it to its pin with the clock moved by the rounds alone; the site is gone", () => {
  const { s, ok, no } = atPort(table((p) => { p.maps["street-map"] = fightMap("undercroft"); p.nodes.find((n) => n.id === "port").battle = ["street-map"]; }));
  no({ type: "startEncounter", center: { q: 0, r: 0 } }, /not a battle map/);
  no({ ...SITE, bound: "keep-map" }, /No map "keep-map" is bound/); no({ ...SITE, stock: "nowhere" }, /no stock map/); no(SITE, /Choose a map/); no({ ...SITE, stock: "tavern" }, /no such place/, PAT);
  no({ ...SITE, stock: "tavern", bound: "street-map" }, /Choose one map/); no({ ...SITE, stock: "tavern", foes: [{ monster: "constructor" }] }, /no monster/);
  const nodes = Object.keys(s.world.nodes), t0 = s.clock;
  let ev = ok({ ...SITE, bound: "street-map", foes: [{ monster: "wolf", count: 2 }] });
  const site = s.place; assert.ok(s.world.nodes[site].site); assert.equal(s.world.nodes[site].parent, "port"); assert.equal(s.map.grid, "square"); assert.equal(s.map.name, "A tavern");
  assert.ok(s.encounter); assert.equal(s.encounter.order.length, 6);
  const far = arrivalSpots(s.map, 1, "far").spots[0], wolf = Object.values(s.entities).find((e) => e.tpl === "wolf"); assert.deepEqual([wolf.pos.q, wolf.pos.r], [far.q, far.r]);
  no({ type: "leave" }, /fight/);
  for (let i = 0; i < 7; i++) ok({ type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  ok({ type: "endEncounter" }); const t1 = s.clock; assert.ok(t1 > t0 && t1 - t0 < 1, "a round or two of six seconds");
  assert.ok(!json(view(s, PAT)).includes('"near"') && !json(view(s, PAT).atlas).includes("near side"));
  ev = ok({ type: "leave" });
  assert.equal(s.place, "port"); assert.equal(s.clock, t1); for (const id of PARTY) assert.equal(pinOf(s, id), "p-tavern");
  assert.deepEqual(Object.keys(s.world.nodes), nodes); assert.deepEqual(Object.keys(s.parked), []); assert.equal(Object.values(s.entities).length, 4);
  assert.equal(of(ev, "placeForgotten").length, 1); assert.equal(of(viewEvents(ev, s, PAT), "placeForgotten").length, 0);
});

test("a site is kept with keep: a place with a pin beside theirs, as they left it; and it stays while someone of the party is left in it", () => {
  const { s, ok, no } = atPort(table());
  no({ type: "leave", keep: true }, /for a place made for a fight/);
  ok({ ...SITE, node: { site: true, name: "The alley" }, stock: "tavern", foes: [{ monster: "wolf" }], start: false });
  assert.equal(s.encounter, null); const id = s.place, wolf = Object.values(s.entities).find((e) => e.tpl === "wolf");
  ok({ type: "leave", keep: true });
  assert.equal(s.world.nodes[id].site, undefined); assert.ok(s.parked[id].entities[wolf.id]);
  const pin = s.world.nodes.port.pins.find((p) => p.to === id); assert.ok(pin.added); assert.equal(pin.name, "The alley"); assert.equal(pinOf(s, "fighter"), "p-tavern");
  ok({ type: "enter", pin: pin.id }); assert.equal(s.place, id); assert.ok(s.entities[wolf.id]);
  ok({ type: "leave" }); assert.ok(s.parked[id], "a kept place is not thrown away");
  ok({ ...SITE, stock: "cave" }); const b = s.place;
  ok({ type: "leave", who: ["fighter", "rogue"] }); assert.ok(s.parked[b].entities.cleric, "the site waits for those still in it");
  ok({ type: "goTo", node: b }); ok({ type: "leave" }); assert.equal(s.world.nodes[b], undefined); assert.equal(Object.keys(s.entities).length, 4);
});

test("the party at two pins: the DM names who fights, and the rest stay where they are", () => {
  const { s, ok, no } = atPort(table((p) => { p.nodes.find((n) => n.id === "port").pins.push({ id: "p-square", at: [300, 300], name: "The square" }); }));
  ok({ type: "jump", pin: "p-square", who: ["wizard"], minutes: 0 });
  no({ ...SITE, stock: "tavern" }, /different pins/);
  ok({ ...SITE, stock: "tavern", who: ["fighter", "rogue", "cleric"] });
  assert.ok(s.parked.port.entities.wizard); ok({ type: "leave" }); assert.equal(pinOf(s, "wizard"), "p-square"); assert.equal(pinOf(s, "cleric"), "p-tavern");
});

// ---------- on the road ----------
const road = (roll, rows = null, over = {}) => (p) => { Object.assign(p.routes[0], { terrain: "forest", road: true }, over); p.routes[0].encounters.roll = roll; if (rows) p.tables[0].rows = rows; };
const WOLVES = [{ range: [1, 20], text: "Wolves on the road.", foes: [{ monster: "wolf", count: "1d4+1" }] }];
const setOut = (g) => { g.ok({ type: "loadMap", node: "keep" }); g.ok({ type: "journey", route: "road" }); return g; };
const wolves = (s) => Object.values(s.entities).filter((e) => e.tpl === "wolf");

test("a seeded check finds wolves by the pack's own table: 1d4+1 of them 2d8 x 10 feet away on the forest road; nothing of it reaches a player before the fight, and the journey goes on after it", () => {
  const counts = new Set();
  let nothing = 0, met = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = setOut(table(road("engine"), seed)), { s, ok, no } = g, t0 = s.clock;
    const ev = ok({ type: "journeyStep", hours: 4 }), c = of(ev, "encounterCheck");
    assert.equal(c.length, 1); assert.equal(s.journey.done, 240);
    const seen = json([viewEvents(ev, s, PAT), view(s, PAT)]);
    assert.ok(!/encounterCheck|wolf|Wolves|merchant|axle|road-table/i.test(seen)); if (view(s, PAT).journey) assert.equal(view(s, PAT).journey.stopped, view(s, PAT).roadStopped === true, "the two say the same (#2361)");
    if (c[0].stop !== "fight") { nothing++; assert.equal(s.journey.stopped, c[0].stop); continue; }
    met++;
    assert.ok(c[0].roll >= 15 && c[0].roll <= 18); assert.equal(s.journey.stopped, "fight");
    no({ type: "journeyFight" }, /Choose a map/); no({ type: "journeyFight", stock: "forest-road" }, /DM/, PAT); no({ type: "journeyFight", bound: "tavern-map" }, /bound/);
    const choices = fightChoices(s); assert.deepEqual(choices.bound.map((x) => x.bound), ["forest-road"]); assert.equal(choices.stock[0].stock, "forest-road");
    const scene = s.scene.id, on = ok({ type: "journeyFight", bound: "forest-road" }), put = of(on, "foesPlaced")[0];
    assert.equal(wolves(s).length, put.ids.length); assert.ok(put.ids.length >= 2 && put.ids.length <= 5); counts.add(put.ids.length);
    assert.ok(put.feet >= 20 && put.feet <= 160 && put.feet % 10 === 0); assert.equal(put.far, false);
    const from = arrivalSpots(s.map, 1, "near").spots[0], G = gridOf(s.map);
    for (const w of wolves(s)) assert.ok(Math.abs(G.dist(from, w.pos) * 5 - put.feet) <= 15, `${G.dist(from, w.pos) * 5} for ${put.feet}`);
    assert.ok(s.encounter); assert.equal(s.encounter.order.length, 4 + put.ids.length); assert.ok(json(view(s, PAT)).includes("wolf"));
    no({ type: "journeyStep" }, /fight/); ok({ type: "endEncounter" }); no({ type: "journeyStep" }, /journeyResume/); no({ type: "journeyEnd", arrive: "now" }, /journeyResume/); no({ type: "leave" }, /journeyResume/);
    const site = s.place; ok({ type: "journeyResume" });
    assert.equal(s.scene.id, scene); assert.equal(s.scene.open, true); assert.equal(s.world.nodes[site], undefined); assert.equal(wolves(s).length, 0); assert.ok(!Object.hasOwn(s.parked, site));
    assert.deepEqual([s.journey.done, s.journey.stopped, s.journey.wayside], [240, null, null]); assert.ok(s.clock >= t0 + 240 && s.clock < t0 + 241);
    ok({ type: "journeyEnd", arrive: "now" }); assert.equal(s.place, "port");
  }
  assert.ok(met >= 3 && nothing >= 3 && counts.size >= 2, `${met} met, ${nothing} not`);
});

test("checks fall every so many minutes of travel, not at the arrival; travelling on passes by what was found; a scene row stops them with its words for the DM", () => {
  const { s, ok } = setOut(table(road("engine", [{ range: [1, 20], text: "A merchant with a broken axle.", scene: true }])));
  for (const at of [240, 480]) {
    const ev = ok({ type: "journeyStep" }); assert.deepEqual([s.journey.done, s.journey.stopped], [at, "scene"]);
    assert.ok(of(ev, "manual").some((e) => e.partial && /broken axle/.test(e.text))); assert.ok(!json(viewEvents(ev, s, PAT)).includes("axle"));
  }
  ok({ type: "rest" }); ok({ type: "journeyStep" }); assert.equal(s.journey.done, 720);
  const ev = ok({ type: "journeyStep" }); assert.equal(s.place, "port"); assert.equal(of(ev, "encounterCheck").length, 0, "none at the arrival, 960");
});

test("roll open: players are sent the roll and the row's words, not its foes; roll dm: the engine stops and reminds, and rolls nothing; no roll: no checks", () => {
  let g = setOut(table(road("open", WOLVES))), ev = g.ok({ type: "journeyStep" });
  const got = of(viewEvents(ev, g.s, PAT), "encounterCheck"); assert.equal(got.length, 1); assert.deepEqual(Object.keys(got[0]).sort(), ["dice", "roll", "text", "type"]);
  g = setOut(table(road("dm", WOLVES))); ev = g.ok({ type: "journeyStep" });
  assert.deepEqual([g.s.journey.done, g.s.journey.stopped], [240, "check"]); assert.equal(of(ev, "encounterCheck").length, 0); assert.ok(of(ev, "manual").some((e) => e.partial && /roll 1d20/.test(e.text)));
  g.ok({ type: "journeyFight", stock: "forest-road", row: 0, start: false }); assert.ok(wolves(g.s).length >= 2); assert.equal(g.s.encounter, null);
  g.ok({ type: "journeyResume", keep: true }); assert.equal(Object.values(g.s.parked).filter((x) => Object.values(x.entities).some((e) => e.tpl === "wolf")).length, 1);
  g = setOut(table(road(undefined, WOLVES))); g.ok({ type: "journeyStep" }); assert.equal(g.s.journey.done, 480);
});

test("the encounter distance on squares: the undercroft, underground; a map too small for it puts them at its far end and says so", () => {
  let exact = 0, small = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { s, ok } = setOut(table(road("engine", WOLVES, { terrain: "underdark" }), seed)); ok({ type: "journeyStep" });
    const ev = ok({ type: "journeyFight", stock: "undercroft", start: false }), put = of(ev, "foesPlaced")[0], G = gridOf(s.map), from = arrivalSpots(s.map, 1, "near").spots[0];
    const d = G.dist(from, wolves(s)[0].pos) * 5;
    if (put.far) { small++; assert.ok(put.feet > 100 && d === 100); assert.ok(of(ev, "manual").some((e) => e.partial && /not that long/.test(e.text))); } else { exact++; assert.ok(Math.abs(d - put.feet) <= 20, `${d} for ${put.feet}`); }
  }
  assert.ok(exact >= 4); 
  const g = setOut(table(road("engine", WOLVES, { terrain: "grassland" }), 3)); g.ok({ type: "journeyStep" });
  const ev = g.ok({ type: "journeyFight", stock: "undercroft", start: false }); assert.ok(small || of(ev, "foesPlaced")[0].far);
});

test("aboard a vessel the fight is on its own deck, and another map may still be chosen", () => {
  const { s, ok, no } = table((p) => { p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" }); p.tables[0].rows = WOLVES;
    p.routes.push({ id: "stream", from: "keep", to: { node: "port", pin: "p-tavern" }, mode: "boat", aboard: "barge", miles: 40, current: 3, hoursPerDay: 24, encounters: { table: "road-table", every: 60, roll: "engine" } }); });
  ok({ type: "loadMap", node: "keep" }); ok({ type: "journey", route: "stream" }); no({ type: "journeyResume" }, /on the way already/);
  ok({ type: "journeyStep" }); assert.equal(fightChoices(s).bound[0].kind, "aboard");
  ok({ type: "journeyFight" }); assert.equal(s.place, "barge"); assert.ok(s.encounter && wolves(s).length >= 2);
  ok({ type: "endEncounter" }); ok({ type: "journeyResume" }); for (const w of wolves(s)) ok({ type: "remove", actor: w.id });
  ok({ type: "journeyStep" }); assert.equal(s.journey.done, 120);
  ok({ type: "journeyFight", stock: "cave", foes: [] }); assert.notEqual(s.place, "barge"); assert.ok(s.parked.barge);
  ok({ type: "journeyResume" }); assert.equal(s.place, "barge"); ok({ type: "journeyEnd", arrive: "now" }); assert.equal(s.place, "port");
});

test("a row that asks for more foes than a fight is given, by number or by dice, is set down up to forty and the DM told how many were left out", () => {
  for (const [count, foes] of [[45, 45], ["10d10", null], ["99d999", null]]) {
    const { s, ok } = setOut(table(road("engine", [{ range: [1, 20], text: "A great pack.", foes: [{ monster: "wolf", count }] }])));
    ok({ type: "journeyStep" }); assert.equal(s.journey.stopped, "fight");
    const ev = ok({ type: "journeyFight", stock: "forest-road" }), note = of(ev, "manual").find((e) => e.name === "Foes left out");
    assert.equal(wolves(s).length, 40); assert.ok(s.encounter); assert.ok(note.partial);
    if (foes) assert.match(note.text, /^5 of the foes were not set down: Wolf, 5 of 45/); else { const [, n, all] = /(\d+) of (\d+)\. /.exec(note.text); assert.equal(Number(all) - Number(n), 40); }
    assert.ok(!json(viewEvents(ev, s, PAT)).includes("not set down"));
  }
  const pack = riverPack(); pack.tables[0].rows[1].foes[0].count = 50; assert.ok(loadWorld(pack).ok); pack.tables[0].rows[1].foes[0].count = 51; assert.ok(!loadWorld(pack).ok);
});

test("a fight at the end of the day, or once the DM has stopped them, goes back to that stop, and players are told of it all along", () => {
  for (const how of ["day", "dm"]) {
    const g = setOut(table((p) => { road("engine", WOLVES)(p); p.routes[0].encounters.every = how === "day" ? 480 : 600; })), { s, ok } = g; assert.equal(showRoute(s, { route: "road" }), null); assert.equal(showPlace(s, { node: "port", pin: "p-tavern" }), null);
    ok(how === "day" ? { type: "journeyStep" } : { type: "journeyEnd", arrive: false }); assert.equal(s.journey.stopped, how === "day" ? "fight" : "dm");
    assert.equal(view(s, PAT).journey.stopped, true);
    ok({ type: "journeyFight", stock: "forest-road", foes: [{ monster: "wolf" }], start: false }); assert.equal(view(s, PAT).journey.stopped, true);
    ok({ type: "journeyResume" }); assert.equal(s.journey.stopped, how); assert.equal(view(s, PAT).journey.stopped, true);
  }
});

test("players are told that the road has stopped, the same for anything a check stops it for, and not off the road (#2361)", () => {
  for (const row of [{ foes: [{ monster: "wolf" }] }, { scene: true }]) {
    const g = setOut(table(road("engine", [{ range: [1, 20], ...row }])));
    assert.equal(view(g.s, PAT).roadStopped, undefined);
    g.ok({ type: "journeyStep", hours: 4 }); assert.equal(view(g.s, PAT).roadStopped, true); assert.equal(view(g.s, PAT).journey?.stopped ?? false, false);
    g.ok({ type: "journeyFight", stock: "forest-road", foes: [{ monster: "wolf" }], start: false }); assert.equal(view(g.s, PAT).roadStopped, undefined, "they are at the place of it");
    g.ok({ type: "journeyResume" }); assert.equal(view(g.s, PAT).roadStopped, undefined);
  }
});

test("the party taken to a navigation map stands at the pin the DM names (#2361)", () => {
  const { s, ok, no } = table();
  no({ type: "loadMap", node: "continent", pin: "nowhere" }, /no pin/);
  ok({ type: "loadMap", node: "continent", pin: "p-port" });
  for (const id of PARTY) assert.equal(pinOf(s, id), "p-port");
});

test("a route they know tells the same pair for every stop: a check's foes or meeting, the DM's own check, the day's end and the DM's word (#2361)", () => {
  const pair = (g) => [view(g.s, PAT).journey.stopped, view(g.s, PAT).roadStopped];
  const known = (g) => { assert.equal(showPlace(g.s, { node: "port", pin: "p-tavern" }), null); assert.equal(showRoute(g.s, { route: "road" }), null); return setOut(g); };
  const nothing = [{ range: [1, 20] }];
  for (const [how, roll, rows, action] of [["foes", "engine", WOLVES, { type: "journeyStep", hours: 4 }], ["a meeting", "engine", [{ range: [1, 20], scene: true }], { type: "journeyStep", hours: 4 }],
    ["the DM's check", "dm", nothing, { type: "journeyStep", hours: 4 }], ["the day's end", "engine", nothing, { type: "journeyStep" }], ["the DM's word", "engine", nothing, { type: "journeyEnd", arrive: false }]]) {
    const g = known(table(road(roll, rows)));
    assert.deepEqual(pair(g), [false, undefined], how);
    g.ok(action);
    assert.deepEqual(pair(g), [true, true], how);
  }
});

test("aboard, a fight the DM calls ends the wait only once the players see something of it (#2361)", () => {
  const vessel = (p) => { p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" }); p.tables[0].rows = WOLVES;
    p.routes.push({ id: "stream", from: "keep", to: { node: "port", pin: "p-tavern" }, mode: "boat", aboard: "barge", miles: 40, current: 3, hoursPerDay: 24, encounters: { table: "road-table", every: 60, roll: "engine" } }); };
  for (const [more, stopped] of [[{ hidden: true, start: false }, true], [{ hidden: true }, true], [{ foes: [] }, true], [{}, undefined], [{ start: false }, undefined]]) {
    const g = table(vessel); g.ok({ type: "loadMap", node: "keep" }); g.ok({ type: "journey", route: "stream" }); g.ok({ type: "journeyStep" });
    assert.equal(view(g.s, PAT).roadStopped, true);
    g.ok({ type: "journeyFight", ...more });
    assert.equal(view(g.s, PAT).roadStopped, stopped, JSON.stringify(more));
    if (stopped) { g.ok({ type: "journeyResume" }); assert.equal(view(g.s, PAT).roadStopped, undefined, "they travel on"); }
  }
});

test("an ambush asked for close (`close`, #2367): the foes stand at most 30 feet off whatever was rolled, a melee hero can be beside one in the first turn, and the arena keeps its usual size", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { s, ok, no } = setOut(table(road("engine", WOLVES), seed)); ok({ type: "journeyStep", hours: 4 }); if (s.journey.stopped !== "fight") continue;
    no({ type: "journeyFight", stock: "forest-road", close: "yes" }, /"close" is true or false/);
    const put = of(ok({ type: "journeyFight", stock: "forest-road", close: true }), "foesPlaced")[0], G = gridOf(s.map), from = arrivalSpots(s.map, 1, "near").spots[0];
    assert.ok(put.feet <= 30 && !put.far, `${put.feet}`);
    const near = Math.min(...wolves(s).map((w) => G.dist(from, w.pos) * 5));
    assert.ok(near <= 35, `the nearest wolf is ${near} feet off`);      // 30 feet of Speed and 5 of reach
    for (const w of wolves(s)) assert.ok(G.dist(from, w.pos) * 5 <= 45);
    assert.ok(Object.keys(s.encounter.arena).length > 100, "the usual arena (radius 6), not one drawn tight round them");
  }
  // "Fight here" at a pin has no rolled distance: without `close` the foes are at the map's far end.
  for (const close of [false, true]) {
    const { s, ok } = atPort(table());
    ok({ type: "nodeAdd", node: { site: true }, stock: "forest-road", foes: [{ monster: "wolf" }], ...(close ? { close } : {}) });
    const G = gridOf(s.map), d = G.dist(arrivalSpots(s.map, 1, "near").spots[0], wolves(s)[0].pos) * 5;
    assert.ok(close ? d <= 35 : d >= 100, `${close}: ${d}`);
  }
});
