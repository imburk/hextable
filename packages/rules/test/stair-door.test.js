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
import { gridOf } from "../src/grid.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };

// Ground: a 9 by 9 sheet, all of it one room the party has not been shown (the scullery), but the stairwell along r = 0 west of q = 1: open (`roof: false`), or roofed by the ground floor's rock but for the stair
// head at 0,0 (`roof: true`, as the private module's stair is). Cellar, 30 ft down: the stair, rising 5 ft a cell to `head` feet over the cellar's floor at 0,0, a room the party has been shown. Walls on both
// levels close the stair head's sides but the door's, and the cellar's leave the way down the stair (direction 3) open: the door stands on the ground cell 1,-1, on its edge to 0,0 (direction 4), and the room behind it is not seen
// from the stair head. The fighter alone is on the map.
function keep({ head = 27.5, roof = true, sight = "rooms" } = {}) {
  const ground = {}, cellar = {};
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    const k = `${q},${r}`;
    if (r === 0 && q <= 0) { cellar[k] = { t: "stone", h: head + q * 5 }; if (roof && q < 0) ground[k] = { t: "rock" }; }
    else ground[k] = { t: "stone" };
  }
  const G = gridOf({ grid: "hex" });
  // The ground floor's walls close the stairwell's head on every side but the door's (the west side too: over the stair's roof); the cellar's close it but down the stair.
  const walls = [["ground", [0, 2, 3, 4, 5]], ["cellar", [0, 2, 4, 5]]].flatMap(([level, edges]) => edges.map((edge) => { const [a, b] = G.edgeSegment({ q: 0, r: 0 }, edge); return { id: `w-${level}-${edge}`, level, kind: "wall", a, b }; }));
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "keep", name: "Keep", starts: [{ q: 2, r: 2 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "cellar", name: "Cellar", z: -30, tiles: cellar }], walls,
    objects: [{ id: "bd", def: "door-wooden", level: "ground", at: { q: 1, r: -1 }, edge: 4, state: "closed", name: "Barred door" }],
    regions: [{ id: "scullery", name: "Scullery", level: "ground", hexes: Object.keys(ground), revealed: false }, { id: "stair", name: "Stair", level: "cellar", hexes: Object.keys(cellar), revealed: true }] }) });
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  if (sight !== "rooms") must(s, { type: "setting", key: "sight", value: sight });
  must(s, { type: "setting", key: "autoEngage", value: false });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  s.map.regions[0].revealed = false;           // the loaded map put the party at its start, in the room; only the fighter is left, at the stair head
  if (roof && head === 27.5) {               // up the roofed stair, nothing past the walls is seen (an open stairwell shows the room from the step below)
    must(s, { type: "move", actor: "fighter", to: { q: -1, r: 0 } });
    must(s, { type: "move", actor: "fighter", to: { q: 0, r: 0 } });
  }
  assert.equal(s.map.regions[0].revealed, false, "the room behind the door is not shown from the stair head: walking up to it shows nothing past the walls");
  return s;
}

for (const sight of ["rooms", "los", "light"]) for (const roof of [true, false]) {
  test(`${sight}, ${roof ? "roofed" : "open"} stairwell: the player's own view has the door at the stair head, offers Open, and a player's use opens it; the room behind stays unshown`, () => {
    const s = keep({ sight, roof });
    const v = view(s, PAT);
    const d = v.map.objects.find((o) => o.id === "bd");
    assert.ok(d, "the player is sent the door");
    assert.equal(d.name, undefined, "by its kind: the room behind it is not shown");
    assert.ok(!v.map.levels.some((l) => l.id === "ground" && Object.keys(l.tiles).some((k) => k !== "-1,0" && !(roof && /^-\d,0$/.test(k)))), "no cell of the room behind is sent");
    assert.deepEqual(usesFor(v, v.entities.fighter).filter((u) => u.object === "bd").map((u) => u.verb), ["open"], "Open on the player's view, as the client reads it");
    must(s, { type: "use", actor: "fighter", object: "bd", verb: "open" }, PAT);
    assert.equal(s.map.objects[0].state, "open");
  });
}

test("a door on another level is not shown by a cell no room holds: the stair head out of every region shows no door", () => {
  const s = keep();
  s.map.regions = s.map.regions.filter((r) => r.id !== "stair");
  assert.equal(objectShown(s.map, s.map.objects[0]), false);
  assert.equal(view(s, PAT).map.objects.some((o) => o.id === "bd"), false);
});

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
