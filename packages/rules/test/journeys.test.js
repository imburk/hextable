// Journeys (docs/specs/travel.md, Decision 6; build row W6; engine/journeys.js): the way as a stretch of time, its pace, the travel day and its saves, gallops, vessels, the pace on checks, food and water,
// the arrival, undo, and what players are sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { startEffect } from "../src/durations.js";
import { gridOf } from "../src/grid.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { knownOf, showPlace, showRoute } from "../src/known.js";
import { modifiers } from "../src/modifiers.js";
import { pinOf, ROAD } from "../src/places.js";
import { newGame } from "../src/scenario.js";
import { journeyMph, needsText, specialMph } from "../src/travelrules.js";
import { view, viewEvents } from "../src/view.js";
import { indexOf, nodeMapOf } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const PAT = { role: "player", userId: "pat" }, PARTY = ["fighter", "rogue", "cleric", "wizard"];
const json = (x) => JSON.stringify(x);
// The river country, the party at the keep; more routes beside its 48-mile road.
function river(more = {}, edit = () => {}) {
  const pack = riverPack();
  pack.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" });
  const to = { node: "port", pin: "p-tavern" };
  pack.routes.push({ id: "pass", from: "keep", to, mode: "foot", miles: 16, terrain: "mountain" }, { id: "hills", from: "keep", to, mode: "foot", miles: 16, terrain: "hill", road: true },
    { id: "ride", from: "keep", to, mode: "mount", miles: 48, terrain: "grassland" }, { id: "stream", from: "keep", to, back: "keep", mode: "boat", aboard: "barge", miles: 120, current: 3, hoursPerDay: 24 },
    { id: "wings", from: "keep", to, mode: "fly", miles: 48 }, { id: "odd", from: "keep", to, mode: "boat", miles: 9 });
  pack.tables[0].rows = [{ range: [1, 20] }];      // the road's table is rolled on the way (W7) and here finds nothing: what it finds is fights-travel.test.js's
  edit(pack);
  const s = newGame(5);
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  for (const id of PARTY) s.entities[id].owner = "pat";
  const dm = { role: "dm", userId: "dm", nodeMap: (id) => nodeMapOf(s, id, pack) };
  const run = (action, ctx = dm) => apply(s, action, ctx);
  const ok = (action, ctx) => { const r = run(action, ctx); assert.ok(r.ok, `${json(action)}: ${r.error}`); return r.events; };
  const no = (action, words, ctx) => { const before = json(s), r = run(action, ctx); assert.equal(r.ok, false, `${json(action)} should be refused`); assert.match(r.error, words); assert.equal(json(s), before, "a refused action changes nothing"); };
  ok({ type: "loadMap", node: "keep", map: pack.maps["keep-map"] });
  return { s, ok, no, dm, pack, ...more };
}
const of = (ev, type) => ev.filter((e) => e.type === type);
const how = (s, id, skill) => { const m = modifiers(s, s.entities[id], "check", { target: s.entities[id], skill, ability: "wis" }, ""); return m.advantage.length && !m.disadvantage.length ? "adv" : m.disadvantage.length && !m.advantage.length ? "dis" : "normal"; };

