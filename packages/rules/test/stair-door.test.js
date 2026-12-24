// A door at the head of a stair, across levels (#2102, 1; dress rehearsal 2026-12-24, major 1 b). A stair climbs from a cellar 30 feet down to a cell at -2.5 ft, and the door out of the stairwell is
// drawn on the ground level, on the edge between the stair head and a room the party has not been shown. The ground level has no tile over the stair head. A hero at the stair head stands within a
// step of the door's floor: the door is offered in its Use list and may be opened. The side of a door in a column its own level has no tile in is the cell of the level whose floor there is within a
// step of the door's (space.js `sideLevel`, engine/world.js `objectShown`). A stair head more than a step below the door's floor does not reach it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, usesFor } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { objectShown } from "../src/engine/world.js";
import { nearLevel, sideLevel } from "../src/space.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };

// Ground: every cell of a 9 by 9 sheet but the stairwell along r = 0 west of q = 1. The room east of the door (q >= 1) is a region not revealed. Cellar, 30 ft down: the stair, rising 5 ft a cell to
// `head` feet over the cellar's floor at 0,0. The door stands on the ground cell 1,-1, on its edge to 0,0 (direction 4).
function keep({ head = 27.5 } = {}) {
  const ground = {}, cellar = {}, room = [];
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    const k = `${q},${r}`;
    if (r === 0 && q <= 0) cellar[k] = { t: "stone", h: head + q * 5 };
    else { ground[k] = { t: "stone" }; if (q >= 1) room.push(k); }
  }
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "keep", name: "Keep", starts: [{ q: -2, r: 2 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "cellar", name: "Cellar", z: -30, tiles: cellar }],
    objects: [{ id: "bd", def: "door-wooden", level: "ground", at: { q: 1, r: -1 }, edge: 4, state: "closed", name: "Barred door" }],
    regions: [{ id: "scullery", name: "Scullery", level: "ground", hexes: room, revealed: false }, { id: "stair", name: "Stair", level: "cellar", hexes: Object.keys(cellar), revealed: true }] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  must(s, { type: "setting", key: "autoEngage", value: false });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  return s;
}

test("a hero at the stair head, on the cellar level, is offered the ground-floor door on its own edge, and opens it", () => {
  const s = keep(), e = s.entities.fighter;
  assert.equal(e.pos.z, -2.5, "the stair head is 2.5 ft under the ground floor");
  assert.equal(sideLevel(s.map, "ground", { q: 0, r: 0 }, 0), "cellar", "the door's side over the stairwell is the stair head's cell");
  assert.equal(objectShown(s.map, s.map.objects[0]), true, "the door is shown from the stair head though the room behind it is not");
  const uses = usesFor(s, e).filter((u) => u.object === "bd");
  assert.deepEqual(uses.map((u) => [u.verb, u.why]), [["open", ""]], "Open is offered");
  const v = view(s, PAT);
  assert.deepEqual(usesFor(v, v.entities.fighter).filter((u) => u.object === "bd").map((u) => u.verb), ["open"], "and offered on the player's own view, as the client reads it");
  must(s, { type: "use", actor: "fighter", object: "bd", verb: "open" }, PAT);
  assert.equal(s.map.objects[0].state, "open");
});

test("a stair head more than a step below the door's floor does not reach it, and a hero one cell down the stair is not offered it", () => {
  const low = keep({ head: 24 });
  assert.equal(low.entities.fighter.pos.z, -6);
  assert.equal(sideLevel(low.map, "ground", { q: 0, r: 0 }, 0), null, "no floor within a step of the door's");
  assert.equal(objectShown(low.map, low.map.objects[0]), false, "the door is not shown from a stair head it cannot be reached from");
  assert.deepEqual(usesFor(low, low.entities.fighter).filter((u) => u.object === "bd"), []);
  assert.equal(apply(low, { type: "use", actor: "fighter", object: "bd", verb: "open" }, PAT).ok, false);
  const s = keep();
  must(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } });
  assert.deepEqual(usesFor(s, s.entities.fighter).filter((u) => u.object === "bd"), [], "a cell down the stair is out of reach");
});

// #2102, 2: a hero at the stair head beside the yard is at the yard's level. The staged fight's party filter (engine/dm.js `stagedFight`, the client's `fightPlan`) takes a party member a step from a floor of the
// fight's levels, in its cell or one beside it (space.js `nearLevel`), as one on them; one on the cellar floor 30 ft under the yard is not.
test("a hero at the stair head is a step from the ground level's floor; one down in the cellar is not", () => {
  const s = keep(), levels = new Set(["ground"]);
  assert.equal(nearLevel(s.map, s.entities.fighter.pos, levels), true, "at -2.5 ft beside the ground floor");
  assert.equal(nearLevel(s.map, { q: -3, r: 0, z: -12.5 }, levels), false, "down the stair, 12.5 ft under it");
  assert.equal(nearLevel(s.map, { q: 0, r: 0, z: -30 }, levels), false, "on the cellar floor");
  assert.equal(nearLevel(s.map, s.entities.fighter.pos, new Set()), false, "no level named, nothing near");
});
