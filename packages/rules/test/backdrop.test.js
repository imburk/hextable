// A map's `backdrop` (#2067; docs/specs/buildings-look.md, Decision 3): presentation only. The linter takes a good one and
// refuses a bad one with a sentence, a map without it is as it was, and every player sent the map is sent it.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../src/hex.js";
import { BACKDROP_PARTS, BACKDROP_SIDES, BACKDROP_SKIES, lintMap, migrateMap, newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 2).map((h) => [H.key(h), { t: "grass" }]));
const field = (over = {}) => newMap({ id: "field", name: "Field", levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }], ...over });
const CLIFF = { land: { z: 0, kind: "rock" }, drop: { to: -60, face: "cliff" }, water: { z: -55, kind: "sea" }, sky: "clock" };

test("a map with a backdrop, any part of one, or none lints", () => {
  assert.deepEqual(lintMap(field()), []);
  for (const backdrop of [CLIFF, {}, { sky: "day" }, { land: { z: -2.5, kind: "sand" } }, { water: { z: -10, kind: "lake" } }, { drop: { to: -20, face: "slope" } }])
    assert.deepEqual(lintMap(field({ backdrop })), [], JSON.stringify(backdrop));
  assert.deepEqual(Object.keys(BACKDROP_PARTS), ["land", "drop", "water"]);
  assert.deepEqual(BACKDROP_SKIES, ["day", "clock"]);
});

test("lintMap refuses a bad backdrop with a sentence", () => {
  const bad = (backdrop, sentence) => assert.deepEqual(lintMap(field({ backdrop })), [sentence], JSON.stringify(backdrop));
  for (const b of [null, "sea", 3, []]) bad(b, "The backdrop is not a record.");
  bad({ moon: 1 }, 'The backdrop has "moon", which is not one of land, drop, water, sky, outline.');
  bad(JSON.parse('{"__proto__": {}}'), 'The backdrop has "__proto__", which is not one of land, drop, water, sky, outline.');
  bad({ sky: "night" }, 'The backdrop\'s sky is "night"; it can be day or clock.');
  bad({ sky: { toString: null, valueOf: null } }, 'The backdrop\'s sky is {"toString":null,"valueOf":null}; it can be day or clock.');
  bad({ land: "grass" }, "The backdrop's land is not a record.");
  bad({ land: { kind: "grass" } }, 'The backdrop\'s land needs a height "z" in feet, within 100,000.');
  bad({ water: { z: 100001, kind: "sea" } }, 'The backdrop\'s water needs a height "z" in feet, within 100,000.');
  bad({ drop: { to: "low", face: "cliff" } }, 'The backdrop\'s drop needs a height "to" in feet, within 100,000.');
  bad({ land: { z: 0, kind: "lava" } }, 'The backdrop\'s land has kind "lava"; it can be grass, rock, sand.');
  bad({ drop: { to: -5 } }, "The backdrop's drop has face undefined; it can be cliff, slope.");
  bad({ water: { z: 0, kind: "river" } }, 'The backdrop\'s water has kind "river"; it can be sea, lake.');
  bad({ land: { z: 0, kind: "grass", tint: "red" } }, 'The backdrop\'s land has "tint", which is not z or kind.');
});

test("an older map's migration leaves a backdrop as it was, and gives a map without one none", () => {
  const old = { ...field({ backdrop: CLIFF }), format: 2 };
  assert.deepEqual(migrateMap(structuredClone(old)).backdrop, CLIFF);
  assert.equal("backdrop" in migrateMap({ ...field(), format: 2 }), false);
});

const DM = { role: "dm", userId: "dm" };
const PLAYERS = [{ role: "player", userId: "pat" }, { role: "player", userId: "sam" }, { role: "player", userId: "nobody" }];
const table = () => {
  const s = newGame(5);
  s.entities.fighter.owner = "pat"; s.entities.rogue.owner = "sam";
  return s;
};

test("every player is sent the backdrop as the map has it, under each sight rule; a map without one sends none", () => {
  for (const sight of ["rooms", "los", "light"]) {
    const s = table();
    s.settings.sight = sight;
    for (const who of PLAYERS) assert.equal("backdrop" in view(s, who).map, false, `${sight} ${who.userId}`);
    s.map = { ...s.map, backdrop: structuredClone(CLIFF) };
    for (const who of [...PLAYERS, DM]) assert.deepEqual(view(s, who).map.backdrop, CLIFF, `${sight} ${who.userId}`);
  }
});

test("a player's copy is their own, and a backdrop changed on the same map is sent anew", () => {
  const s = table();
  s.map.backdrop = structuredClone(CLIFF);
  view(s, PLAYERS[0]).map.backdrop.land.z = 99;
  assert.equal(s.map.backdrop.land.z, 0);
  assert.equal(view(s, PLAYERS[0]).map.backdrop.land.z, 0);
  s.map.backdrop.sky = "day";
  assert.equal(view(s, PLAYERS[0]).map.backdrop.sky, "day");
  delete s.map.backdrop;
  assert.equal("backdrop" in view(s, PLAYERS[0]).map, false);
});

