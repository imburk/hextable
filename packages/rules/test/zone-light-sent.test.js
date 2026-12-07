// A level players are not sent tells nothing through a zone's drawing or a spell's light (#1441, DEBT T202; docs/specs/rules-expansion.md, "Build note: a zone's level and a spell's light read on the
// ground players are sent"). view-zones.js `zoneLevel` read the level under a zone's point on the real map, so a zone of the party's at a point on a loft not revealed was drawn on no cell; sight.js `shine`
// read the floor between a lit sphere (Daylight) and a place on the real map, so the ground under such a loft was dark. Both now read the tiles players are sent (space.js `sentUnder`, `areaCut`), and keep
// the real map for an area that is not the party's laid on a tile players are not sent, as #1440's readers do. The twins are in packages/server/test/twin-area-floors.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { sentUnder, under } from "../src/space.js";
import { lightAt, lightSources } from "../src/sight.js";
import { view } from "../src/view.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Dark grass at 0 ft; a stone loft 10 feet up over q -4..14, r 4..12, in a room not revealed unless `revealed`. The party stands on open ground west of it.
function yard({ revealed = false, sight = "rooms" } = {}) {
  const g = {}, up = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) g[`${q},${r}`] = { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) up[`${q},${r}`] = { t: "stone" };
  const map = newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, light: "dark", tiles: g }, { id: "loft", name: "Loft", z: 10, tiles: up }],
    regions: [{ id: "loftroom", name: "Loft room", level: "loft", hexes: Object.keys(up), revealed }] });
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", -7, 8], ["cleric", -6, 8], ["fighter", -8, 12], ["rogue", -9, 12]]) Object.assign(s.entities[id], { pos: { q, r, z: 0 }, light: undefined, senses: {} });
  Object.assign(s.entities.wizard, { owner: "ana", slots: { 1: 9, 2: 9, 3: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9 } });
  s.entities.wizard.spells.push("zone-of-truth", "daylight");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -14, r: 2 } }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s, { type: "startEncounter", center: { q: -8, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 20 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(s.map.regions[0].revealed, revealed, "nothing has revealed the room");
  s.settings.sight = sight;      // set once the fight is under way: under los and light a region in any line of sight is revealed as the party looks round, and the loft's top is in sight from the ground
  return { s, gid };
}
const POINT = { q: 2, r: 8, z: 10 }, UNDER = { q: 2, r: 8, z: 0 }, BESIDE = { q: 3, r: 8, z: 0 };      // on the loft; the ground under it

test("space.js `sentUnder`: the surface under a point on the tiles players are sent; an area not the party's on a tile not sent keeps the real map", () => {
  const { s, gid } = yard();
  assert.equal(under(s.map, POINT).level.id, "loft", "premise: on the real map the point is on the loft");
  assert.equal(sentUnder(s, POINT, true).level.id, "g", "the party's: the loft is not sent, so the ground under it");
  assert.equal(sentUnder(s, POINT, false).level.id, "loft", "not the party's, standing on a tile not sent: the real map");
  assert.equal(sentUnder(s, { ...POINT, z: 14 }, false).level.id, "g", "not the party's, in the air over the loft: the tiles sent, as `areaCut` reads it");
  assert.equal(sentUnder(s, UNDER, false).level.id, "g", "on ground that is sent: the ground");
  assert.equal(sentUnder(s, { q: 30, r: 30, z: 5 }, true), null, "off the map: nothing");
  s.map.regions[0].revealed = true;
  assert.equal(sentUnder(s, POINT, true).level.id, "loft", "every tile sent: the real map");
  const { s: l } = yard({ revealed: true, sight: "light" });
  l.map.seen = { tiles: {}, objects: {}, at: {} };
  assert.equal(sentUnder(l, POINT, true), null, "under light, ground never made out is not sent: nothing under the point");
  l.map.seen = { tiles: { g: ["2,8"] }, objects: {}, at: {} };
  assert.equal(sentUnder(l, POINT, true).level.id, "g", "the ground made out, the loft not: the ground");
  l.map.seen.tiles.loft = ["2,8"];
  assert.equal(sentUnder(l, POINT, true).level.id, "loft", "the loft made out: the loft");
});

test("a zone of the party's at a point on a loft not revealed is drawn on the ground under it; a foe's there is not, and once revealed both are on the loft", () => {
  const { s, gid } = yard();
  ok(apply(s, { type: "cast", actor: "wizard", spell: "zone-of-truth", slot: 2, hex: POINT }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "zone-of-truth"), sent = () => view(s, ANA).effects.find((x) => x.spell === "zone-of-truth")?.zone;
  assert.equal(fx.zone.origin.z, 10, "premise: the point is on the loft");
  const cells = sent()?.hexes ?? [];
  assert.ok(cells.includes("2,8") && cells.includes("3,8"), "drawn on the ground cells under the point");
  assert.deepEqual(sent().origin, { q: 2, r: 8, z: 10 }, "with its point");
  fx.source = gid;
  assert.equal(sent(), undefined, "a foe's zone on the loft not revealed is not drawn: it stops at the loft's floor");
  s.map.regions[0].revealed = true;
  assert.ok(sent()?.hexes.includes("2,8"), "revealed, it is drawn on the loft");
});

test("a party's Daylight at a point on a loft not revealed lights the ground under it; a foe's does not; revealed, the loft is a floor to it", () => {
  const { s, gid } = yard();
  assert.equal(lightAt(s, UNDER), "dark", "premise: the ground is dark");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "daylight", slot: 3, hex: POINT }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "daylight");
  assert.ok(fx?.terrain?.origin, "premise: Daylight is a lit sphere at its point");
  assert.equal(fx.terrain.origin.z, 10);
  assert.equal(lightAt(s, UNDER), "bright", "the ground under the point is lit");
  assert.equal(lightAt(s, BESIDE), "bright", "and beside it, under the loft");
  assert.equal(lightAt(s, POINT), "bright", "the loft itself is lit");
  assert.equal(lightAt(s, UNDER, lightSources(s, { party: true })), "bright", "for the party's view too");
  fx.source = gid;
  assert.equal(lightAt(s, UNDER), "dark", "a foe's sphere on the loft not revealed stops at its floor");
  assert.equal(lightAt(s, POINT), "bright", "and lights the loft");
  fx.source = "wizard";
  s.map.regions[0].revealed = true;
  assert.equal(lightAt(s, UNDER), "dark", "revealed, the loft is a floor to the party's sphere as well");
  assert.equal(lightAt(s, { q: -3, r: 2, z: 0 }), "bright", "the open ground in reach is lit whatever");
});