test("48 miles of grassland road at Normal is 16 hours over two travel days; the party camps between them and arrives at the pin", () => {
  const { s, ok, no } = river(), t0 = s.clock;
  let ev = ok({ type: "journey", route: "road" });
  assert.equal(s.place, ROAD); assert.ok(s.map.holding); assert.ok(s.parked.keep && !Object.values(s.parked.keep.entities).some((e) => e.side === "party"));
  assert.deepEqual([s.journey.pace, s.journey.total, s.journey.done], ["normal", 960, 0]); assert.equal(s.clock, t0);
  assert.equal(s.scene.open, true); assert.equal(of(ev, "arrived").length, 0); assert.ok(of(ev, "manual").some((e) => /encounter table/.test(e.text) && e.partial));
  ev = ok({ type: "journeyStep" });
  assert.equal(s.clock, t0 + 480); assert.deepEqual([s.journey.done, s.journey.today, s.journey.stopped], [480, 480, "day"]);
  assert.match(of(ev, "manual").find((e) => e.name === "Food and water").text, /1 pound of food and 1 gallon of water each/);
  no({ type: "journeyStep" }, /camp .*push on/);
  assert.equal(of(ok({ type: "rest" }), "manual").filter((e) => e.name === "Food and water").length, 0, "told once a day");
  assert.equal(s.journey.today, 0);
  no({ type: "journeyStep", push: true, hours: 25 }, /24 hours at most/); no({ type: "journey", route: "road", wind: "against" }, /already/);
  ok({ type: "journeyStep", hours: 1 }); assert.equal(s.journey.done, 540);
  ev = ok({ type: "journeyStep" });
  assert.equal(s.clock, t0 + 960 + 480); assert.equal(s.journey, null); assert.equal(s.place, "port"); assert.equal(s.scene, null);
  for (const id of PARTY) assert.equal(pinOf(s, id), "p-tavern");
  assert.equal(of(ev, "arrived").length, 1); assert.ok(!Object.hasOwn(s.parked, ROAD)); assert.ok(!s.effects.some((fx) => fx.journey)); assert.ok(knownOf(s).routes.includes("road"));
  // And back by the route's own way, starting where they are.
  ok({ type: "journey", route: "road" }); assert.equal(s.journey.dir, "back"); assert.equal(s.journey.today, 480, "the eight hours of this day still count");
  ok({ type: "journeyEnd", arrive: "now" }); assert.equal(s.place, "keep");
});

test("a pace above the terrain's is refused; a road raises it; a traveller at half Speed forces Slow, at the start and on the way", () => {
  const { s, ok, no } = river();
  no({ type: "journey", route: "pass", pace: "fast" }, /slow pace at most.*mountain/); no({ type: "journey", route: "pass", pace: "normal" }, /slow/);
  no({ type: "journey", route: "road", pace: "quick" }, /A pace is/);
  ok({ type: "journey", route: "hills", pace: "fast" }); assert.equal(s.journey.total, 240, "16 miles at 4 an hour");
  assert.deepEqual(["perception", "survival", "stealth", "arcana"].map((k) => how(s, "rogue", k)), ["dis", "dis", "dis", "normal"]);
  ok({ type: "journeyStep", hours: 2 });
  const slow = startEffect(s, { name: "Lamed", source: "wizard", conc: false, duration: "until dispelled" });
  slow.parts.push({ target: "wizard", modifier: { on: "speed", op: "mul", value: 0.5 } });
  no({ type: "journeyStep", pace: "normal" }, /slow pace at most.*half its Speed/);
  const ev = ok({ type: "journeyStep", hours: 1 });
  assert.equal(of(ev, "journeyPace").length, 1); assert.deepEqual([s.journey.pace, s.journey.total, s.journey.done], ["slow", 120 + 240, 180], "the 8 miles left take four hours at 2 an hour");
  assert.deepEqual(["perception", "survival", "stealth"].map((k) => how(s, "rogue", k)), ["adv", "adv", "normal"]);
  ok({ type: "journeyEnd", arrive: "now" }); assert.equal(how(s, "rogue", "perception"), "normal", "it ends with the journey");
  const b = river(), fx = startEffect(b.s, { name: "Lamed", source: "wizard", conc: false, duration: "until dispelled" });
  fx.parts.push({ target: "wizard", modifier: { on: "speed", op: "mul", value: 0.5 } });
  b.no({ type: "journey", route: "road", pace: "normal" }, /slow pace at most/); b.ok({ type: "journey", route: "road" }); assert.equal(b.s.journey.pace, "slow");
});

