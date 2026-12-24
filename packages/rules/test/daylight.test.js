// Day and night light (docs/specs/travel.md, Decision 14, stage W6b; #2132): the table of the hour's bands, the `daylight`
// flag on a level and a region, what it does to who sees whom, and that a map without it is as it always was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOURS, bandAt, bandChange, gradeAt, hasDaylight, hourLight } from "../src/daylight.js";
import { SETTINGS, SETTING_TEXT, apply } from "../src/engine.js";
import { readFileSync } from "node:fs";
import { lintAdventure, readAdventureJson, startAdventure } from "../src/adventure.js";
import { STOCK_MAPS } from "../src/content/maps/index.js";
import * as H from "../src/hex.js";
import { lintMap, newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { ambientAt, canSee, lightAt } from "../src/sight.js";
import { viewEvents } from "../src/view-events.js";
import { view } from "../src/view.js";
import { counts, partyView } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const at = (q, r, z = 0) => ({ q, r, z });
const clock = (h, m = 0) => h * 60 + m;
const tilesOf = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "grass" }]));

// A field, radius 14, the party in the middle and a goblin 50 feet east. `level` is laid over the field's level.
function field({ level = { daylight: true }, regions = [], time = clock(12), sight = "light", senses = false } = {}) {
  const s = newGame(31);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "f", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf(14), ...level }], regions }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "sight", value: sight }, DM));
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -1, 0], ["cleric", -1, 1], ["wizard", 0, -1]]) {
    s.entities[id].pos = at(q, r);
    if (!senses) s.entities[id].senses = { passivePerception: 10 };
  }
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 10, r: 0 }, name: "Grik" }, DM));
  s.clock = time;
  return s;
}
const grik = (s) => Object.values(s.entities).find((e) => e.name === "Grik");
const pass = (s, minutes) => ok(apply(s, { type: "advanceTime", minutes }, DM)).events;

test("the bands of the day, to the minute, on any day; moonlight makes the night dim", () => {
  for (const [t, band, light] of [[0, "night", "dark"], [clock(4, 29), "night", "dark"], [clock(4, 30), "dawn", "dim"], [clock(5, 59.9), "dawn", "dim"], [clock(6), "day", "bright"],
    [clock(12), "day", "bright"], [clock(17, 59), "day", "bright"], [clock(18), "dusk", "dim"], [clock(19, 59), "dusk", "dim"], [clock(20), "night", "dark"], [clock(23, 59), "night", "dark"]]) {
    for (const day of [0, 1, 40]) { assert.equal(bandAt(day * 1440 + t), band, `${t}`); assert.equal(hourLight(day * 1440 + t), light, `${t}`); }
    assert.equal(hourLight(t, "moon"), light === "dark" ? "dim" : light);
  }
  assert.equal(hourLight(undefined), "bright");
});

test("the renderer's grade is read from the same table, and is what it was", () => {
  const OLD = [[0, [0.56, 0.63, 0.86], 0.34], [4.5, [0.58, 0.64, 0.86], 0.36], [6, [1.1, 0.84, 0.74], 0.78], [8, [1, 1, 1], 1], [17, [1, 1, 1], 1],
    [18.5, [1.12, 0.82, 0.66], 0.8], [20, [0.74, 0.64, 0.8], 0.5], [21.5, [0.56, 0.63, 0.86], 0.34], [24, [0.56, 0.63, 0.86], 0.34]];
  const old = (c) => { const h = (((c % 1440) + 1440) % 1440) / 60; let i = 1; while (i < OLD.length - 1 && OLD[i][0] < h) i++; const [h0, c0, s0] = OLD[i - 1], [h1, c1, s1] = OLD[i], k = (h - h0) / (h1 - h0 || 1); return { light: c0.map((v, j) => v + (c1[j] - v) * k), sky: s0 + (s1 - s0) * k }; };
  for (let m = -100; m < 3000; m += 7.3) assert.deepEqual(gradeAt(m), old(m), `${m}`);
  assert.ok(HOURS.every((r, i) => !i || r.at > HOURS[i - 1].at));
});

test("the linter: daylight is true or left out, and never beside a light, on a level and on a region", () => {
  const map = (level, region) => newMap({ id: "m", name: "M", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf(2), ...level }], regions: region ? [{ id: "r", name: "R", level: "ground", hexes: ["0,0"], ...region }] : [] });
  assert.deepEqual(lintMap(map({ daylight: true }, { daylight: true })), []);
  assert.deepEqual(lintMap(map({ daylight: true }, { light: "dark" })), []);
  assert.match(lintMap(map({ daylight: true, light: "dim" })).join(), /Level "ground" has both.*either outdoors or lit as it is set/);
  assert.match(lintMap(map({}, { daylight: true, light: "dim" })).join(), /Region "r" has both/);
  for (const daylight of [false, 1, "yes", null]) assert.match(lintMap(map({ daylight })).join(), /daylight can only be true/);
});

