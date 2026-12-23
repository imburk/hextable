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
import { HEX } from "../../rules/src/grid.js";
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

// #2072 (DEBT T419 a): the front wall of a row of cells, straightened, seen from the corridor in front of them. The wall runs half way between the cells' row and the corridor's,
// 2.17 ft from the corridor's centres, where a corner's reach (walls.js `clipWall`) covers only 1.94 ft each way of a centre's foot: the wall came as a row of pieces with gaps
// at the corners. Now each corridor cell is sent the stretch its own two sides cover, 2.5 ft each way, so the wall along the corridor is one piece; and none of it past the
// corridor's ends, where neither side is sent. The two worlds differ in what lies past the ends: the wall runs on there (as a wall, as a window, with a secret door in it), or
// stops at the corridor's end. Tried without its guard (the reach alone): the worlds differ (the wall that stops at the corridor's end comes whole, the one that runs on is cut
// at the reach, short of it) and the wall comes in pieces; with the stretch twice as wide, given to a centre at any distance from the line, or a wall that only meets a
// stretch's end sent as a piece of no length, the worlds differ.
const ROW = -2, C0 = -2, C1 = 3, CORRIDOR = Array.from({ length: C1 - C0 + 1 }, (_, i) => H.col({ q: C0 + i, r: ROW + 1 }));
// Cells, directions and sides turned `turn` times by 60 degrees.
const spin = ({ q, r }, turn) => (turn ? spin({ q: -r, r: q + r }, turn - 1) : { q, r });
const spinSide = (s, turn) => {
  const d = spin({ q: H.DIRS[s.edge][0], r: H.DIRS[s.edge][1] }, turn);
  return { at: spin(s.at, turn), edge: H.DIRS.findIndex(([q, r]) => q === d.q + 0 && r === d.r + 0) };
};
const spinKey = (k, turn) => H.col(spin(H.parse(k), turn));
function gaolMap(beyond, turn = 0) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 9).map((h) => [H.col(h), { t: "stone" }]));
  const walls = [], objects = [];
  // The corridor's own sides: 2 to a cell. Past its ends, 3 cells' more each way (`beyond`: "wall", "window", "door"; or null, the wall stops at the corridor's ends).
  const sides = beyond ? zigzag(ROW, C0 - 3, 2 * (C1 - C0 + 1) + 12) : zigzag(ROW, C0, 2 * (C1 - C0 + 1));
  sides.map((s) => spinSide(s, turn)).forEach((s, i) => {
    const past = beyond && (i < 6 || i >= sides.length - 6), [a, b] = edgeSegment(s.at, s.edge);
    if (past && beyond === "door" && i === sides.length - 3) objects.push({ id: "sd", def: "secret-door", level: "ground", at: s.at, edge: s.edge, state: "secret" });
    else walls.push({ id: `w${i}`, level: "ground", a, b, kind: past && beyond === "window" ? "window" : "wall" });
  });
  // The hall south of the corridor is seen from it (and revealed); the cells north of the wall and the corridor's row past its ends are not.
  const hall = Object.keys(tiles).filter((k) => H.parse(k).r > ROW + 1), cells = Object.keys(tiles).filter((k) => H.parse(k).r <= ROW + 1 && !CORRIDOR.includes(k));
  const turned = (ks) => ks.map((k) => spinKey(k, turn));
  const doc = newMap({ id: "gaol", name: "Gaol", starts: [spin({ q: 0, r: ROW + 1 }, turn)], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls, objects,
    regions: [{ id: "corridor", name: "Corridor", level: "ground", hexes: turned(CORRIDOR), revealed: true }, { id: "hall", name: "Hall", level: "ground", hexes: turned(hall), revealed: false },
      { id: "cells", name: "Cells", level: "ground", hexes: turned(cells), revealed: false }] });
  const r = straightenMap(doc);
  assert.ok(r.same && r.merged.length, "the front wall is straightened");
  return r.map;
}
function gaolTwin(beyond, turn = 0) {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const id of Object.keys(w.state.entities)) if (id !== "fighter") delete w.state.entities[id];
      w.state.entities.fighter.pos = { ...spin({ q: 0, r: ROW + 1 }, turn), z: 0 };            // in the corridor when the map is loaded, so only the corridor is revealed
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: spin({ q: 1, r: ROW + 1 }, turn) } },
      { by: "Pat", send: { t: "sync" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: (w) => w.must({ type: "loadMap", map: gaolMap(beyond, turn) }), plain: (w) => w.must({ type: "loadMap", map: gaolMap(null, turn) }), at: 0 });
  const views = r.hidden.raw.Pat.filter((m) => m.state?.map?.walls);
  assert.ok(views.length, "Pat was sent the map");
  return { r, map: views.at(-1).state.map };
}
// The stretch of the corridor's cells along the wall: from 2.5 ft west of the first's centre to 2.5 ft east of the last's.
const along = () => { const c0 = HEX.center({ q: C0, r: ROW + 1 }), c1 = HEX.center({ q: C1, r: ROW + 1 }); return [c0[0] - 2.5, c1[0] + 2.5]; };

