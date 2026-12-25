// #2180 (hand playtest 25 Dec): a follower took the surface square above a diver, so nobody could surface; and followers dropped off with no reason said.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ids = ["fighter", "rogue", "cleric", "wizard"];
const follow = (r, id) => r.events.find((e) => e.type === "follow" && e.id === id);

// A pool 10 ft deep east of q = 0, stone west of it.
function pool() {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), h.q >= 0 ? { t: "water", depth: 10 } : { t: "stone" }]));
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "pool", name: "Pool", starts: [{ q: -1, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ids.forEach((id, i) => { s.entities[id].pos = { q: -2 - i, r: 0, z: 0 }; });
  ok(apply(s, { type: "partyFollow", leader: "fighter", shape: "column" }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0, z: 0 } }, DM));
  return s;
}
const over = (s) => ids.slice(1).filter((id) => s.entities[id].pos.q === s.entities.fighter.pos.q && s.entities[id].pos.r === s.entities.fighter.pos.r);

test("a follower does not take the space straight above a diver, and the diver surfaces again", () => {
  const s = pool();
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0, z: -5 } }, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: 3, r: 0, z: -5 });
  assert.deepEqual(over(s), [], "nobody stands above the diver");
  assert.ok(ids.slice(1).some((id) => s.entities[id].follow === "fighter"), "they still follow");
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0, z: 0 } }, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: 3, r: 0, z: 0 });
});

test("a stop says why: moved on its own, the one who takes the lead, and the Party walk's reasons from a closed list", () => {
  const s = pool();
  assert.equal(follow(ok(apply(s, { type: "move", actor: "rogue", to: { q: 1, r: 1, z: 0 } }, DM)), "rogue").why, "moved on its own");
  assert.equal(follow(ok(apply(s, { type: "partyFollow", leader: "cleric" }, DM)), "cleric").why, "takes the lead");
  const before = JSON.stringify(s);
  for (const why of ["because", "toString", 3]) assert.equal(apply(s, { type: "follow", actor: "wizard", leader: null, why }, DM).ok, false, String(why));
  assert.equal(JSON.stringify(s), before, "a refused stop changes nothing");
  assert.equal(follow(ok(apply(s, { type: "follow", actor: "wizard", leader: null, why: "way" }, DM)), "wizard").why, "no way through");
  assert.equal(follow(ok(apply(s, { type: "follow", actor: "fighter", leader: null }, DM)), "fighter").why, undefined, "one who was asked to stop is told no more");
});