test("mapEdit: outdoors takes the place of a light and a light the place of outdoors; other edits keep it", () => {
  const s = field({ level: { light: "dim" } }), lv = () => s.map.levels[0];
  const edit = (level) => apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", ...level } }] }, DM);
  ok(edit({ daylight: true })); assert.deepEqual([lv().daylight, lv().light], [true, undefined]);
  ok(edit({ name: "Heath" })); assert.equal(lv().daylight, true);
  ok(edit({ light: "dark" })); assert.deepEqual(["daylight" in lv(), lv().light], [false, "dark"]);
  ok(edit({ daylight: true })); ok(edit({ light: null })); assert.deepEqual(["daylight" in lv(), "light" in lv()], [false, false]);
  ok(edit({ daylight: true })); ok(edit({ daylight: null })); assert.equal("daylight" in lv(), false);
  assert.equal(edit({ daylight: true, light: "dim" }).ok, false);
  ok(apply(s, { type: "mapEdit", ops: [{ op: "region", region: { id: "yard", name: "Yard", level: "ground", hexes: ["3,0"], daylight: true } }] }, DM));
  assert.equal(s.map.regions[0].daylight, true);
});

test("ambient light outdoors is the hour's; a room's own light wins over its level's, and a yard in a dark level has the hour's", () => {
  const regions = [{ id: "hall", name: "Hall", level: "ground", hexes: ["5,0"], light: "bright", revealed: true }];
  const s = field({ regions });
  for (const [t, want] of [[clock(12), "bright"], [clock(19), "dim"], [clock(22), "dark"], [clock(5), "dim"]]) { s.clock = t; assert.equal(lightAt(s, at(3, 0)), want); assert.equal(lightAt(s, at(5, 0)), "bright"); }
  const y = field({ level: { light: "dark" }, regions: [{ id: "yard", name: "Yard", level: "ground", hexes: ["5,0"], daylight: true, revealed: true }] });
  assert.equal(lightAt(y, at(5, 0)), "bright"); assert.equal(lightAt(y, at(3, 0)), "dark");
  assert.equal(ambientAt(y.map, at(5, 0), "dim"), "dim");
});

test("on a daylight level the party sees a goblin at noon, dimly at dusk, not at 22:00, and with a torch beside it again", () => {
  const s = field(), sent = () => !!Object.values(view(s, PAT).entities).find((e) => e.name === "Grik");
  assert.equal(canSee(s, s.entities.fighter, grik(s)), "yes"); assert.ok(sent());
  s.clock = clock(19); assert.equal(canSee(s, s.entities.fighter, grik(s)), "dim"); assert.ok(sent());
  s.clock = clock(22); assert.equal(canSee(s, s.entities.fighter, grik(s)), "no"); assert.ok(!sent());
  grik(s).light = { bright: 20, dim: 20, item: "torch" }; assert.equal(canSee(s, s.entities.fighter, grik(s)), "yes"); assert.ok(sent());
  delete grik(s).light; ok(apply(s, { type: "setting", key: "night", value: "moon" }, DM));
  assert.equal(canSee(s, s.entities.fighter, grik(s)), "dim"); assert.ok(sent());
});

test("the party's view is worked out again when the band changes and not each minute", () => {
  const s = field(), a = partyView(s);
  pass(s, 1); pass(s, 120); assert.equal(partyView(s), a);
  pass(s, 238); assert.equal(partyView(s), a);                       // 17:59
  pass(s, 1); const dusk = partyView(s); assert.notEqual(dusk, a);
  pass(s, 60); assert.equal(partyView(s), dusk);
  assert.ok(counts.signatures > 0);
});

test("a map with no daylight place plays through a night byte for byte as before: no event, the same view kept", () => {
  for (const level of [{}, { light: "dim" }, { light: "dark" }]) {
    const s = field({ level }), a = partyView(s), l = lightAt(s, at(3, 0));
    assert.equal(hasDaylight(s.map), false);
    const events = pass(s, 600);                                     // 22:00
    assert.deepEqual(events.map((e) => e.type), ["time"]);
    assert.equal(partyView(s), a); assert.equal(lightAt(s, at(3, 0)), l);
  }
  const v = newGame(3); v.clock = clock(12);
  assert.deepEqual(pass(v, 720).map((e) => e.type), ["time"]);
  assert.equal(lightAt(v, at(0, 0)), "bright");
});

