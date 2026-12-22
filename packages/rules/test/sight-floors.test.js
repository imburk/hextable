// #2047 (KT50 dress rehearsal, finding 1): sight passes through floors. Under the sight rules `los` and `light` a line of sight between two heights was stopped only by a floor in the column of the lower
// end (space.js `floorBetween`), so a floor on the way, in any other column, let the party see (and be sent, and be toasted of) the rooms of other levels: a cellar or a crypt under the yard, seen across
// the ground floor. Now a line between two levels (sight.js `sightline`, what `inView` asks) is stopped by a floor it passes through in any column along it: a level's tile, its height `level.z + tile.h`
// (a water tile's bed). What lets it through is what the map says: a hole (no tile in a column), a pit, a stair, the edge of a level. The floor an end of the line stands on, or is over, is not between: a
// creature at the rim of a hole sees down it. One level's sight is not touched. Design: docs/specs/maps-and-objects.md, "Build notes: sight through floors (#2047)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { inView, inViewOf, sightline } from "../src/sight.js";
import { partyView, regionsInSight, tilesInSight } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const at = (q, r, z = 0) => ({ q, r, z });
const cells = (c, n) => H.range(c, n);
const tiles = (hs, t = "stone", h) => Object.fromEntries(hs.map((x) => [H.col(x), h === undefined ? { t } : { t, h }]));

// A yard of stone (radius 9) with a hole in it, three hexes round 6,0, and a cellar 30 feet down under the hole and only under it.
function yard({ rule = "los", cellar = true, extra = [] } = {}) {
  const hole = new Set(cells(at(6, 0), 1).map(H.col));
  const ground = tiles(cells(at(0, 0), 9).filter((h) => !hole.has(H.col(h))));
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: ground }, ...(cellar ? [{ id: "cellar", name: "Cellar", z: -30, tiles: tiles(cells(at(6, 0), 1)) }] : []), ...extra];
  const regions = cellar ? [{ id: "cellarroom", name: "The cellar", level: "cellar", hexes: [...hole], revealed: false }] : [];
  const s = newGame(31);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "yard", name: "Yard", starts: [{ q: 0, r: 0 }], levels, regions }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -1, 1], ["cleric", -2, 2], ["wizard", -3, 3]]) s.entities[id].pos = at(q, r);
  if (rule !== "rooms") ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
  return s;
}
const cellarTiles = (map, eye) => [...tilesInSight(map, eye).values()].filter((t) => t.level === "cellar");

test("a floor in the way stops a line down to the cellar: from across the yard nothing of it is in view", () => {
  const { map } = yard();
  const eye = at(0, 0), floor = at(6, 0, -30);
  assert.equal(inView(map, eye, floor), false, "the ground between the eye and the hole is a floor the line passes through");
  assert.equal(inView(map, floor, eye), false, "either way round");
  assert.deepEqual(cellarTiles(map, eye), [], "no tile of the cellar is in sight of it");
  assert.equal(regionsInSight({ map, entities: { f: { id: "f", side: "party", pos: eye } } }, [{ id: "f", side: "party", pos: eye }]).size, 0, "and the room is not one the party looks into");
});

test("at the rim of the hole the eye sees down it, as the map says: a hole lets sight through", () => {
  const { map } = yard();
  const rim = at(4, 0);
  for (const target of [at(5, 0, -30), at(6, 0, -30), at(7, 0, -30)]) assert.equal(inView(map, rim, target), true, `the cellar at ${target.q},${target.r} from the rim`);
  assert.equal(cellarTiles(map, rim).length, 7, "all of the cellar under the hole");
  // One step back from the rim the near edge of the floor of the cellar is out of view, as a person standing back from a pit does not see its foot.
  assert.equal(inView(map, at(3, 0), at(5, 0, -30)), false);
});

test("a floor of a higher height than the eye over the cellar still stops the line (floorBetween read only up to the eye)", () => {
  // The ground over the cellar's own column is 5 feet above where the party stands (the keep is built on a rise): the old test in the column of the lower end counted only floors up to the height of the eye.
  const hs = cells(at(0, 0), 9);
  const ground = tiles(hs.filter((h) => H.dist(h, at(6, 0)) > 1)), rise = tiles(cells(at(6, 0), 1), "stone", 5);
  const { map } = { map: newMap({ id: "r", name: "Rise", levels: [{ id: "ground", name: "Ground", z: 0, tiles: { ...ground, ...rise } }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(cells(at(6, 0), 1)) }] }) };
  assert.equal(inView(map, at(0, 0), at(6, 0, -30)), false);
  assert.equal(inView(map, at(0, 0), at(5, 0, -30)), false);
});

test("a creature on the ground of the cellar is not seen across the yard, and is seen from the rim", () => {
  const s = yard();
  const foe = (q, r, z) => ({ pos: at(q, r, z) });
  assert.equal(inViewOf(s.map, { ...s.entities.fighter }, foe(6, 0, -30)), false);
  assert.equal(inViewOf(s.map, { pos: at(4, 0), size: "medium" }, foe(6, 0, -30)), true);
});

