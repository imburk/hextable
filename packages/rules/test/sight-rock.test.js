// #2056 (KT51 dress rehearsal, finding 1): under the sight rules `los` and `light` sight left a level through its rock. #2047 stopped a line between two levels at a floor tile; where the level had no
// tile in a column (the rock beside a cellar's rooms) nothing stopped it, so a hero in a cellar was sent the rooms of the levels under it. Now a level's height is solid wherever the level has no tile,
// unless the map says the column is open there (open to the sky, a stair, a way an object makes), and a wall stops a line under its foot. Design: docs/specs/maps-and-objects.md, "Build notes: sight
// through rock (#2056)". The hole, the rim, the loft and the roof of #2047 are pinned in sight-floors.test.js and stay as they were.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { inView } from "../src/sight.js";
import { tilesInSight } from "../src/vision.js";

const at = (q, r, z = 0) => ({ q, r, z });
const cells = (c, n) => H.range(c, n);
const tiles = (hs, t = "stone", h) => Object.fromEntries(hs.map((x) => [H.col(x), h === undefined ? { t } : { t, h }]));
const level = (id, z, ts) => ({ id, name: id, z, tiles: ts });
// The wall on the edge two hexes share: the two corners of `a` nearest `b`.
function edge(map, id, lv, a, b) {
  const G = gridOf(map), c = G.center(b), cs = G.corners(a, 1).slice().sort((x, y) => Math.hypot(x[0] - c[0], x[1] - c[1]) - Math.hypot(y[0] - c[0], y[1] - c[1]));
  return { id, level: lv, a: cs[0], b: cs[1], kind: "wall" };
}
// A cellar 30 feet down (two hexes round 0,0), a crypt 60 feet down beside it and not under it (one hex round 4,0), and whatever ground is asked for over them.
function keep({ ground = cells(at(0, 0), 8), crypt = cells(at(4, 0), 1), walls = false } = {}) {
  const map = newMap({ id: "k", name: "Keep", levels: [level("ground", 0, tiles(ground)), level("cellar", -30, tiles(cells(at(0, 0), 2))), level("crypt", -60, tiles(crypt))] });
  if (walls) map.walls = cells(at(0, 0), 2).flatMap((h) => H.neighbors(h).filter((n) => H.dist(n, at(0, 0)) > 2).map((n, i) => edge(map, `w${h.q},${h.r},${i}`, "cellar", h, n)));
  return map;
}
const cryptSeen = (map, eye) => [...tilesInSight(map, eye).values()].filter((t) => t.level === "crypt").length;

test("the rock beside a cellar stops a line down to a room of the level under it: the crypt has no cellar tile over it, and the yard is over both", () => {
  const map = keep();
  const eye = at(2, 0, -30);
  for (const t of cells(at(4, 0), 1)) { assert.equal(inView(map, eye, { ...t, z: -60 }), false, `the crypt at ${t.q},${t.r} from the cellar's edge`); assert.equal(inView(map, { ...t, z: -60 }, eye), false, "either way round"); }
  for (const h of cells(at(0, 0), 2)) assert.equal(cryptSeen(map, { ...h, z: -30 }), 0, `nothing of the crypt from the cellar at ${h.q},${h.r}`);
  assert.equal(cryptSeen(map, at(3, 0)), 0, "nor from the yard over it");
});

test("a column with no tile at all is no opening: the rock, or what is beyond the map", () => {
  // No ground over the crypt or beside the cellar: the column between them (3,0 has a crypt tile; take the crypt further out) holds nothing.
  const far = keep({ ground: cells(at(0, 0), 2), crypt: [at(5, 0), at(6, 0)] });
  assert.equal(inView(far, at(2, 0, -30), at(5, 0, -60)), false, "across a column the map has nothing in");
  assert.equal(inView(far, at(2, 0, -30), at(6, 0, -60)), false);
});

test("the edge of a level that is open to the sky is still looked over, as the edge of a loft is; a wall on that edge stands on rock and stops the line under its foot", () => {
  // The crypt lies in the open beside the cellar (no ground over either: a ledge above a lower ledge).
  const open = keep({ ground: [] });
  assert.equal(inView(open, at(2, 0, -30), at(3, 0, -60)), true, "down from the edge");
  assert.ok(cryptSeen(open, at(2, 0, -30)) > 0);
  const walled = keep({ ground: [], walls: true });
  assert.equal(inView(walled, at(2, 0, -30), at(3, 0, -60)), false, "the cellar's wall is on that edge, and the line went under it");
  for (const h of cells(at(0, 0), 2)) assert.equal(cryptSeen(walled, { ...h, z: -30 }), 0, `nothing of the crypt from inside the walls at ${h.q},${h.r}`);
  // The same wall, one level: nothing is changed for a line that is not between levels (a line inside the cellar is as it was).
  assert.equal(inView(walled, at(0, 0, -30), at(2, 0, -30)), true);
});

test("a stair is an opening: its steps are tiles raised from their own level, under a floor that is not the sky", () => {
  // A stair of eleven steps down from the yard to a cellar 30 feet under it, 2.5 feet a hex (cellar tiles, `h` 27.5 down to 2.5), in a stairwell the ground has no tile over; a floor 20 feet up is over all of it.
  const steps = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`${3 + i},0`, { t: "stone", h: 27.5 - 2.5 * i }]));
  const yard = cells(at(0, 0), 16).filter((h) => !(h.r === 0 && h.q >= 3 && h.q <= 15));
  const map = newMap({ id: "s", name: "Stair", levels: [level("ground", 0, tiles(yard)), level("cellar", -30, { ...steps, "14,0": { t: "stone" }, "15,0": { t: "stone" } }), level("upper", 20, tiles(cells(at(0, 0), 16)))] });
  assert.equal(inView(map, at(2, 0), at(6, 0, -10)), true, "down the stair from its head");
  assert.equal(inView(map, at(2, 0), at(10, 0, -20)), true);
  // The same well with no steps in it (a shaft with a floor at its foot, roofed over): the floor of the yard's level is rock there, and the far foot of it is not seen from the head.
  const shaft = newMap({ id: "h", name: "Shaft", levels: [level("ground", 0, tiles(yard)), level("cellar", -30, tiles(Array.from({ length: 13 }, (_, i) => at(3 + i, 0)))), level("upper", 20, tiles(cells(at(0, 0), 16)))] });
  assert.equal(inView(shaft, at(2, 0), at(8, 0, -30)), false, "a room under the yard's level with no tile over it, under a floor higher up");
  // An object that joins two places there (a ladder down it) makes its column a way.
  shaft.objects = [{ id: "ladder", def: "ladder", level: "ground", at: { q: 2, r: 0 }, state: "there", to: { q: 3, r: 0, z: -30 } }];
  assert.equal(inView(shaft, at(2, 0), at(3, 0, -30)), true, "down the ladder's shaft");
});