test("the band changing tells the table once, by where the clock ends; a map edit and a clock put back tell nothing", () => {
  const s = field();
  const bands = (ev) => ev.filter((e) => e.type === "lightBand");
  assert.deepEqual(bands(pass(s, 60)), []);
  assert.deepEqual(bands(pass(s, 300)), [{ type: "lightBand", band: "dusk" }]);
  assert.deepEqual(bands(pass(s, 119)), []);
  assert.deepEqual(bands(pass(s, 1)), [{ type: "lightBand", band: "night" }]);
  assert.deepEqual(bands(pass(s, 510)), [{ type: "lightBand", band: "dawn" }]);
  assert.deepEqual(bands(pass(s, 90)), [{ type: "lightBand", band: "day" }]);
  assert.deepEqual(bands(pass(s, 1440)), []);                          // the same hour, a day on
  assert.deepEqual(bands(pass(s, 1200)), [{ type: "lightBand", band: "night" }]);
  assert.deepEqual(bands(ok(apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] }, DM)).events), []);
  assert.equal(bandChange({ ...s, clock: 0 }, 720), null);
  const r = field({ time: clock(17) });
  assert.deepEqual(bands(ok(apply(r, { type: "rest", kind: "long" }, DM)).events), [{ type: "lightBand", band: "night" }]);
  assert.equal(r.timeline.filter((e) => e.type === "lightBand").length, 1);
});

test("players are told of the band where they are sent a place it lights, and not of one they have not found", () => {
  const ev = [{ type: "lightBand", band: "night" }], told = (s) => viewEvents(ev, s, PAT);
  for (const sight of ["rooms", "los", "light"]) {
    const s = field({ sight }); pass(s, 1); s.clock = clock(22);
    assert.deepEqual(told(s), ev, sight);                              // at night too, when none of it is in view
    const yard = (revealed) => field({ sight, level: { light: "bright" }, regions: [{ id: "yard", name: "Yard", level: "ground", hexes: ["12,0"], daylight: true, revealed }] });
    const hid = yard(false); hid.map.regions[0].revealed = false;         // (its line of sight had found it)
    assert.deepEqual(told(hid), [], sight); assert.deepEqual(viewEvents(ev, hid, DM), ev);
    if (sight === "rooms") assert.deepEqual(told(yard(true)), ev);
  }
  const v = view(field(), PAT);
  assert.ok(!JSON.stringify(v.map).includes("daylight"));
});

test("the table rule `night` has words and its first value is the default", () => {
  assert.deepEqual(SETTINGS.night, ["dark", "moon"]);
  for (const v of SETTINGS.night) assert.ok(SETTING_TEXT.night[v]);
  assert.equal(newGame(1).settings.night, undefined);
});

test("the Old Road is outdoors, and it is the only stock map lit by the hour", () => {
  assert.deepEqual(STOCK_MAPS.filter((m) => hasDaylight(m.map)).map((m) => m.id), ["forest-road"]);
});

test("a module's map may be outdoors, on a level or a region; the start's own light wins; the example module is not and never tells of the hour", () => {
  const mill = () => { const r = readAdventureJson(readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8")); return { ...r.unpacked, found: ["a-gate", "a-oswin"] }; };
  const start = (u) => startAdventure(u, 3, { hash: `sha256:${"1".repeat(64)}` }), ground = (u) => u.data.maps.mill.levels.find((l) => l.id === "ground");
  const u = mill(); ground(u).daylight = true; u.data.maps.mill.regions[0].daylight = true;
  assert.deepEqual(lintAdventure(u).problems, []);
  const s = start(u), from = s.clock;
  assert.equal(s.map.levels.find((l) => l.id === "ground").daylight, true);
  assert.deepEqual([bandAt(from), pass(s, 300).filter((e) => e.type === "lightBand").map((e) => e.band)], ["dusk", ["night"]]);
  const lit = mill(); ground(lit).daylight = true; lit.data.start.light = { ...lit.data.start.light, ground: "dim" };
  const at0 = start(lit).map.levels.find((l) => l.id === "ground"); assert.deepEqual([at0.light, "daylight" in at0], ["dim", false]);
  const both = mill(); Object.assign(ground(both), { daylight: true, light: "dim" });
  assert.match(lintAdventure(both).problems.join(), /either outdoors or lit as it is set/);
  const plain = start(mill()); assert.equal(hasDaylight(plain.map), false);
  assert.ok(!pass(plain, 300).some((e) => e.type === "lightBand"));
});

test("ten rounds of a fight are a minute: dusk comes on time", () => {
  let c = 1079; for (let i = 0; i < 10; i++) c += 0.1;
  assert.ok(c < 1080, "the sum falls short"); assert.equal(bandAt(c), "dusk"); assert.equal(bandAt(1079.9), "day");
});
