// Map objects pushed on stacked levels (#1302, DEBT T162 (3)): a player is sent the end of a `moved` line only when the cell is seen on the object's own level.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Two floors over the same columns. The wizard stands on the ground floor under los and sees its cells; the floor above is out of sight.
function tower(sight = "los") {
  const g = {}, u = {};
  for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) { g[`${q},${r}`] = { t: "stone" }; u[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  const map = newMap({ id: "tower", name: "Tower", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "Ground", z: 0, tiles: g }, { id: "up", name: "Upper", z: 10, tiles: u }] });
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.sight = sight;
  s.map.objects.push({ id: "k", def: "chest", level: "up", at: { q: 3, r: 0 }, state: "closed", loose: true });
  return s;
}
const moved = { type: "object", object: "k", name: "Chest", state: "closed", stateName: "Closed", verb: "moved", from: { q: 3, r: 0 }, to: { q: 5, r: 0 } };
const sent = (s) => viewEvents([structuredClone(moved)], s, ANA).filter((e) => e.type === "object" && e.verb === "moved");

test("premise: the party sees the ground floor only; an object pushed on the floor above is not placed for them", () => {
  const s = tower();
  const sight = view(s, ANA).sight;
  assert.ok(sight.now.g?.includes("3,0") && sight.now.g.includes("5,0"), "the ground cells are in view");
  assert.ok(!sight.now.up?.includes("5,0"), "the cells above are not");
  assert.equal(JSON.stringify(sent(s)).includes("5,0"), false, "so the end is not sent");
  assert.equal(sent(s).length, 0);
});

test("the ends are judged on the object's own level: seen above, seen below", () => {
  const s = tower();
  s.map.objects[0].level = "g";
  const e = sent(s);
  assert.equal(e.length, 1);
  assert.deepEqual([e[0].from, e[0].to], [moved.from, moved.to], "on the floor they see, both ends are sent");
});

test("under rooms the same: only a revealed region on the object's level counts, not one on another level over the same cells", () => {
  const s = tower("rooms");
  const hexes = []; for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) hexes.push(`${q},${r}`);
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes, revealed: true }, { id: "ur", name: "Loft", level: "up", hexes, revealed: false });
  assert.equal(sent(s).length, 0, "the loft is not revealed: nothing of where its chest went");
  s.map.regions.find((r) => r.id === "ur").revealed = true;
  assert.equal(sent(s).length, 1, "revealed: both ends");
});