test("a ninth hour asks each traveller for a DC 11 Constitution save, a tenth DC 12, and a failure is a level of Exhaustion", () => {
  const { s, ok } = river(); ok({ type: "journey", route: "road" }); ok({ type: "journeyStep" });
  for (const e of Object.values(s.entities)) { e.saveBonus = { con: -30 }; }
  let ev = ok({ type: "journeyStep", push: true });
  assert.deepEqual(of(ev, "save").map((e) => [e.id, e.abil, e.dc]), Object.keys(s.entities).map((id) => [id, "con", 11]));
  for (const id of PARTY) assert.equal(s.entities[id].cond.exhaustion.level, 1);
  for (const e of Object.values(s.entities)) e.saveBonus = { con: 40 };
  ev = ok({ type: "journeyStep", push: true, hours: 1.5 });
  assert.deepEqual([...new Set(of(ev, "save").map((e) => e.dc))], [12], "the half hour more is not an hour yet");
  assert.equal(s.entities.rogue.cond.exhaustion.level, 1); assert.equal(s.journey.today, 480 + 150);
  { const one = structuredClone(s); assert.ok(apply(one, { type: "rest", ids: ["rogue"] }, { role: "dm", userId: "dm" }).ok); assert.equal(one.journey.today, 480 + 150, "one of them resting is not the group's rest"); }
  assert.deepEqual([...new Set(of(ok({ type: "journeyStep", push: true, hours: 0.5 }), "save").map((e) => e.dc))], [13]);
});

test("time on the road is time: a 1-hour effect ends, and dawn gives a Wand its charges back", () => {
  const { s, ok } = river(); s.clock = 8 * 60;
  startEffect(s, { name: "Hour", source: "wizard", conc: false, duration: "1 hour" }).parts.push({ target: "wizard", modifier: { on: "save", op: "advantage" } });
  s.entities.wizard.sheet ??= { items: [] }; (s.entities.wizard.sheet.items ??= []).push({ id: "w1", item: "wand-of-magic-missiles", charges: 0 });
  ok({ type: "journey", route: "road" }); assert.ok(s.effects.some((fx) => fx.name === "Hour"));
  ok({ type: "journeyStep", hours: 2 }); assert.ok(!s.effects.some((fx) => fx.name === "Hour"));
  ok({ type: "journeyStep" }); assert.equal(s.entities.wizard.sheet.items.at(-1).charges, 0);
  const ev = ok({ type: "journeyStep", push: true, hours: 8 });
  assert.ok(s.journey === null && of(ev, "recharged").length === 0, "16 hours from 8 in the morning is midnight");
  const b = river(); b.s.clock = 20 * 60;
  b.s.entities.wizard.sheet ??= { items: [] }; (b.s.entities.wizard.sheet.items ??= []).push({ id: "w1", item: "wand-of-magic-missiles", charges: 0 });
  b.ok({ type: "journey", route: "road" }); b.ok({ type: "journeyStep" });
  assert.ok(of(b.ok({ type: "journeyStep", push: true, hours: 3 }), "recharged").length === 1 && b.s.entities.wizard.sheet.items.at(-1).charges > 0);
});