test("a stair lets the line through: the way down is the tiles the map gives it, and what is over it is a floor", () => {
  // A stair of three steps going down from the yard (tiles of the yard's own level at h -5, -10, -15), then a cellar level at -20 that goes on.
  const ground = { ...tiles(cells(at(0, 0), 4)) };
  const stair = { "5,0": { t: "stone", h: -5 }, "6,0": { t: "stone", h: -10 }, "7,0": { t: "stone", h: -15 } };
  const cellar = tiles([at(8, 0), at(9, 0), at(10, 0)]);
  const map = newMap({ id: "st", name: "Stair", levels: [{ id: "ground", name: "Ground", z: 0, tiles: { ...ground, "4,0": { t: "stone" }, ...stair } }, { id: "cellar", name: "Cellar", z: -20, tiles: cellar }] });
  // Standing on the top step of the stair looking down it: the steps are below the line.
  assert.equal(inView(map, at(4, 0), at(9, 0, -20)), true, "down the stair to the cellar");
  // From further back on the flat the head of the stair is a floor the line goes through before it reaches the foot, as a person well back from a stairwell does not see its bottom.
  assert.equal(inView(map, at(2, 0), at(10, 0, -20)), false, "the flat ground in front of the stair is a floor");
  // Under the yard's own floor, in a room that the stair does not reach, nothing is seen from the stair's head.
  const room = tiles([at(1, 0), at(2, 0)]);
  const under = newMap({ id: "u", name: "Under", levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "cellar", name: "Cellar", z: -20, tiles: tiles([at(7, 0), at(8, 0)]) }, { id: "x", name: "x", z: -20, tiles: room }] });
  assert.equal(inView(under, at(0, 0), at(8, 0, -20)), false);
});

test("a floor above the eye stops a line up to a loft; the edge of the loft does not", () => {
  const ground = tiles(cells(at(0, 0), 6));
  const loft = tiles([at(3, 0), at(4, 0), at(5, 0)]);
  const map = newMap({ id: "l", name: "Loft", levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "loft", name: "Loft", z: 10, tiles: loft }] });
  assert.equal(inView(map, at(0, 0), at(5, 0, 10)), false, "from the yard, the middle of the loft's floor is hidden behind its edge");
  assert.equal(inView(map, at(5, 0, 10), at(0, 0)), false, "and the yard from there");
  assert.equal(inView(map, at(2, 0), at(3, 0, 10)), true, "the edge of the loft, as seen from the ground beside it");
  assert.equal(inView(map, at(3, 0, 10), at(0, 0)), true, "the yard past the edge of the loft, seen from the edge");
  assert.equal(inView(map, at(0, 0, 40), at(5, 0, 10)), true, "a flyer far above sees the loft");
});

test("what is not between levels is not touched: one level's sight is as it was", () => {
  // A hill, a dip and flat ground, one level: the line passes over a rise (as it always did: heights are in the walls, not the ground).
  const ts = { ...tiles(cells(at(0, 0), 6)), "2,0": { t: "stone", h: 5 }, "3,0": { t: "stone", h: 10 }, "5,0": { t: "stone", h: -10 } };
  const map = newMap({ id: "h", name: "Hill", levels: [{ id: "ground", name: "Ground", z: 0, tiles: ts }] });
  assert.equal(inView(map, at(0, 0), at(5, 0, -10)), true);
  assert.equal(inView(map, at(0, 0), at(4, 0)), true);
  assert.deepEqual(sightline(map, at(0, 0), at(4, 0), "sight"), { centre: true, corners: 6, low: false });
  assert.equal(tilesInSight(map, at(0, 0)).size, Object.keys(ts).length);
});

test("`shine` (floors false) still reads no floor between, as a spell's light through a level players are not sent", () => {
  const { map } = yard();
  assert.deepEqual(sightline(map, at(0, 0), at(6, 0, -30), "sight", false), { centre: true, corners: 6, low: false });
});

test("under los the party is told of nothing in the cellar from the yard, and of the room it looks down into from the rim", () => {
  const s = yard();
  assert.equal(partyView(s).sight.size > 0, true);
  assert.ok(![...partyView(s).sight.values()].some((t) => t.level === "cellar"), "from the yard");
  s.entities.fighter.pos = at(4, 0);
  for (const id of ["rogue", "cleric", "wizard"]) s.entities[id].pos = at(-3, 3);
  assert.ok([...partyView(s).sight.values()].some((t) => t.level === "cellar"), "from the rim");
});

test("a creature standing on a roof is seen from the ground at the roof's foot, and sees the ground from the roof's edge: the floor it stands on is not between", () => {
  // A roof 30 feet up over three hexes round 5,0 (levitate.test.js's yard): `inViewOf` reads a creature as standing, a tile as a place.
  const map = newMap({ id: "r", name: "Roof", levels: [{ id: "g", name: "G", z: 0, tiles: tiles(cells(at(0, 0), 14)) }, { id: "roof", name: "Roof", z: 30, tiles: tiles(cells(at(5, 0), 1)) }] });
  const on = (q, r, z = 0) => ({ pos: at(q, r, z), size: "medium" });
  for (const q of [-5, -1, 2, 3]) assert.equal(inViewOf(map, on(q, 0), on(5, 0, 30)), true, `from the ground at ${q},0 to a creature on the middle of the roof`);
  assert.equal(inViewOf(map, on(0, 0), on(4, 0, 30)), true, "to one on the roof's near edge");
  assert.equal(inViewOf(map, on(5, 0, 30), on(-1, 0)), true, "and from the roof to the ground");
  assert.equal(inViewOf(map, on(4, 0, 30), on(0, 0)), true, "from the roof's edge");
  // Further under the roof than the hex beside it, the line is under the floor the creature stands on.
  assert.equal(inViewOf(map, on(0, 0), on(6, 0, 30)), false, "a creature on the far edge of the roof, from the ground in front of it");
  // A tile of the roof is a place, not a creature: its floor is between (above).
  assert.equal(inView(map, at(0, 0), at(5, 0, 30)), false);
});
