// Review of #2067 (docs/specs/buildings-look.md, Decision 1): a straightened wall with an undiscovered secret door in it. Straightening keeps the door on its hex edge and
// gives it a straight `seg` along the wall, so the wall is three records: wall, door, wall. Players are sent an undiscovered door as the wall it passes for; sent piece by
// piece, the wall would come in three pieces that end at the door's edges, where the same wall without the door comes as one. The two worlds differ only in that side of
// the wall: a secret door in one, a wall in the other, both straightened. Every player must be sent the same bytes in both.
// Tried without its guard (view-map.js `joinLines`): the first view differs (16.9, 2.5 and 20 ft pieces against one of 39.4 ft).
// The roofed case makes the two rows north of the wall a building nobody has been shown, so the same wall is also sent as its shell's (`map.shell.walls`, #2034), which
// `shellOf` joins with its own call: without that one call the shell's wall comes in pieces in the world with the door.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap, straightenMap } from "../../rules/src/map.js";
import { edgeSegment } from "../../rules/src/walls.js";
import { twin } from "./twin.js";

// The sides between row `row` and row `row + 1`, west to east from the cell `q0`: `count` of them, two to a cell. Each is { at, edge }.
const zigzag = (row, q0, count) => Array.from({ length: count }, (_, i) => {
  const at = { q: q0 + Math.ceil(i / 2), r: row }, to = { q: at.q + (i % 2 ? -1 : 0), r: row + 1 };
  return { at, edge: H.DIRS.findIndex(([dq, dr]) => at.q + dq === to.q && at.r + dr === to.r) };
});
const DOOR = 6;
// The building of the roofed case: the hexes of the two rows north of the zigzag.
const HALL = [...Array.from({ length: 9 }, (_, i) => ({ q: i - 7, r: 2 })), ...Array.from({ length: 8 }, (_, i) => ({ q: i - 6, r: 1 }))].map(H.col);

function wallMap(secret, roofed = false) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 9).map((h) => [H.col(h), { t: "stone" }]));
  const walls = [], objects = [];
  zigzag(2, -7, 17).forEach((s, i) => {
    if (secret && i === DOOR) objects.push({ id: "sd", def: "secret-door", level: "ground", at: s.at, edge: s.edge, state: "secret" });
    else { const [a, b] = edgeSegment(s.at, s.edge); walls.push({ id: `w${i}`, level: "ground", a, b, kind: "wall" }); }
  });
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles }], regions = [];
  if (roofed) {
    levels.push({ id: "roof", name: "Roof", z: 10, tiles: Object.fromEntries(HALL.map((k) => [k, { t: "stone" }])) });
    for (const level of ["ground", "roof"]) regions.push({ id: `${level}-hall`, name: "Hall", level, hexes: HALL, revealed: false });
  }
  const doc = newMap({ id: "hall", name: "Hall", starts: [{ q: 0, r: -3 }], levels, walls, objects, regions });
  const r = straightenMap(doc);
  assert.ok(r.same && r.merged.length === 17 - (secret ? 1 : 0), "the zigzag is straightened");
  return r.map;
}

// Runs the two worlds, checks that the secret door is in one only, and gives the map Pat was last sent in the world with it.
function sentToPat(roofed) {
  const withDoor = wallMap(true, roofed), without = wallMap(false, roofed);
  assert.equal(withDoor.walls.length, 2, "straightened, the wall is two pieces either side of the door");
  assert.ok(withDoor.objects[0].seg, "and the door lies along it");
  assert.equal(without.walls.length, 1);
  const r = twin({
    players: ["Pat"],
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: -2 } } },
      { by: "Pat", send: { t: "sync" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: (w) => w.must({ type: "loadMap", map: withDoor }), plain: (w) => w.must({ type: "loadMap", map: without }), at: 0 });
  const door = r.hidden.w.state.map.objects.find((o) => o.id === "sd");
  assert.ok(door?.state === "secret" && !r.plain.w.state.map.objects.some((o) => o.id === "sd"), "the hidden case happened: the secret door is in one world only, undiscovered");
  const views = r.hidden.raw.Pat.filter((m) => m.state?.map?.walls);
  assert.ok(views.length, "Pat was sent the map");
  return views.at(-1).state.map;
}
const len = (w) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

test("a straightened wall (twin): an undiscovered secret door in it is sent as the wall it passes for, in one piece", () => {
  const { walls } = sentToPat(false);
  assert.equal(walls.length, 1, "the wall is sent whole");
  assert.ok(len(walls[0]) > 35, `the wall is sent ${len(walls[0]).toFixed(1)} ft long`);
});

test("a straightened wall of a building seen from outside (twin): an undiscovered secret door in it is not told by the shell's walls", () => {
  const { shell } = sentToPat(true);
  assert.equal(shell?.tiles.length, HALL.length, "the building's shell was sent");
  const longest = Math.max(...shell.walls.map(len));
  assert.ok(longest > 35, `the shell's longest wall is ${longest.toFixed(1)} ft`);
});