test("journeyEnd: now leaves the clock alone, time passes the rest, false stops on the way until a step or a loadMap", () => {
  let g = river(), t0 = g.s.clock;
  g.ok({ type: "journey", route: "road" }); g.ok({ type: "journeyEnd", arrive: "now" }); assert.equal(g.s.clock, t0); assert.equal(g.s.place, "port");
  g = river(); t0 = g.s.clock; g.ok({ type: "journey", route: "road" }); g.ok({ type: "journeyStep", hours: 1 }); g.ok({ type: "journeyEnd", arrive: "time" }); assert.equal(g.s.clock, t0 + 960); assert.equal(g.s.place, "port");
  g = river(); g.ok({ type: "journey", route: "road" });
  g.no({ type: "journeyEnd" }, /Say how it ends/); g.no({ type: "loadMap", node: "port" }, /on a journey/); g.no({ type: "goTo", node: "keep" }, /on a journey/); g.no({ type: "place", who: ["rogue"], node: "keep" }, /on a journey/);
  g.no({ type: "loadMap", map: g.pack.maps["tavern-map"] }, /on a journey/); g.no({ type: "journey", route: "road" }, /already/); g.no({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 5 }, /battle map/);
  g.ok({ type: "journeyEnd", arrive: false }); assert.equal(g.s.journey.stopped, "dm"); assert.equal(g.s.place, ROAD);
  g.ok({ type: "journeyStep", hours: 1 }); assert.equal(g.s.journey.stopped, null);
  g.ok({ type: "journeyEnd", arrive: false }); g.ok({ type: "loadMap", node: "continent" }); assert.deepEqual([g.s.journey, g.s.place, g.s.scene], [null, "continent", null]);
  g.no({ type: "loadMap", node: ROAD }, /There is no place/); g.no({ type: "journeyStep" }, /Nobody is on a journey/); g.no({ type: "journey", route: "road" }, /does not start here/); g.no({ type: "journey", route: "nothing" }, /no route/);
});

test("a way shown on the way stays in the players' atlas when the stopped journey is left for another map (#2187)", () => {
  const roads = (g) => view(g.s, PAT).atlas.routes.map((r) => r.id);
  const g = river();
  g.ok({ type: "journey", route: "road" }); g.ok({ type: "atlasEdit", op: "pin", do: "show", node: "port", pin: "p-tavern" });
  const seen = roads(g); assert.equal(seen.length, 1);
  g.ok({ type: "journeyEnd", arrive: false }); assert.deepEqual(roads(g), seen);
  g.ok({ type: "loadMap", node: "continent" }); assert.deepEqual(roads(g), seen);
  const unshown = river();
  unshown.ok({ type: "journey", route: "road" }); unshown.ok({ type: "journeyEnd", arrive: false }); unshown.ok({ type: "loadMap", node: "continent" });
  assert.ok(!knownOf(unshown.s).routes.includes("road"), "a way whose end they were not told of is not recorded");
});

test("mounts gallop for one hour at twice the distance, only when everyone rides, and again only after a rest", () => {
  const { s, ok, no } = river(); ok({ type: "journey", route: "ride" });
  no({ type: "journeyStep", gallop: true }, /Not everyone is riding/);
  for (const id of Object.keys(s.entities)) if (!PARTY.includes(id)) delete s.entities[id];
  for (const [i, id] of PARTY.entries()) {
    s.entities[id].pos = { q: 4 * i - 8, r: 0, z: 0 };
    ok({ type: "spawn", monster: "riding-horse", at: { q: 4 * i - 7, r: 0 }, name: `Horse ${i}` });
    ok({ type: "mount", actor: id, mount: Object.values(s.entities).at(-1).id });
  }
  const t0 = s.clock; ok({ type: "journeyStep", gallop: true }); assert.deepEqual([s.clock - t0, s.journey.done, s.journey.today], [60, 120, 60]);
  no({ type: "journeyStep", gallop: true }, /need a Short or Long Rest/); ok({ type: "journeyEnd", arrive: false });
  // The journey ended and another begun: the mounts are no fresher; a new horse is, and a rest of the group makes them all so.
  // (An arrival leaves riders on their mounts, #2231.)
  const mounts = Object.values(s.entities).filter((e) => /^Horse/.test(e.name)).map((e) => e.id);
  const riding = () => PARTY.forEach((id, i) => assert.equal(s.entities[id].riding?.on, mounts[i]));
  ok({ type: "loadMap", node: "keep" }); ok({ type: "journey", route: "ride", who: [...PARTY, ...mounts] }); riding(); no({ type: "journeyStep", gallop: true }, /need a Short or Long Rest/);
  assert.deepEqual(Object.keys(s.world.galloped).sort(), [...mounts].sort());
  ok({ type: "shortRest", ids: ["fighter"] }); assert.equal(Object.keys(s.world.galloped).length, 3, "the fighter's horse rested with its rider"); no({ type: "journeyStep", gallop: true }, /need a Short or Long Rest/);
  ok({ type: "shortRest" }); assert.equal(s.world.galloped, undefined); ok({ type: "journeyStep", gallop: true }); assert.equal(s.journey.done, 120);
});