test("a straightened front wall (twin): sent whole along the corridor, and nothing of it past the corridor's ends, whatever runs on there", () => {
  for (const beyond of ["wall", "window", "door"]) {
    const { r, map } = gaolTwin(beyond);
    const [x0, x1] = along(), past = (m) => [...m.walls.map((w) => [w.a, w.b]), ...m.objects.filter((o) => o.seg).map((o) => [o.seg.a, o.seg.b])].some((ps) => ps.some((p) => p[0] < x0 - 1 || p[0] > x1 + 1));
    assert.ok(past(r.hidden.w.state.map) && !past(r.plain.w.state.map), `the hidden case happened (${beyond}): the wall runs on past the corridor in one world only`);
    if (beyond === "door") assert.ok(r.hidden.w.state.map.objects.some((o) => o.id === "sd" && o.seg), "the secret door lies along the straight wall past the corridor's end");
    const front = map.walls.filter((w) => Math.abs(w.a[1] - w.b[1]) < 1e-6);
    assert.equal(front.length, 1, `the front wall is sent as one piece, not ${front.length}`);
    assert.ok(Math.abs(front[0].a[0] - x0) < 1e-6 && Math.abs(front[0].b[0] - x1) < 1e-6, `from ${x0} to ${x1}: sent ${front[0].a[0]} to ${front[0].b[0]}`);
    assert.ok(!map.objects.some((o) => o.id === "sd") && !JSON.stringify(r.hidden.raw.Pat).includes("window"), "nothing past the corridor is sent");
  }
});

// The same with the gaol turned 60 and 120 degrees, where a straightened wall's ends are not round numbers: the ends of the piece cut from the wall that runs on differ
// from those of the wall that stops at the corridor's end in their 4th decimal and beyond. Tried without the snap (walls.js `clipWall`): the worlds differ.
test("a straightened front wall turned 60 and 120 degrees (twin): the same bytes whatever runs on past the corridor's ends", () => {
  for (const turn of [1, 2]) for (const beyond of ["wall", "window", "door"]) {
    const { r, map } = gaolTwin(beyond, turn);
    assert.ok(r.hidden.w.state.map.walls.length > 0 && JSON.stringify(r.hidden.w.state.map.walls) !== JSON.stringify(r.plain.w.state.map.walls), `the hidden case happened (${beyond}, ${turn * 60})`);
    const long = map.walls.filter((w) => len(w) > 29);
    assert.equal(long.length, 1, `the front wall is sent as one piece of 30 ft (${beyond}, ${turn * 60})`);
  }
});

// #2072 (review): one revealed cell and a wall of 10 sides that starts just past it, turned 60 degrees. The wall's rounded end can lie a hair inside the cell's
// stretch; sent, that speck would tell where the wall starts and which way it runs. The hidden world has the wall, the plain one none. Tried without its guard
// (walls.js `clipWall`, a stretch of any length over 1e-9 of the wall): the worlds differ.
function speckMap(cell, walled) {
  const at = spin(cell, 1);                                                 // the one cell of the map: nothing but it is sent
  const walls = walled ? zigzag(cell.r - 1, cell.q + 1, 10).map((s, i) => { const t = spinSide(s, 1), [a, b] = edgeSegment(t.at, t.edge); return { id: `w${i}`, level: "ground", a, b, kind: "wall" }; }) : [];
  const doc = newMap({ id: "speck", name: "Speck", starts: [at], levels: [{ id: "ground", name: "Ground", z: 0, tiles: { [H.col(at)]: { t: "stone" } } }], walls,
    regions: [{ id: "cell", name: "Cell", level: "ground", hexes: [H.col(at)], revealed: true }] });
  if (!walled) return doc;
  const r = straightenMap(doc);
  assert.ok(r.same && r.map.walls.length === 1, "the wall is straightened into one piece");
  return r.map;
}
test("a straightened wall turned 60 degrees that starts just past the one revealed cell (twin): not a speck of it is sent", () => {
  const cells = [[-5, -1], [-4, -1], [-3, -1], [-2, -1], [-1, -1], [0, -1], [-4, 1], [-2, 2], [-3, 0], [-6, 3]].map(([q, r]) => ({ q, r }));
  for (const cell of cells) {
    const r = twin({
      players: ["Pat"],
      setup(w) {
        w.state.entities.fighter.owner = w.ids.Pat;
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const id of Object.keys(w.state.entities)) if (id !== "fighter") delete w.state.entities[id];
        w.state.entities.fighter.pos = { ...spin(cell, 1), z: 0 };
      },
      steps: [{ by: "Pat", send: { t: "sync" } }, { by: "Pat", send: { t: "history", limit: 200 } }],
    }, { hide: (w) => w.must({ type: "loadMap", map: speckMap(cell, true) }), plain: (w) => w.must({ type: "loadMap", map: speckMap(cell, false) }), at: 0 });
    assert.ok(r.hidden.w.state.map.walls.length === 1 && !r.plain.w.state.map.walls.length, "the hidden case happened: the wall is in one world only");
    const views = r.hidden.raw.Pat.filter((m) => m.state?.map?.walls);
    assert.ok(views.length, "Pat was sent the map");
    assert.deepEqual(views.at(-1).state.map.walls, [], `nothing of the wall past ${H.col(cell)}`);
  }
});
