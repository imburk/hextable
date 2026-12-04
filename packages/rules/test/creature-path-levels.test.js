// A creature's walk on stacked levels (#1304, DEBT T162 (3)): a player is sent a step of a `moved` path only when its cell is seen on the level the step is on (a step's z names it: `under`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Two floors over the same columns (ground z 0, upper z 10). The wizard stands on the ground floor under los: its cells are in view, the floor above is not.
function tower(sight = "los") {
  const g = {}, u = {};
  for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) { g[`${q},${r}`] = { t: "stone" }; u[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  const map = newMap({ id: "tower", name: "Tower", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "Ground", z: 0, tiles: g }, { id: "up", name: "Upper", z: 10, tiles: u }] });
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.sight = sight;
  s.entities.wizard.pos = { q: 0, r: 0, z: 0 };
  s.entities.gob = { id: "gob", name: "Goblin", side: "foe", pos: { q: 3, r: 0, z: 10 }, hp: 7, hpMax: 7, speed: 30, ac: 13, size: "small", conditions: [], abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } };
  return s;
}
const ev = (path) => [{ type: "moved", id: "gob", path: structuredClone(path) }];
const sent = (s, path) => viewEvents(ev(path), s, ANA).filter((e) => e.type === "moved").flatMap((e) => e.path.map((h) => `${h.q},${h.r},${h.z}`));

// A creature the party cannot see is told of nowhere; one that ends its walk in view, on the floor they see, is told of, and its path with it.
test("premise: a creature that walked the floor above and came down into view is not placed for the party on the steps above, though their columns are in view", () => {
  const s = tower();
  s.entities.gob.pos = { q: 5, r: 0, z: 0 };
  assert.deepEqual(sent(s, [{ q: 3, r: 0, z: 10 }, { q: 4, r: 0, z: 10 }, { q: 4, r: 0, z: 0 }, { q: 5, r: 0, z: 0 }]), ["4,0,0", "5,0,0"], "the steps above are dropped, those below are sent");
});

test("the same walk wholly on the floor they see is sent whole", () => {
  const s = tower();
  s.entities.gob.pos = { q: 4, r: 0, z: 0 };
  assert.deepEqual(sent(s, [{ q: 3, r: 0, z: 0 }, { q: 4, r: 0, z: 0 }]), ["3,0,0", "4,0,0"]);
});

test("a step with no height is judged by the column as it was", () => {
  const s = tower();
  s.entities.gob.pos = { q: 4, r: 0, z: 0 };
  assert.deepEqual(sent(s, [{ q: 3, r: 0 }]), ["3,0,undefined"]);
});

test("under rooms the path is sent whole, as it was", () => {
  const s = tower("rooms");
  assert.equal(sent(s, [{ q: 3, r: 0, z: 10 }, { q: 4, r: 0, z: 0 }]).length, 2);
});