test("a vessel: its own speed and the current, no pace, on its own map, 24 hours a day with no saves; it lies where it brought them", () => {
  const { s, ok, no } = river();
  no({ type: "journey", route: "stream", pace: "slow" }, /no pace to choose/);
  ok({ type: "journey", route: "stream" }); assert.deepEqual([s.place, s.journey.pace, s.journey.total, s.scene], ["barge", null, 1800, null]); assert.ok(!s.map.holding);
  let ev = ok({ type: "journeyStep" }); assert.deepEqual([s.journey.done, s.journey.stopped], [1440, null]); assert.equal(of(ev, "save").length, 0);
  ok({ type: "rest" }); assert.equal(s.journey?.done, 1800, "it sails on while they sleep");
  ev = ok({ type: "journeyStep" }); assert.equal(s.place, "port"); assert.equal(s.parked.barge.at, "port"); assert.equal(s.journey, null);
  no({ type: "journey", route: "stream" }, /give the hours/); ok({ type: "journey", route: "stream", hours: 40 }); assert.equal(s.journey.total, 2400);
  const b = river(); b.ok({ type: "journey", route: "stream", wind: "against" }); assert.equal(b.s.journey.total, Math.round(120 / 3.5 * 60));
  const c = river(); c.no({ type: "journey", route: "odd" }, /give the hours/); c.no({ type: "journey", route: "wings" }, /give the hours/);
  for (const e of Object.values(c.s.entities)) if (e.side === "party") e.speeds = { ...e.speeds, fly: 60 };
  c.ok({ type: "journey", route: "wings", pace: "fast" }); assert.equal(c.s.journey.total, 360, "Speed 60 flies 48 miles a day, 64 at Fast");
  assert.deepEqual([specialMph(30, "normal"), specialMph(30, "fast"), specialMph(30, "slow"), journeyMph({ mode: "custom", mph: 7 })], [3, 4, 2, 7]);
});

test("the DM splits the party: who stays is parked, and a stranger met on the road stays there with the DM told", () => {
  const { s, ok, no } = river(); ok({ type: "journey", route: "road", who: ["fighter", "rogue"] });
  assert.ok(s.parked.keep.entities.cleric); assert.ok(!s.entities.cleric);
  ok({ type: "spawn", monster: "commoner", at: { q: 3, r: 3 }, name: "A pilgrim" });
  const ev = ok({ type: "journeyEnd", arrive: "now" }); assert.ok(of(ev, "manual").some((e) => e.partial && /A pilgrim/.test(e.text))); assert.ok(!Object.values(s.entities).some((e) => e.name === "A pilgrim"));
  no({ type: "journey", route: "road", who: ["nobody"] }, /No such creature|Name who goes/);
});

test("a place gone stale on the way is asked about at the arrival, and undo takes a whole step back", () => {
  const { s, ok, no, dm } = river(); ok({ type: "journey", route: "road" }); ok({ type: "journeyEnd", arrive: "now" }); ok({ type: "journey", route: "road" });
  s.clock += 10 * 1440;
  no({ type: "journeyEnd", arrive: "now" }, /left for 10 days/); no({ type: "journeyEnd", arrive: "now", stale: "reset" }, /resetPlace/);
  const h = createHistory(), before = json({ ...s, timeline: null }), m = mark(s), act = { type: "journeyEnd", arrive: "time", stale: "keep" }, r = apply(s, act, dm);
  assert.ok(r.ok, r.error); assert.equal(s.place, "keep"); assert.match(describeStep(act, r.events, m, s).label, /arrived at/); assert.equal(describeStep(act, r.events, m, s).shown, "The party arrived");
  h.record(m, s, describeStep(act, r.events, m, s)); assert.equal(json({ ...h.undo(s).state, timeline: null }), before, "undone, they are on the road again");
});

