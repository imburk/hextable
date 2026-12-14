// A column led over a trap plate in a one-hex corridor under open ground (#1797, playtest keep-through 14 Dec). The leader sets the plate off and stops on it; its next walk sets off from there, so the
// line the column is drawn along (`trailOf`) carries on straight from the plate for those at the back to stand on, while the corridor bends. The cells of that straight line that exist only on the
// ground above the corridor (30 feet up) were taken for the column's line, and two of the three followers climbed out of the corridor onto the grass to reach them, were left up there and were told
// they were "too far to keep up". The line carried on has the height the walk set off from: a follower stays down in the corridor behind the plate, and is told the way is perilous.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { along, trailOf } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// A corridor one hex wide at z -30 running down the rows and bending a hex west every second row: (8,0) (8,1) (7,2) (7,3) ... (3,10) (3,11) (2,12) (2,13) (1,14) (1,15) (0,16). A field of grass at z 0 lies
// over its first part (rows 0 to 10) and not over the rest, as a lawn ends at a cliff: from the open cells of the corridor a face 30 feet high is climbed up to the lawn. The plate is at (2,12).
const corridor = [];
for (let r = 0; r <= 16; r++) corridor.push([8 - Math.floor(r / 2), r]);
function cellar({ plate = [2, 12], at = [[3, 11], [3, 10], [4, 9], [4, 8]] } = {}) {
  const down = {}, up = {};
  for (const [q, r] of corridor) down[`${q},${r}`] = { t: "stone" };
  for (let q = 0; q <= 12; q++) for (let r = 0; r <= 10; r++) up[`${q},${r}`] = { t: "grass" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "c", name: "Cellar", starts: [{ q: 3, r: 11 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: up }, { id: "cellar", name: "Cellar", z: -30, tiles: down }],
    objects: [{ id: "plate", def: "poisoned-darts", level: "cellar", at: { q: plate[0], r: plate[1] }, state: "hidden" }] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: at[i][0], r: at[i][1], z: -30 }; });
  ok(apply(s, { type: "partyFollow", leader: "fighter", shape: "column" }, DM));
  return s;
}
const FOLLOWERS = ["rogue", "cleric", "wizard"];
const go = (s, q, r) => ok(apply(s, { type: "move", actor: "fighter", to: { q, r } }, PAT));

test("a column led over a plate in a corridor under open ground: none of the followers climbs out onto the grass above", () => {
  const s = cellar();
  const first = go(s, 2, 12);
  assert.ok(first.events.some((e) => e.type === "triggered"), "the leader set the plate off, and stopped on it");
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: 2, r: 12 });
  const r = go(s, 1, 14);
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: 1, r: 14 }, "the leader walked on");
  for (const id of FOLLOWERS) {
    assert.equal(s.entities[id].pos.z, -30, `${id} stayed down in the corridor (at ${s.entities[id].pos.q},${s.entities[id].pos.r},z${s.entities[id].pos.z})`);
    assert.ok(!r.events.some((e) => e.type === "moved" && e.id === id && e.path.some((p) => p.z === 0)), `${id} did not climb up to the ground`);
  }
});

test("a column led over a plate in a corridor: the followers the plate keeps back are told the way is perilous, not that they were too far", () => {
  const s = cellar();
  go(s, 2, 12);
  const r = go(s, 1, 14);
  for (const id of FOLLOWERS) {
    const f = r.events.find((e) => e.type === "follow" && e.id === id);
    assert.ok(f, `${id} stopped following`);
    assert.equal(f.why, "the way is perilous", `${id}: ${f.why}`);
    assert.equal(f.hazard, "Poisoned Darts");
  }
});

test("the line a column is drawn along holds its carried-on cells to the height the walk set off from; the cells walked are held to nothing", () => {
  const trail = trailOf([{ q: 5, r: 7, z: -30 }, { q: 5, r: 6, z: -30 }], null);
  assert.equal(trail.tailFrom, 2);
  assert.equal(trail.tailZ, -30);
  const tail = trail[3];
  assert.deepEqual(along(trail, { ...tail, z: -30 }), { d: 0, i: 3 }, "a place at the walk's height is on the line");
  assert.ok(along(trail, { ...tail, z: 0 }).d >= 1, "the ground 30 feet above is off it: only the walked cells are near it");
  assert.deepEqual(along(trail, { q: 5, r: 7, z: 0 }), { d: 0, i: 0 }, "but a walked cell counts at any height, as before");
  assert.equal(trailOf([{ q: 5, r: 7 }, { q: 5, r: 6 }], null).tailZ, null, "a path with no heights holds nothing to one");
});
