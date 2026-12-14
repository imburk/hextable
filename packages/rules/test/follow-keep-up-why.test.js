// Why a follower is left behind (#1766, playtest V106). A walk or a fight's start that leaves a follower behind sends one `follow` event with a `why`; it used to be "couldn't keep up" for every
// cause. Now each cause has its own: too far to keep up, the way is perilous (a known hazard on the way back to the column; "dangerous" and nameless where players are not told of it), and not
// able to move. Who stops following, the order and every roll are as before: only the words differ. The event is sent to players as it stands (view-events.js), so a hazard is named only if players
// are told of the object.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { keepUpWhy, perilOf } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const follow = (r, id) => r.events.find((e) => e.type === "follow" && e.id === id);

// A single row of floor, q -12 to 12, the party placed at `places` (fighter first) and the three behind it following.
function row(places, { objects = [], walls = [], engage = false, z = 0 } = {}) {
  const tiles = {};
  for (let q = -12; q <= 12; q++) tiles[`${q},0`] = { t: "stone" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "row", name: "Row", starts: [{ q: -12, r: 0 }], levels: [{ id: "ground", name: "Ground", z, tiles }], walls, objects }) }, DM));
  if (!engage) ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: places[i], r: 0, z }; });
  ok(apply(s, { type: "partyFollow", leader: "fighter", shape: "column" }, DM));
  return s;
}
const WALL = [{ id: "w", level: "ground", a: [1.25, -100], b: [1.25, 100], kind: "wall" }];     // east of 0,0: nobody crosses

test("too far: a follower a wall keeps back is told it was too far to keep up", () => {
  const s = row([2, -1, -2, -3], { walls: WALL });
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT));
  assert.equal(follow(r, "rogue").why, "too far to keep up");
  assert.equal(follow(r, "rogue").hazard, undefined);
  assert.equal(s.entities.rogue.follow, undefined, "it stopped following, as before");
  assert.equal(viewEvents(r.events, s, PAT).find((e) => e.type === "follow" && e.id === "rogue").why, "too far to keep up", "players are sent the words as they stand");
});

test("not able to move: a follower who is down is told so, not that it was too far", () => {
  const s = row([2, -1, -2, -3]);
  s.entities.rogue.hp = 0;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 7, r: 0 } }, PAT));
  assert.equal(follow(r, "rogue").why, "not able to move");
  assert.equal(s.entities.rogue.follow, undefined);
});

test("not able to move: a follower with no way open to it (held by a grapple, Speed 0) is told so", () => {
  const s = row([2, -1, -2, -3]);
  s.entities.cleric.cond = { ...s.entities.cleric.cond, restrained: true };
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 8, r: 0 } }, PAT));
  const f = follow(r, "cleric");
  assert.ok(f, "the restrained cleric was left behind");
  assert.equal(f.why, "not able to move");
});

// The leader flies over a plate the party has found; on foot, the follower's way back to the column runs over it, and a walker keeps off a spotted trap.
function flown(state, known = true) {
  const s = row([2, 1, 0, -1], { objects: [{ id: "plate", def: "poisoned-darts", level: "ground", at: { q: 5, r: 0 }, state }] });
  s.entities.fighter.speeds = { ...s.entities.fighter.speeds, fly: 60 };
  s.entities.fighter.hover = true;
  return s;
}

test("the way is perilous: a known trap on the leader's way names the hazard to the DM and the table", () => {
  const s = flown("found");
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 9, r: 0 } }, PAT));
  const f = follow(r, "rogue");
  assert.ok(f, "the rogue was left at the plate");
  assert.equal(f.why, "the way is perilous");
  assert.equal(typeof f.hazard, "string");
  assert.ok(f.hazard.length > 0);
  assert.equal(s.entities.rogue.follow, undefined);
  assert.deepEqual(viewEvents(r.events, s, PAT).find((e) => e.type === "follow" && e.id === "rogue"), f);
});

test("the way is dangerous: a trap in a room the party has not seen is not named", () => {
  const s = flown("found");
  const far = Array.from({ length: 8 }, (_, i) => `${i + 5},0`), near = Array.from({ length: 17 }, (_, i) => `${i - 12},0`);
  s.map.regions = [{ id: "near", name: "Near", level: "ground", hexes: near, revealed: true }, { id: "far", name: "Far", level: "ground", hexes: far }];
  const spot = { q: 5, r: 0, z: 0 };
  assert.deepEqual(perilOf(s, s.entities.rogue, spot), { hazard: null }, "the engine still keeps off it, but has no name to give");
  assert.deepEqual(keepUpWhy(s.entities.rogue, new Map([["x", 1]]), { hazard: null }), { why: "the way is dangerous" });
  s.map.regions[1].revealed = true;
  assert.equal(typeof perilOf(s, s.entities.rogue, spot).hazard, "string", "named once the room is seen");
});

// A fight starting as the leader walks up to a foe brings the column up behind it (`catchUp`); one that cannot be is left behind, and told why in the same words.
const fightRow = (places, walls, foe = 8) => {
  const s = row(places, { engage: true, walls });
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: foe, r: 0 } }, DM));
  return s;
};
test("a fight starts: a follower who is down is told it was not able to move", () => {
  const s = fightRow([-8, -9, -10, -11], []);
  s.entities.rogue.hp = 0;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 7, r: 0 } }, PAT));
  assert.ok(s.encounter, "the walk started a fight");
  assert.equal(follow(r, "rogue")?.why, "not able to move");
});
test("a fight starts: a follower a wall keeps out of it is told it was too far to keep up", () => {
  const s = fightRow([2, -1, -2, -3], WALL, 10);
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 8, r: 0 } }, PAT));
  assert.ok(s.encounter, "the walk started a fight");
  assert.equal(follow(r, "rogue")?.why, "too far to keep up");
});

test("too far, not perilous: a wall between the follower and a known trap on the leader's way reads as too far", () => {
  const s = row([2, -1, -2, -3], { walls: WALL, objects: [{ id: "plate", def: "poisoned-darts", level: "ground", at: { q: 3, r: 0 }, state: "found" }] });
  s.entities.fighter.speeds = { ...s.entities.fighter.speeds, fly: 60 };
  s.entities.fighter.hover = true;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 6, r: 0 } }, PAT));
  assert.equal(follow(r, "rogue").why, "too far to keep up");
  assert.equal(follow(r, "rogue").hazard, undefined);
});

test("the way is perilous off the ground floor too: a follower well short of the plate, on a level 10 feet up, is told so", () => {
  const s = row([-1, -3, -4, -5], { z: 10, objects: [{ id: "plate", def: "poisoned-darts", level: "ground", at: { q: 5, r: 0 }, state: "found" }] });
  s.entities.fighter.speeds = { ...s.entities.fighter.speeds, fly: 60 };
  s.entities.fighter.hover = true;
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 9, r: 0 } }, PAT));
  const far = ["rogue", "cleric", "wizard"].filter((id) => s.entities[id].pos.q < 4);
  assert.ok(far.length, "a follower stopped well short of the plate, not beside it");
  for (const id of far) assert.equal(follow(r, id).why, "the way is perilous", id);
  assert.equal(follow(r, far[0]).hazard, "Poisoned Darts");
});