test("players are sent the journey only where they know the route, a road with no name where they do not know the place, and lead nobody", () => {
  const { s, ok, no } = river({}, (p) => { p.nodes.find((n) => n.id === "port").name = "CANARY city"; p.routes[0].name = "CANARY road"; p.tables[0].name = "CANARY table"; });
  no({ type: "journey", route: "CANARY" }, /^Only the DM can lead a journey\.$/, PAT);
  let told = viewEvents(ok({ type: "journey", route: "road" }), s, PAT);
  assert.deepEqual(told.filter((e) => /^journey/.test(e.type)), [{ type: "journeyBegan", ids: s.journey.travellers, pace: "normal" }]);
  let v = view(s, PAT); assert.equal(v.journey, undefined); assert.equal(v.scene.title, "On the road"); assert.equal(v.atlas.here, null);
  told = [...told, ...viewEvents(ok({ type: "journeyStep" }), s, PAT)]; no({ type: "journeyStep" }, /^Only the DM/, PAT); no({ type: "journeyEnd", arrive: "now" }, /^Only the DM/, PAT);
  assert.ok(!json([told, view(s, PAT)]).includes("CANARY")); assert.ok(!json([told, view(s, PAT)]).includes("@road"));
  assert.equal(showPlace(s, { node: "port" }), null); assert.equal(view(s, PAT).journey, undefined);
  const b = river(); showPlace(b.s, { node: "port", pin: "p-tavern" }); b.ok({ type: "journey", route: "road" }); b.ok({ type: "journeyStep", hours: 1.5 });
  v = view(b.s, PAT); assert.deepEqual(v.journey, { route: "rt1", mode: "foot", dir: "to", pace: "normal", travellers: b.s.journey.travellers, done: 1.5, total: 16, stopped: false }); assert.equal(v.scene.title, "On the road to The port city");
});

test("the day's food and water go by size", () => {
  assert.match(needsText([{ name: "A", size: "small" }, { name: "B", size: "medium" }, { name: "H", size: "large" }, { name: "T", size: "tiny" }]), /A, B: 1 pound of food and 1 gallon of water each\. H: 4 pounds of food and 4 gallons of water\. T: 1\/4 pound/);
});

