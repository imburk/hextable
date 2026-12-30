// #2355 (the sea cave play of 30 Dec): what is said before the roll. Here: a shut door between two creatures is named as a door in the refusal, and one the party does not know of reads as a wall.
// The twins are in packages/server/test/said-before-twin.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const CELLS = H.range({ q: 0, r: 0 }, 6);
const G = gridOf({ grid: "hex" });
// A wall down every cell side between column 0 and column 1 but the one at (0,0 to 1,0), where `door` stands (null: wall there too).
function scene(door, { sight = "rooms" } = {}) {
  const tiles = Object.fromEntries(CELLS.map((h) => [H.col(h), { t: "stone" }]));
  const walls = CELLS.filter((h) => h.q === 0).flatMap((h) => [0, 1].filter((edge) => !(door && h.r === 0 && edge === 0)).map((edge) => G.edgeSegment(h, edge))).map((seg, i) => ({ id: `e${i}`, level: "ground", kind: "wall", a: seg[0], b: seg[1] }));
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: door ? [{ id: "dx", level: "ground", at: { q: 0, r: 0 }, edge: 0, ...door }] : [] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  if (sight !== "rooms") must(s, { type: "setting", key: "sight", value: sight });
  must(s, { type: "setting", key: "autoEngage", value: false });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  must(s, { type: "place", actor: "cleric", to: { q: 1, r: 0 } });
  return s;
}
const refusal = (s, ctx = PAT) => {
  const r = apply(s, { type: "attack", actor: "fighter", target: "cleric", attack: s.entities.fighter.attacks[0].id }, ctx);
  assert.equal(r.ok, false);
  return r.error;
};
const names = (s) => [s.entities.fighter.name, s.entities.cleric.name];

for (const sight of ["rooms", "los", "light"]) {
  test(`a shut door between them is named as one, and said to open where it does (${sight})`, () => {
    const s = scene({ def: "door-wooden", state: "closed" }, { sight }), [a, b] = names(s);
    assert.equal(refusal(s), `There is a closed wooden door between ${a} and ${b}. It can be opened.`);
    assert.equal(refusal(s, DM), `There is a closed wooden door between ${a} and ${b}. It can be opened.`);
  });
  test(`a secret door nobody has found reads as the wall it passes for (${sight})`, () => {
    const s = scene({ def: "secret-door", state: "secret" }, { sight }), [a, b] = names(s);
    assert.equal(refusal(s), `There is a wall between ${a} and ${b}.`);
    assert.equal(refusal(s), refusal(scene(null, { sight })));
  });
}
test("a locked door is named as locked, with no word of opening it; a wall is a wall", () => {
  const s = scene({ def: "door-wooden", state: "locked" }), [a, b] = names(s);
  assert.equal(refusal(s), `There is a locked wooden door between ${a} and ${b}.`);
  assert.equal(refusal(scene(null)), `There is a wall between ${a} and ${b}.`);
});
