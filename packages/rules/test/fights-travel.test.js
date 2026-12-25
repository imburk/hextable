// Fights at any level (docs/specs/travel.md, Decision 7; build row W7): the "Fight here" chooser's data, a site made for a fight and left again, foes at the encounter distance, and an encounter check on the road.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, fightChoices } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import { fightMap, STOCK_MAPS } from "../src/content/maps/index.js";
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
