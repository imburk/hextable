// Travel W5 (docs/specs/travel.md, Decisions 1, 4 and 12; build row W5): `jump` between the pins of a navigation map (a route's time, the scale's, the DM's minutes), the table rule `atlasMoves`, and the
// SRD's travel numbers (travelrules.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { knownOf, playerPin, showPlace, showRoute } from "../src/known.js";
import { pinOf, TRAVEL_LIMITS } from "../src/places.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { maxPace, routeMinutes, scaleMinutes } from "../src/travelrules.js";
import { view, viewEvents } from "../src/view.js";
import tavern from "../src/content/maps/tavern.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
function refused(s, action, words, ctx = DM) {
  const before = json(s), r = apply(s, action, ctx);
  assert.equal(r.ok, false, `${json(action)} should be refused`);
  assert.match(r.error, words);
  assert.equal(json(s), before, "a refused action changes nothing");
  return r;
}
// A city plan at 120 feet for each 100 pixels: the gate to the market is 1,250 pixels, so 1,500 feet; a ferry from the harbour to the temple.
function city() {
  const s = newGame(5), at = (id, x, y, more = {}) => ({ id, at: [x, y], name: `The ${id.slice(2)}`, ...more });
  s.world = { id: "river", name: "River", version: 1, hash: null, root: "land", tables: [],
    routes: [{ id: "ferry", node: "port", name: "The ferry", from: "p-harbour", to: "p-temple", mode: "boat", minutes: 20 }, { id: "tunnel", node: "port", name: "CANARY tunnel", from: "p-gate", to: "p-temple", mode: "foot", minutes: 2 },
      { id: "barge", node: "port", from: "p-gate", to: "p-harbour", mode: "boat", miles: 2, aboard: "boat", current: 3 }, { id: "flight", node: "port", from: "p-market", to: "p-temple", mode: "fly", miles: 1 }],
    nodes: {
      land: { id: "land", kind: "nav", scale: "world", name: "The land", miles: 25, pins: [at("p-port", 0, 0, { to: "port" }), at("p-far", 400, 0), at("p-near", 60, 0)] },
      port: { id: "port", kind: "nav", scale: "city", parent: "land", name: "The port", feet: 120, pins: [at("p-gate", 0, 0), at("p-market", 750, 1000), at("p-harbour", 0, 500), at("p-temple", 900, 0), at("p-inn", 100, 0, { to: "inn" })] },
      inn: { id: "inn", kind: "map", scale: "tactical", parent: "port", name: "The inn" },
      boat: { id: "boat", kind: "vessel", scale: "tactical", parent: "port", name: "Boat", vessel: "keelboat" },
    } };
  s.place = null; s.parked = {}; s.journey = null;
  for (const [id, o] of [["fighter", "pat"], ["rogue", "pat"], ["cleric", "sam"], ["wizard", "sam"]]) s.entities[id].owner = o;
  ok(apply(s, { type: "loadMap", node: "port" }, DM));
  ok(apply(s, { type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-gate" }, DM));
  for (const pin of ["p-market", "p-harbour", "p-temple", "p-inn"]) assert.equal(showPlace(s, { node: "port", pin }), null);
  return s;
}
const pin = (s, id, node = "port") => playerPin(s, node, id);
const at = (s, who) => pinOf(s, who);

test("the numbers: pace, terrain, roads, vessels and the scale", () => {
  assert.deepEqual([maxPace("mountain"), maxPace("mountain", true), maxPace("hill"), maxPace("hill", true), maxPace("grassland", true), maxPace(undefined)], ["slow", "normal", "normal", "fast", "fast", "fast"]);
  const n = { miles: 25 }, a = { at: [0, 0] }, b = { at: [300, 400] };
  assert.equal(scaleMinutes(n, a, b), 2500, "125 miles at 3 miles an hour");
  assert.equal(scaleMinutes({}, a, b), null); assert.equal(scaleMinutes(n, a, a), 0);
  const t = (r, o) => routeMinutes(r, n, a, b, o);
  assert.equal(t({ mode: "foot", miles: 6 }), 120); assert.equal(t({ mode: "wagon", miles: 6, terrain: "swamp" }), 180); assert.equal(t({ mode: "mount", miles: 6, terrain: "swamp", road: true }), 120);
  assert.equal(t({ mode: "foot", hours: 1.5 }), 90); assert.equal(t({ mode: "custom", mph: 12, miles: 6 }), 30); assert.equal(t({ mode: "foot" }), 2500, "no distance of its own: the scale's");
  assert.equal(t({ mode: "boat", miles: 5 }, { vessel: "warship" }), 120);
  for (const [r, o] of [[{ mode: "boat", miles: 5 }], [{ mode: "boat", miles: 5 }, { vessel: "constructor" }], [{ mode: "boat", miles: 5, current: 3 }, { vessel: "keelboat", back: true }], [{ mode: "fly", miles: 5 }]]) assert.equal(t(r, o), null, "no number says: the DM's");
});

test("1,500 feet across a city plan take 5 minutes at Normal pace; the ferry takes its 20 either way; the DM's minutes win; no scale and no route takes none", () => {
  const s = city(), t0 = s.clock;
  const r = ok(apply(s, { type: "jump", pin: "p-market" }, DM));
  assert.equal(s.clock, t0 + 5);
  for (const id of ["fighter", "rogue", "cleric", "wizard"]) assert.equal(at(s, id), "p-market");
  assert.deepEqual(r.events.filter((e) => ["time", "jumped"].includes(e.type)).map((e) => [e.type, e.minutes, e.by]), [["time", 5, undefined], ["jumped", 5, "scale"]]);
  ok(apply(s, { type: "jump", pin: "p-harbour", minutes: 0 }, DM));
  assert.equal(s.clock, t0 + 5, "the DM may say it takes no time");
  assert.ok(!knownOf(s).routes.includes("ferry"));
  ok(apply(s, { type: "jump", pin: "p-temple" }, DM));
  assert.equal(s.clock, t0 + 25); assert.ok(knownOf(s).routes.includes("ferry"), "a route travelled is known");
  ok(apply(s, { type: "jump", pin: "p-harbour" }, DM));
  assert.equal(s.clock, t0 + 45);
  ok(apply(s, { type: "jump", pin: "p-gate", minutes: 7 }, DM));
  assert.equal(s.clock, t0 + 52);
  ok(apply(s, { type: "jump", pin: "p-harbour" }, DM));
  assert.equal(s.clock, t0 + 82, "2 miles by keelboat, 1 mile an hour and the current's 3");
  refused(s, { type: "jump", pin: "p-gate" }, /give the minutes/);
  delete s.world.nodes.port.feet;
  const e = ok(apply(s, { type: "jump", pin: "p-market" }, DM)).events;
  assert.equal(s.clock, t0 + 82); assert.ok(!e.some((x) => x.type === "time")); assert.equal(e.find((x) => x.type === "jumped").by, "none");
});

test("the time that passes is time as any other: a lasting effect ends, a parked place goes stale", () => {
  const s = city();
  ok(apply(s, { type: "enter", pin: "p-inn", map: structuredClone(tavern) }, DM));
  ok(apply(s, { type: "leave" }, DM));
  const r = ok(apply(s, { type: "jump", pin: "p-gate", minutes: TRAVEL_LIMITS.staleMinutes }, DM));
  assert.ok(r.events.some((e) => e.type === "placeStale" && e.node === "inn"));
});

test("a group goes from one pin; who is already there stays; what cannot be is refused with nothing changed; undo takes it back", () => {
  const s = city();
  ok(apply(s, { type: "jump", pin: "p-market", who: ["fighter"] }, DM));
  assert.equal(at(s, "fighter"), "p-market"); assert.equal(at(s, "rogue"), "p-gate");
  refused(s, { type: "jump", pin: "p-harbour" }, /different pins/);
  refused(s, { type: "jump", pin: "p-market", who: ["fighter"] }, /already there/);
  for (const m of [-1, NaN, Infinity, "5", 1e9, null]) refused(s, { type: "jump", pin: "p-harbour", who: ["fighter"], minutes: m }, /Give the minutes/);
  for (const p of ["nowhere", undefined, "__proto__", 4]) refused(s, { type: "jump", pin: p }, /no pin|Name a pin/);
  const before = json(s), was = mark(s), h = createHistory(), a = { type: "jump", pin: "p-market" }, r = ok(apply(s, a, DM));       // the others join the fighter
  const d = describeStep(a, r.events, was, s);
  assert.match(d.label, /went to The market$/); assert.match(d.shown, /moved on$/);
  h.record(was, s, d);
  const u = h.undo(s);
  const strip = (x) => { const y = JSON.parse(json(x)); delete y.timeline; delete y.version; return y; };
  assert.deepEqual(strip(u.state ?? s), strip(JSON.parse(before)));
  ok(apply(s, { type: "enter", pin: "p-inn", who: ["fighter"], map: structuredClone(tavern) }, DM));
  refused(s, { type: "jump", pin: "p-gate" }, /not a navigation map/);
});

test("atlasMoves: a player moves their own characters, is refused another's, and under 'dm' moves nobody", () => {
  const s = city(), t0 = s.clock, go = (more = {}) => ({ type: "jump", pin: pin(s, "p-market"), ...more });
  refused(s, go({ who: ["cleric"] }), /isn't yours to move/, PAT);
  refused(s, go({ who: ["fighter", "cleric"] }), /isn't yours to move/, PAT);
  refused(s, go({ minutes: 1 }), /Only the DM/, PAT);
  refused(s, { type: "jump", pin: "p-market" }, /There is no such place/, PAT);
  ok(apply(s, { type: "setting", key: "atlasMoves", value: "dm" }, DM));
  refused(s, { type: "setting", key: "atlasMoves", value: "all" }, /can be/);
  assert.equal(view(s, PAT).settings.atlasMoves, "dm");
  for (const a of [go(), go({ who: ["fighter"] }), { type: "enter", pin: pin(s, "p-inn") }, { type: "leave" }]) refused(s, a, /Only the DM can move the party/, PAT);
  ok(apply(s, { type: "setting", key: "atlasMoves", value: "players" }, DM));
  const r = ok(apply(s, go(), PAT));
  assert.deepEqual(["fighter", "rogue", "cleric", "wizard"].map((x) => at(s, x)), ["p-market", "p-market", "p-gate", "p-gate"]);
  assert.equal(s.clock, t0 + 5);
  const told = viewEvents(r.events, s, SAM).filter((e) => e.type === "jumped");
  assert.deepEqual(told, [{ type: "jumped", node: "pl2", pin: pin(s, "p-market"), name: "The market", ids: ["fighter", "rogue"], minutes: 5 }]);
  s.entities.rogue.hp = 0;
  refused(s, { type: "jump", pin: pin(s, "p-gate"), who: ["rogue"] }, /is down/, PAT);
});

test("a rider and the mount go together: a player does not take another's rider along", () => {
  const s = city();
  s.entities.rogue.riding = { on: "cleric" }; s.entities.cleric.rider = "rogue";
  refused(s, { type: "jump", pin: pin(s, "p-market"), who: ["rogue"] }, /isn't yours to move/, PAT);
});

test("a route the players were not shown is not taken by them, and only the DM is told of it; shown, it is", () => {
  const s = city(), t0 = s.clock;
  const r = ok(apply(s, { type: "jump", pin: pin(s, "p-temple") }, PAT));       // 1,080 feet by the plan
  assert.equal(s.clock, t0 + 4);
  assert.match(r.events.find((e) => e.type === "manual").text, /CANARY tunnel/);
  assert.ok(!json([viewEvents(r.events, s, PAT), view(s, PAT)]).includes("CANARY"));
  assert.equal(showRoute(s, { route: "tunnel" }), null);
  ok(apply(s, { type: "jump", pin: pin(s, "p-temple") }, SAM));
  assert.equal(s.clock, t0 + 6);
  assert.equal(showRoute(s, { route: "flight" }), null);
  refused(s, { type: "jump", pin: pin(s, "p-market") }, /Ask the DM/, SAM);
});

// Every character in the place in play is Pat's.
const allPats = (s) => { for (const id of ["fighter", "rogue", "cleric", "wizard"]) s.entities[id].owner = "pat"; return s; };
const inPort = (s) => Object.values(s.entities).filter((e) => e.side === "party").map((e) => e.id).sort();

test("a player goes in from the pin they stand at and out again to the map above; over 8 hours is a journey, the DM's", () => {
  const s = allPats(city()), inn = (more = {}) => ({ type: "enter", pin: pin(s, "p-inn"), map: structuredClone(tavern), ...more });
  refused(s, inn(), /is not there\. Go there first/, PAT);
  ok(apply(s, { type: "jump", pin: pin(s, "p-inn") }, PAT));
  refused(s, { type: "enter", pin: pin(s, "p-inn") }, /You can't go there just now\. Ask the DM\./, PAT);       // no map came with it: the DM's to know
  refused(s, inn(), /None of your characters/, SAM);
  ok(apply(s, inn(), PAT));
  assert.equal(s.place, "inn");
  refused(s, { type: "leave" }, /Only the DM/, PAT);                             // out of a battle map: the DM's
  ok(apply(s, { type: "leave" }, DM));
  ok(apply(s, { type: "leave" }, PAT));
  assert.equal(s.place, "land"); assert.equal(at(s, "cleric"), "p-port");
  for (const p of ["p-far", "p-near"]) assert.equal(showPlace(s, { node: "land", pin: p }), null);
  refused(s, { type: "jump", pin: pin(s, "p-far", "land") }, /8 hours/, PAT);       // 100 miles
  const t0 = s.clock;
  ok(apply(s, { type: "jump", pin: pin(s, "p-near", "land") }, PAT));              // 15 miles, 5 hours
  assert.equal(s.clock, t0 + 300);
  ok(apply(s, { type: "jump", pin: "p-far" }, DM));
});

test("a player's enter or leave that would leave others of the party behind is the DM's; with everyone along it is allowed", () => {
  const s = city(), inn = (more = {}) => ({ type: "enter", pin: pin(s, "p-inn"), map: structuredClone(tavern), ...more }), behind = /leave others of the party behind\. Ask the DM/;
  ok(apply(s, { type: "jump", pin: "p-inn" }, DM));
  refused(s, inn(), behind, PAT); refused(s, inn({ who: ["fighter"] }), behind, PAT); refused(s, { type: "leave" }, behind, SAM);
  refused(s, inn({ who: ["fighter", "cleric"] }), /isn't yours/, PAT);
  // The DM splits them: those left in play are all of Sam's, and may go in with nobody left behind; Pat's, parked already, are no part of it.
  ok(apply(s, { type: "place", who: ["fighter", "rogue"], node: "land", pin: "p-near" }, DM));
  assert.deepEqual(inPort(s), ["cleric", "wizard"]);
  refused(s, { type: "leave", who: ["cleric"] }, behind, SAM);
  ok(apply(s, inn(), SAM));
  assert.equal(s.place, "inn"); assert.deepEqual(inPort(s), ["cleric", "wizard"]);
  ok(apply(s, { type: "leave" }, DM));
  ok(apply(s, { type: "leave" }, SAM));
  assert.equal(s.place, "land"); assert.deepEqual(inPort(s), ["cleric", "fighter", "rogue", "wizard"]);
  // One of a player's own who is down is left behind too, so it is the DM's.
  const d = allPats(city()); d.entities.wizard.hp = 0;
  refused(d, { type: "leave" }, behind, PAT);
});

test("a pin of another place, named with that place's id, is no place at all to a player, and the pack's id is never said", () => {
  const s = city();
  s.world.nodes.land.pins.push({ id: "CANARY-cult", at: [9, 9], name: "A ruin" });
  assert.equal(showPlace(s, { node: "land", pin: "CANARY-cult" }), null);
  const its = pin(s, "CANARY-cult", "land"), land = "pl1";
  // Numbers past those the port has, so that the pin can be read at the land alone.
  for (const n of ["p-far", "p-near"]) showPlace(s, { node: "land", pin: n });
  for (const type of ["jump", "enter"]) {
    for (const p of [its, "pin1", "pin2", "pin3", "pin4", "pin5", "pin6", "CANARY-cult"]) for (const node of [land, "pl2", "pl9", "land", undefined]) {
      const t = structuredClone(s), r = apply(t, { type, pin: p, ...(node ? { node } : {}) }, PAT), plain = apply(structuredClone(s), { type, pin: p }, PAT);
      assert.ok(!/CANARY|p-far|p-near|p-port/.test(r.error ?? ""), r.error);
      assert.equal(r.error, plain.error, "a node sent with it changes nothing"); assert.equal(r.ok, plain.ok);
    }
    refused(s, { type, pin: "pin9", node: land }, /^There is no such place\.$/, PAT);
  }
});

test("a player at no pin of the map neither jumps nor goes in: nothing says how far it is", () => {
  const s = allPats(city());
  ok(apply(s, { type: "loadMap", node: "land" }, DM));
  assert.equal(at(s, "fighter"), null);
  for (const p of ["p-far", "p-port"]) assert.equal(showPlace(s, { node: "land", pin: p }), null);
  const t0 = s.clock;
  refused(s, { type: "jump", pin: pin(s, "p-far", "land") }, /at no pin of this map/, PAT);
  refused(s, { type: "enter", pin: pin(s, "p-port", "land") }, /Go there first/, PAT);
  ok(apply(s, { type: "jump", pin: "p-port" }, DM));                          // the DM may, in no time
  assert.equal(s.clock, t0);
  ok(apply(s, { type: "enter", pin: pin(s, "p-port", "land") }, PAT));
  assert.equal(s.place, "port");
});

test("a player who goes into a stale place is told nothing of it: it is kept as left and the DM is told", () => {
  const s = allPats(city());
  ok(apply(s, { type: "enter", pin: "p-inn", map: structuredClone(tavern) }, DM));
  ok(apply(s, { type: "leave" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: TRAVEL_LIMITS.staleMinutes }, DM));
  assert.ok(s.parked.inn.stale !== null);
  const a = { type: "enter", pin: pin(s, "p-inn") };
  refused(s, { ...a, stale: "reset" }, /Only the DM can say/, PAT);
  const r = ok(apply(s, a, PAT));
  assert.ok(r.events.some((e) => e.type === "placeKept"));
  assert.ok(!viewEvents(r.events, s, PAT).some((e) => /place(Kept|Stale)/.test(e.type)));
});

test("a player's step along a way with an encounter table tells the DM who went where and that no check was rolled; the DM's own step, and a way with none, say nothing (#2392)", () => {
  const s = city();
  assert.equal(showRoute(s, { route: "ferry" }), null);
  ok(apply(s, { type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-harbour" }, DM));
  const notes = (r) => ok(r).events.filter((e) => e.type === "manual" && e.name === "Travel");
  const bare = structuredClone(s);
  assert.equal(notes(apply(bare, { type: "jump", pin: pin(s, "p-temple") }, PAT)).length, 0);
  s.world.routes[0].encounters = { table: "road-table", every: 60, roll: "engine" };
  assert.equal(notes(apply(structuredClone(s), { type: "jump", pin: "p-temple" }, DM)).length, 0, "the DM's button says so already");
  const r = apply(s, { type: "jump", pin: pin(s, "p-temple") }, PAT);
  const [note, ...rest] = notes(r);
  assert.equal(rest.length, 0);
  assert.equal(note.partial, true);
  assert.match(note.text, /^\S.*, \S.* went from The harbour to The temple\. That way has an encounter table, and no check was rolled\. One Undo takes the move back\.$/);
  assert.ok(!json(viewEvents(r.events, s, PAT)).includes("encounter table"));
});

test("a route with no name is called by what stands at its ends, never by its id (#2392)", () => {
  const s = city();
  delete s.world.routes[0].name; delete s.world.routes[0].minutes;
  ok(apply(s, { type: "place", who: ["fighter"], node: "port", pin: "p-harbour" }, DM));
  const r = refused(s, { type: "jump", pin: "p-temple", who: "fighter" }, /./, { role: "dm", userId: "dm" });
  assert.equal(r.error, "Nothing says how long The harbour to The temple takes this way: give the minutes.");
  s.world.tables = [{ id: "t", name: "Quayside", die: "1d4", rows: [{ range: [1, 4] }] }];
  const set = ok(apply(s, { type: "atlasEdit", op: "table", do: "set", route: "ferry", table: "t", name: "Quayside", die: "1d4", rows: [{ range: [1, 4] }], every: 60, roll: "dm" }, DM));
  assert.equal(set.events[0].text, "The encounter table of The harbour to The temple was set: Quayside");
  assert.equal(ok(apply(s, { type: "atlasEdit", op: "table", do: "remove", route: "ferry" }, DM)).events[0].text, "The encounter table of The harbour to The temple was taken off it");
});
