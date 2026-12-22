// #2056 (KT51 dress rehearsal, finding 1): under the sight rules `los` and `light` sight left a level through its rock. #2047 stopped a line between two levels at a floor tile; where the level had no
// tile in a column (the rock beside a cellar's rooms) nothing stopped it, so a hero in a cellar was sent the rooms of the levels under it. Now the height of a level at or below the ground is solid wherever the level has no tile,
// unless the map says the column is open there (open to the sky, a stair, a way an object makes), and a wall stops a line under its foot. Design: docs/specs/maps-and-objects.md, "Build notes: sight
// through rock (#2056)". The hole, the rim, the loft and the roof of #2047 are pinned in sight-floors.test.js and stay as they were.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { canSee, inView, inViewOf } from "../src/sight.js";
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

// ---------- above the ground a level stands in the air (review of #2056) ----------
// A hall on the ground (five hexes round 0,0), a gallery 10 feet up round it (the two outer rings), and a third floor 20 feet up over all of it.
const HALL = cells(at(0, 0), 5);
const hall = () => newMap({ id: "hall", name: "Hall", starts: [{ q: 0, r: 0 }], levels: [level("ground", 0, tiles(HALL)), level("gallery", 10, tiles(HALL.filter((h) => H.dist(h, at(0, 0)) >= 4))), level("third", 20, tiles(HALL))] });

test("a gallery looks down into its hall under a roof, and the hall up at the gallery's edge: a level above the ground has air where it has no tile", () => {
  const map = hall();
  const edge4 = HALL.filter((h) => H.dist(h, at(0, 0)) === 4), floor = HALL.filter((h) => H.dist(h, at(0, 0)) <= 3);
  let seen = 0;
  for (const g of edge4) for (const f of floor) if (inView(map, { ...g, z: 10 }, f)) seen++;
  // Every hex of the gallery's inner edge sees the hall's floor from the hex under its rim outwards (what #2047 left it: a floor is looked over from its edge).
  assert.ok(seen > edge4.length * floor.length / 2, `gallery to floor pairs in view: ${seen} of ${edge4.length * floor.length}`);
  assert.equal(inView(map, at(4, 0, 10), at(0, 0)), true, "the middle of the hall from the gallery");
  assert.equal(inView(map, at(0, 0), at(4, 0, 10)), true, "and the gallery's edge from the middle of the hall");
  assert.equal(inViewOf(map, { pos: at(4, 0, 10), size: "medium" }, { pos: at(-2, 0), size: "medium" }), true, "a creature in the hall, from the gallery");
});

test("a wall of a level above the ground has air under it: from a wall walk, a creature in the yard is seen past an upper room that stands on posts", () => {
  // A yard, a wall walk 10 feet up at its west side, and beside the walk an upper room 20 feet up on posts (one hex round 3,0) with walls all round it and nothing under it but the yard. The line from
  // the walk to the far yard runs under the room's floor and crosses its walls in plan between 10 and 20 feet up: under their foot, in the air.
  const room = cells(at(3, 0), 1);
  const map = newMap({ id: "o", name: "Overhang", levels: [level("ground", 0, tiles(cells(at(0, 0), 12))), level("walk", 10, tiles([at(0, 0), at(1, 0), at(0, 1), at(1, -1)])), level("upper", 20, tiles(room))] });
  map.walls = room.flatMap((h) => H.neighbors(h).filter((n) => H.dist(n, at(3, 0)) > 1).map((n, i) => edge(map, `u${h.q},${h.r},${i}`, "upper", h, n)));
  const walker = { pos: at(1, 0, 10), size: "medium" };
  for (const q of [8, 9, 10, 11]) assert.equal(inViewOf(map, walker, { pos: at(q, 0), size: "medium" }), true, `a creature in the yard at ${q},0, beyond the room on posts`);
  assert.equal(inView(map, at(1, 0, 10), at(9, 0)), true, "and the yard itself beyond it");
  // The room's walls still stop a line at their own height.
  assert.equal(inView(map, at(1, 0, 10), at(3, 0, 20)), false, "the room's floor behind its wall, from below");
});

test("on a Rooms table a creature on a balcony still sees, and attacks, one in the hall below: `canSee` reads these lines under every sight rule", () => {
  const DM = { role: "dm", userId: "dm" };
  const ok = (r) => { assert.ok(r.ok, r.error); return r; };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: hall() }, DM));
  assert.equal(s.settings?.sight ?? "rooms", "rooms", "the default rule");
  s.settings.autoEngage = false;
  s.entities.wizard.pos = at(4, 0, 10);
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: at(-1, 0, 0), hp: 500, maxHp: 500 });
  assert.notEqual(canSee(s, s.entities.wizard, s.entities[id]), "no", "from the balcony down into the hall");
  assert.notEqual(canSee(s, s.entities[id], s.entities.wizard), "no", "and up from the hall");
  const r = apply(s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: id }, DM);
  assert.ok(r.ok, `the cast is not refused: ${r.error}`);
});