test("the drop may name the sides it is on (B6), compass points of the map; a bad list is refused with a sentence", () => {
  assert.deepEqual(BACKDROP_SIDES, ["n", "ne", "e", "se", "s", "sw", "w", "nw"]);
  for (const open of [["n"], ["e", "se", "s"], BACKDROP_SIDES])
    assert.deepEqual(lintMap(field({ backdrop: { ...CLIFF, drop: { to: -60, face: "cliff", open } } })), [], JSON.stringify(open));
  const bad = (open) => assert.deepEqual(lintMap(field({ backdrop: { drop: { to: -60, face: "cliff", open } } })),
    [`The backdrop's drop has open ${JSON.stringify(open).slice(0, 40)}; it is a list of different sides from n, ne, e, se, s, sw, w, nw.`], JSON.stringify(open));
  for (const open of [[], "n", ["north"], ["n", "n"], [1], null]) bad(open);
  assert.deepEqual(lintMap(field({ backdrop: { land: { z: 0, kind: "grass", open: ["n"] } } })), ['The backdrop\'s land has "open", which is not z or kind.']);
  assert.deepEqual(lintMap(field({ backdrop: { drop: { to: 0, face: "cliff", tint: 1 } } })), ['The backdrop\'s drop has "tint", which is not to, face or open.']);
});

test("a backdrop's outline (lead ruling V133): landOutline works it out from the whole map, it lints, players are sent it, and a bad one is refused", async () => {
  const { landOutline, OUTLINE_SPOKES } = await import("../src/map.js");
  const big = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.key(h), { t: "grass" }]));
  const m = field({ levels: [{ id: "ground", name: "Ground", z: 0, tiles: big }, { id: "cellar", name: "Cellar", z: -10, tiles: { "9,0": { t: "stone" } } }], backdrop: CLIFF });
  const o = landOutline(m);
  assert.equal(o.reach.length, OUTLINE_SPOKES);
  assert.equal(o.under.length, OUTLINE_SPOKES);
  assert.ok(o.reach.every((v, i) => v > 25 && v <= o.under[i]), "every spoke reaches past the ground's edge, and `under` at least as far");
  assert.ok(o.centre.every((v) => Math.abs(v) < 0.01), "the middle of a round map");
  const doc = { ...m, backdrop: { ...CLIFF, outline: o } };
  assert.deepEqual(lintMap(doc), []);
  assert.deepEqual(landOutline(doc), o, "the outline does not read itself");
  const bad = (outline, sentence) => assert.deepEqual(lintMap({ ...m, backdrop: { ...CLIFF, outline } }), [sentence], JSON.stringify(outline).slice(0, 80));
  bad([], "The backdrop's outline is not a record.");
  bad({ ...o, cells: ["0,0"] }, 'The backdrop\'s outline has "cells", which is not centre, reach or under.');
  bad({ ...o, centre: [0] }, "The backdrop's outline has centre [0]; it is [x, y] in feet, each within 100,000.");
  bad({ ...o, reach: [1, 2] }, "The backdrop's outline has reach [1,2]; it is a list of 8 to 360 distances in feet, none below 0 or over 100,000.");
  bad({ ...o, under: o.under.slice(1) }, `The backdrop's outline has ${OUTLINE_SPOKES} reaches and ${OUTLINE_SPOKES - 1} unders; they are one to a spoke.`);
  bad({ ...o, under: o.reach.map((v) => v - 1) }, "The backdrop's outline has an under short of its reach somewhere; under is never short of reach.");
  const g = newGame(); g.map = doc;
  assert.deepEqual(view(g, { role: "player", userId: "p" }).map.backdrop.outline, o, "players are sent the outline with the backdrop");
});

// The ground of an outline test: a disc of radius 6, with whatever other levels are given.
const headland = async (ground = {}, levels = []) => {
  const { landOutline } = await import("../src/map.js");
  const disc = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.key(h), { t: "grass" }]));
  for (const k of ground.holes ?? []) delete disc[k];
  return landOutline(field({ levels: [{ id: "ground", name: "Ground", z: 0, tiles: disc }, ...levels], backdrop: CLIFF }));
};

test("a hole inside the ground (a pit, a stair well) leaves the outline as it was: the middle is that of the filled ground", async () => {
  const whole = await headland(), holed = await headland({ holes: ["2,0", "3,0", "3,-1", "2,1"] });
  assert.deepEqual(holed, whole);
});

test("a level under the ground never shapes the outline (lead ruling V133): a cellar or tunnel past the ground is inside the cliff; a level above it may widen `under`", async () => {
  const whole = await headland();
  const tunnel = { id: "tunnel", name: "Tunnel", z: -20, tiles: { "8,0": { t: "stone" }, "9,0": { t: "stone" }, "10,0": { t: "stone" } } };
  assert.deepEqual(await headland({}, [tunnel]), whole);
  const gallery = await headland({}, [{ id: "gallery", name: "Gallery", z: 10, tiles: { "9,0": { t: "wood" } } }]);
  assert.deepEqual([gallery.centre, gallery.reach], [whole.centre, whole.reach]);
  assert.ok(Math.max(...gallery.under) > Math.max(...whole.under) + 10);
});
