// #2355: the twins of what is said before the roll (packages/rules/test/said-before.test.js has the words themselves). A refusal names a shut door only where the party knows of it: a secret door nobody has
// found, and a shut door in a place not shown, are told in the same bytes as the wall in their place.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gridOf } from "../../rules/src/grid.js";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { twin } from "./twin.js";

const CELLS = H.range({ q: 0, r: 0 }, 6);
const G = gridOf({ grid: "hex" });
const WALL = /^There is a wall between .+ and .+\.$/;
// A wall across the hall, down every cell side east of column `at` but the one at (at,0), which holds `door` or (null) more wall. `hidden`: the wall stands in a passage between two more walls, not shown.
function hall(door, { at = 0, hidden = false } = {}) {
  const tiles = Object.fromEntries(CELLS.map((h) => [H.col(h), { t: "stone" }]));
  const column = (q, gap) => CELLS.filter((h) => h.q === q).flatMap((h) => [0, 1].filter((edge) => !(gap && h.r === 0 && edge === 0)).map((edge) => G.edgeSegment(h, edge)));
  // Shut off on both sides, so that nobody beside the passage has it shown to them.
  const walls = [...column(at, door), ...(hidden ? [...column(at - 2), ...column(at + 2)] : [])].map((seg, i) => ({ id: `e${i}`, level: "ground", kind: "wall", a: seg[0], b: seg[1] }));
  return newMap({ id: "hall", name: "Hall", starts: [{ q: -3, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: door ? [{ id: "dx", level: "ground", at: { q: at, r: 0 }, edge: 0, ...door }] : [],
    regions: hidden ? [{ id: "strip", name: "The passage", level: "ground", hexes: CELLS.filter((h) => h.q >= at - 1 && h.q <= at + 2).map(H.col), revealed: false }] : [] });
}
// Pat's wizard aims Fire Bolt at the cleric across the wall, and is refused in both worlds; what Pat is sent must be the same bytes.
function struck(sight, { door, at, hidden, from, foe }) {
  let told;
  const world = (d) => (w) => {
    w.must({ type: "loadMap", map: hall(d, { at, hidden }) });
    if (sight !== "rooms") w.must({ type: "setting", key: "sight", value: sight });
    w.must({ type: "place", actor: "cleric", to: { q: foe, r: 0 } });
    w.must({ type: "place", actor: "wizard", to: { q: from, r: 0 } });
  };
  twin({
    players: ["Pat"],
    setup(w) {
      for (const id of Object.keys(w.state.entities)) if (id !== "wizard" && id !== "cleric") delete w.state.entities[id];
      w.state.entities.wizard.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
    },
    steps: [(w) => { told = w.act("Pat", { type: "cast", actor: "wizard", spell: "fire-bolt", target: "cleric" }); }],
  }, { hide: world(door), plain: world(null) });
  return told;
}
for (const sight of ["rooms", "los", "light"]) {
  test(`a secret door nobody has found is refused in the bytes of the wall it passes for (${sight})`, () => {
    assert.match(struck(sight, { door: { def: "secret-door", state: "secret" }, at: 0, from: 0, foe: 1 }), WALL);
  });
}
test("a shut door in a place not shown is refused in the bytes of the wall in its place", () => {
  assert.match(struck("rooms", { door: { def: "door-wooden", state: "closed" }, at: 0, hidden: true, from: -3, foe: 4 }), WALL);
});