test("a player cannot end the pace they travel at: only the DM may", () => {
  const { s, ok, no } = river(); ok({ type: "journey", route: "road" });
  const fx = s.effects.find((x) => x.journey && x.source === "rogue"); assert.equal(s.entities.rogue.owner, "pat");
  no({ type: "endEffect", effect: fx.id }, /isn't yours to end/, PAT); assert.equal(how(s, "rogue", "stealth"), "dis");
  ok({ type: "endEffect", effect: fx.id }); assert.equal(how(s, "rogue", "stealth"), "normal");
});

test("a vessel of four hours a day may be pushed with no saves until past the eighth hour", () => {
  const { s, ok, no } = river({}, (p) => { Object.assign(p.routes.find((r) => r.id === "stream"), { hoursPerDay: 4.5 }); });
  ok({ type: "journey", route: "stream" }); ok({ type: "journeyStep" }); assert.equal(s.journey.today, 270); no({ type: "journeyStep" }, /push on/);
  assert.equal(of(ok({ type: "journeyStep", push: true }), "save").length, 0); assert.equal(s.journey.today, 330);
  assert.equal(of(ok({ type: "journeyStep", push: true, hours: 2.5 }), "save").length, 0, "the eighth hour itself asks for none"); assert.equal(s.journey.today, 480);
  assert.deepEqual([...new Set(of(ok({ type: "journeyStep", push: true }), "save").map((e) => e.dc))], [11]);
});

test("a world loaded again keeps the hours travelled and the mounts that galloped", () => {
  const { s, ok, pack } = river(); ok({ type: "journey", route: "road" }); ok({ type: "journeyStep", hours: 5 }); ok({ type: "journeyEnd", arrive: "now" });
  s.world.galloped = { horse: true }; const walked = structuredClone(s.world.walked); assert.equal(walked.rogue.minutes, 300);
  ok({ type: "worldIndex", index: { ...indexOf(pack), hash: "a".repeat(64) } }); assert.deepEqual(s.world.walked, walked); assert.deepEqual(s.world.galloped, { horse: true });
  ok({ type: "journey", route: "road" }); assert.equal(s.journey.today, 300);
});

test("a journey on a route the atlas leaves out, its far pin not known, is not in the view either", () => {
  const { s, ok } = river({}, (p) => { p.nodes[0].pins.push({ id: "p-far", at: [100, 100], name: "CANARY pin" }); p.routes.push({ id: "trek", node: "continent", from: "p-keep", to: "p-far", mode: "foot", miles: 60 }); });
  ok({ type: "leave" }); assert.equal(showRoute(s, { route: "trek" }), null); ok({ type: "journey", route: "trek" });
  let v = view(s, PAT); assert.deepEqual([v.journey, v.atlas.routes, v.scene.title], [undefined, [], "On the road"]); assert.ok(!json(v).includes("CANARY"));
  assert.equal(showPlace(s, { node: "continent", pin: "p-far" }), null); v = view(s, PAT); assert.equal(v.journey.route, v.atlas.routes[0].id);
});

test("a pace rests during a fight by the road: its checks are as with no journey, and it is back on the road (#2401)", () => {
  const { s, ok } = river(), paced = () => s.effects.filter((fx) => fx.journey).map((fx) => [fx.source, fx.name]);
  const checks = () => ["perception", "survival", "stealth"].map((k) => how(s, "rogue", k)), fight = { type: "journeyFight", stock: "forest-road", foes: [{ monster: "goblin-warrior", count: 1 }] };
  ok({ type: "journey", route: "hills", pace: "fast" }); const before = paced();
  assert.equal(before.length, 4); assert.deepEqual(checks(), ["dis", "dis", "dis"]);
  ok(fight); assert.ok(s.encounter && s.journey.wayside);
  assert.deepEqual(paced(), []); assert.deepEqual(checks(), ["normal", "normal", "normal"]);
  ok({ type: "endEncounter" }); assert.deepEqual(paced(), [], "not before they are back on the road");
  ok({ type: "journeyResume" }); assert.deepEqual(paced(), before); assert.deepEqual(checks(), ["dis", "dis", "dis"]);
});

test("a journey ended from the site of a fight leaves no pace behind (#2401)", () => {
  const { s, ok, dm } = river();
  Object.assign(s.entities.cleric, { slots: { 6: 2 }, slotsMax: { 6: 2 }, spells: ["word-of-recall"] });
  const recall = { type: "cast", actor: "cleric", spell: "word-of-recall", slot: 6 };
  ok({ ...recall, designate: true });
  ok({ type: "journey", route: "road" });
  ok({ type: "journeyFight", stock: "forest-road", start: false });
  const others = PARTY.filter((id) => id !== "cleric"), c = s.entities.cleric.pos, G = gridOf(s.map), by = G.range(c, 1).filter((h) => G.dist(h, c) === 1);
  others.forEach((id, i) => { s.entities[id].pos = { ...by[i], z: c.z }; });      // the spell reaches 5 feet
  ok({ ...recall, targets: others }, dm);
  assert.deepEqual([s.journey, s.place], [null, "keep"]); assert.ok(!s.effects.some((fx) => fx.journey));
});
