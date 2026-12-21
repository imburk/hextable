// #2034: a player is sent the outside of a building they can be outside of (`map.shell`: its roof and outer walls), and nothing of what is in it. A keep of three levels (a ground floor of rooms
// nobody has been shown, an upper storey and a roof) stands on a lawn the party is on. The pure parts are read here; the same is played through the table server in
// packages/server/test/twin-building-shell.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { CONTENT, MONSTERS } from "../src/content/index.js";
import { HEX } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { SHELL_FIELDS } from "../src/view-fields.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const block = (q0, q1, r0, r1) => { const o = []; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o.push({ q, r }); return o; };
const KEEP = block(0, 5, 0, 3), keepKeys = new Set(KEEP.map(H.col)), LAWN = block(-5, -1, 0, 3);
const tilesOf = (hs, t = "stone") => Object.fromEntries(hs.map((h) => [H.col(h), { t }]));
// The wall on every side of the footprint that has no keep beside it, on the ground floor and the upper storey; one wall across the middle of the ground floor, and a door in the west wall.
const outline = (level) => KEEP.flatMap((h) => HEX.DIRS.map((_, i) => [h, i]).filter(([, i]) => { const n = { q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }; return !keepKeys.has(H.col(n)); })
  .map(([h2, i]) => ({ id: `${level}-${H.col(h2)}-${i}`, level, kind: "wall", a: HEX.edgeSegment(h2, i)[0], b: HEX.edgeSegment(h2, i)[1] })));
function keepMap({ rooms = ["Great hall", "Armoury"], door = true, objectAt = null, hexesRevealed = false } = {}) {
  const east = KEEP.filter((h) => h.q >= 3).map(H.col), west = KEEP.filter((h) => h.q < 3).map(H.col);
  const walls = [...outline("ground"), ...outline("upper")];
  const crossing = HEX.edgeSegment({ q: 2, r: 1 }, 0);
  walls.push({ id: "inner", level: "ground", kind: "wall", a: crossing[0], b: crossing[1] });
  const objects = [];
  if (door) {
    const i = HEX.DIRS.findIndex(([dq, dr]) => dq === -1 && dr === 0);
    const k = walls.findIndex((w) => w.id === `ground-${H.col({ q: 0, r: 1 })}-${i}`);
    walls.splice(k, 1);
    objects.push({ id: "gate", def: "door-wooden", level: "ground", at: { q: 0, r: 1 }, edge: i, state: "closed" });
  }
  if (objectAt) objects.push({ id: "chest1", def: "chest", level: "ground", at: objectAt, state: "closed" });
  return newMap({ id: "keep", name: "Keep", starts: [{ q: -3, r: 1 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: { ...tilesOf(LAWN, "grass"), ...tilesOf(KEEP) } }, { id: "upper", name: "Upper", z: 10, tiles: tilesOf(KEEP) }, { id: "roof", name: "Roof", z: 20, tiles: tilesOf(KEEP, "stone") }],
    walls, objects,
    regions: [{ id: "lawn", name: "The lawn", level: "ground", hexes: LAWN.map(H.col), revealed: true },
      { id: "west", name: rooms[0], level: "ground", hexes: west, revealed: hexesRevealed }, { id: "east", name: rooms[1], level: "ground", hexes: east, revealed: hexesRevealed },
      { id: "up", name: "Upstairs", level: "upper", hexes: KEEP.map(H.col), revealed: false }, { id: "top", name: "Roof", level: "roof", hexes: KEEP.map(H.col), revealed: false }] });
}
function table(opts = {}, then = () => {}) {
  const s = newGame(7);
  ok(apply(s, { type: "loadMap", map: keepMap(opts) }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 1], ["wizard", -4, 2]]) s.entities[id].pos = { q, r, z: 0 };
  then(s);
  return s;
}
const shellOf = (s) => view(s, PAT).map.shell;

test("the keep is sent as its shell: every column of the footprint at the height of its roof, the outer walls to the roof, and no more", () => {
  const sh = shellOf(table());
  assert.ok(sh, "a shell is sent");
  assert.deepEqual(sh.tiles.map((t) => t.k).sort(), [...keepKeys].sort(), "the footprint is the keep's columns, the lawn is not in it");
  assert.ok(sh.tiles.every((t) => t.base === 0 && t.top === 20 && t.b === 0));
  assert.deepEqual([...new Set(sh.tiles.flatMap((t) => Object.keys(t)))].sort(), ["b", "base", "k", "top"]);
  assert.deepEqual([...new Set(sh.walls.flatMap((w) => Object.keys(w)))].sort(), ["a", "b", "bld", "kind", "z0", "z1"]);
  for (const f of ["tiles", "walls"]) assert.equal(SHELL_FIELDS[f], "sent");
  const low = sh.walls.filter((w) => w.z0 === 0), up = sh.walls.filter((w) => w.z0 === 10);
  assert.ok(low.length && up.length, "walls stand from the ground floor, and from the upper one where the ground floor has none (over the gate)");
  assert.ok(sh.walls.every((w) => w.z1 === 20), "each to the roof: how many floors it has is not told");
  const perimeter = (ws) => ws.reduce((n, w) => n + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), 0), edge = 5 / Math.sqrt(3);
  assert.ok(Math.abs(perimeter(up) - edge) < 0.1, "the upper floor's wall is told only where the ground floor's is not: over the gate, which is sent as a door; the inner wall is not among them");
  const raw = JSON.stringify(sh);
  for (const bad of ["Great hall", "Armoury", "Upstairs", "grass", "stone", "chest", "inner", "gate", "door", "region", "ground", "upper"]) assert.ok(!raw.includes(bad), `the shell says "${bad}"`);
});

test("the door in the outer wall is a wall in the shell until it is sent as a door", () => {
  const edge = HEX.edgeSegment({ q: 0, r: 1 }, HEX.DIRS.findIndex(([dq, dr]) => dq === -1 && dr === 0)), centre = [(edge[0][0] + edge[1][0]) / 2, (edge[0][1] + edge[1][1]) / 2];
  const covers = (ws) => ws.some((w) => w.z0 === 0 && Math.abs(w.a[0] - centre[0]) < 0.2 && Math.abs(w.b[0] - centre[0]) < 0.2 && Math.min(w.a[1], w.b[1]) <= centre[1] + 0.01 && Math.max(w.a[1], w.b[1]) >= centre[1] - 0.01);
  const beside = table({ door: true });
  assert.ok(view(beside, PAT).map.objects.some((o) => o.id === "gate"), "the lawn beside the gate is sent, so the gate is sent as a door");
  assert.ok(!covers(shellOf(beside).walls), "and the shell leaves its doorway");
  // The lawn is not shown but for one hex at the south west corner of the keep: the gate is sent no door, and is a wall in the shell.
  const away = table({ door: true }, (s) => { s.map.regions.find((r) => r.id === "lawn").hexes = [H.col({ q: -1, r: 3 })]; s.map.levels[0].tiles = Object.fromEntries(Object.entries(s.map.levels[0].tiles).filter(([k]) => keepKeys.has(k) || k === "-1,3")); });
  assert.ok(!view(away, PAT).map.objects.some((o) => o.id === "gate"), "a lawn far from it: no door is sent");
  assert.ok(covers(shellOf(away).walls), "it is a piece of wall in the shell");
});

test("what is inside does not change a byte of the map the player is sent: a creature, an object, a room's name", () => {
  const plain = table(), json = (s) => JSON.stringify(view(s, PAT).map);
  const rooms = table({ rooms: ["The Warden's vault", "Dungeon of Doom"] });
  assert.equal(json(rooms), json(plain), "room names");
  const chest = table({ objectAt: { q: 4, r: 2 } });
  assert.equal(JSON.stringify(shellOf(chest)), JSON.stringify(shellOf(plain)), "an object in the keep: the shell");
  assert.equal(json(chest), json(plain), "an object in the keep: the whole map");
  const ogre = table({}, (s) => { s.entities.ogre = makeEntity(MONSTERS.ogre, { id: "ogre", tpl: "ogre", side: "foe", pos: { q: 4, r: 1, z: 0 } }); s.entities.ogre.hidden = true; s.entities.up = makeEntity(MONSTERS["goblin-warrior"], { id: "up", tpl: "goblin-warrior", side: "foe", pos: { q: 1, r: 1, z: 10 } }); });
  assert.equal(json(ogre), json(plain), "a creature in the keep");
  const moved = table({}, (s) => { const o = s.map.regions.find((r) => r.id === "west"); o.name = "x"; s.map.levels[1].name = "Chapel"; s.map.levels[0].tiles["4,2"] = { t: "lava" }; });
  assert.equal(JSON.stringify(shellOf(moved)), JSON.stringify(shellOf(plain)), "a level's name and the floor of a room");
  assert.ok(CONTENT.objects.chest, "the chest is an object of the content");
});

test("the shell is not sent to the DM's own map, a valley has none, and a building shows once the party is by it", () => {
  const s = table();
  assert.equal(view(s, DM).map.shell, undefined, "the DM is sent the map itself");
  const valley = newGame(7);
  assert.equal(view(valley, PAT).map.shell, undefined, "a map with no building has no shell");
  const far = table({}, (st) => { for (const k of Object.keys(st.map.levels[0].tiles)) if (!keepKeys.has(k)) delete st.map.levels[0].tiles[k]; st.map.regions = st.map.regions.filter((r) => r.id !== "lawn"); });
  assert.equal(view(far, PAT).map.shell, undefined, "nothing outside the keep is sent: it is not told of");
});

// #2034 review: a level the party has no tile of must not move a byte of the shell, however it lies.
const cellar = (hs, { z = -20, name = "Cellar", walls = false } = {}) => (s) => {
  s.map.levels.push({ id: "cellar", name, z, tiles: tilesOf(hs, "stone") });
  s.map.regions.push({ id: "cellar", name, level: "cellar", hexes: hs.map(H.col), revealed: false });      // a tile of no region is sent: this one is in a room nobody has been shown
  if (walls) for (const h of hs) for (let i = 0; i < 6; i++) { const n = { q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }; if (!hs.some((x) => H.col(x) === H.col(n))) { const e = HEX.edgeSegment(h, i); s.map.walls.push({ id: `c-${H.col(h)}-${i}`, level: "cellar", kind: "wall", a: e[0], b: e[1] }); } }
};
test("a hidden level below the ground is no part of the shell, and a cellar under open ground makes no building (the probe of the review)", () => {
  const under = [{ q: -4, r: 1 }, { q: -3, r: 1 }, { q: -2, r: 1 }, { q: -4, r: 2 }, { q: -3, r: 2 }, { q: -2, r: 2 }];
  const lawn = table(), withCellar = table({}, cellar(under));
  assert.ok(withCellar.map.levels.some((l) => l.id === "cellar"), "the hidden case happened: the cellar is in the map");
  assert.equal(JSON.stringify(view(withCellar, PAT).map), JSON.stringify(view(lawn, PAT).map), "a cellar under the lawn: nothing is different");
  // Alone: a lawn and a hidden level 20 ft under it, six columns: no building, no shell.
  const flat = newGame(7);
  ok(apply(flat, { type: "loadMap", map: newMap({ id: "flat", name: "Flat", starts: [{ q: -3, r: 1 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf(LAWN, "grass") }], walls: [], objects: [], regions: [{ id: "lawn", name: "The lawn", level: "ground", hexes: LAWN.map(H.col), revealed: true }] }) }, DM));
  for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 1], ["wizard", -4, 2]]) flat.entities[id].pos = { q, r, z: 0 };
  assert.equal(view(flat, PAT).map.shell, undefined);
  cellar(under)(flat);
  assert.equal(view(flat, PAT).map.shell, undefined, "a cellar alone makes no shell");
  // Under the keep: whatever its depth, walls or not, the shell is the same bytes.
  const plain = JSON.stringify(view(table(), PAT).map);
  for (const [z, walls] of [[-20, false], [-20, true], [-6, true], [-2.5, true]]) assert.equal(JSON.stringify(view(table({}, cellar(KEEP, { z, walls })), PAT).map), plain, `a cellar of the keep at ${z}${walls ? " with walls" : ""}`);
  assert.equal(JSON.stringify(view(table({}, cellar([...KEEP, ...under], { z: -20, walls: true })), PAT).map), plain, "a cellar wider than the keep");
});
test("an attic between the floors and a tower over a part of the keep: the attic changes nothing, the tower is the outside of the building", () => {
  const plain = JSON.stringify(shellOf(table()));
  const attic = (z) => (s) => { for (const h of KEEP.filter((h) => h.q < 3)) for (let i = 0; i < 6; i++) { const n = { q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }; if (!keepKeys.has(H.col(n))) { const e = HEX.edgeSegment(h, i); s.map.walls.push({ id: `a-${H.col(h)}-${i}`, level: "attic", kind: "wall", a: e[0], b: e[1] }); } } s.map.levels.push({ id: "attic", name: "Attic", z, tiles: tilesOf(KEEP.filter((h) => h.q < 3), "stone") }); s.map.regions.push({ id: "attic", name: "Attic", level: "attic", hexes: KEEP.filter((h) => h.q < 3).map(H.col), revealed: false }); };
  for (const z of [10, 13, 16, 19]) assert.equal(JSON.stringify(shellOf(table({}, attic(z)))), plain, `a hidden level of half the keep at ${z}`);
  assert.equal(shellOf(table({}, (s) => { s.map.levels.push({ id: "tower", name: "Tower", z: 30, tiles: tilesOf([{ q: 5, r: 3 }], "stone") }); s.map.regions.push({ id: "tower", name: "Tower", level: "tower", hexes: ["5,3"], revealed: false }); })).tiles.find((t) => t.k === "5,3").top, 30, "the tower's roof is the roof of its column");
});
test("only a door is a piece of the shell when it is not sent: a chest or lever on the edge, a wall inside, are not", () => {
  const edge = (def, extra = {}) => (s) => { s.map.objects.push({ id: "x1", def, level: "ground", at: { q: 5, r: 2 }, edge: 0, state: def === "chest" ? "closed" : "off", ...extra }); };
  const plain = JSON.stringify(shellOf(table()));
  assert.equal(JSON.stringify(shellOf(table({}, edge("chest")))), plain, "a chest on an outer edge");
  assert.equal(JSON.stringify(shellOf(table({}, edge("lever")))), plain, "a lever on an outer edge");
  // A door on an edge of the footprint that has a wall: the same bytes as the wall alone.
  assert.equal(JSON.stringify(shellOf(table({}, edge("door-wooden", { state: "closed" })))), plain, "a door over a wall");
  // A secret door on an outer edge with no wall: it passes for a wall, as the map's own walls tell of it, so it is one in the shell.
  const gap = (s) => { s.map.walls = s.map.walls.filter((w) => w.id !== `ground-${H.col({ q: 5, r: 2 })}-0`); };
  const hole = JSON.stringify(shellOf(table({}, gap)));
  assert.notEqual(hole, plain, "the hidden case happened: the wall is missing");
  assert.equal(JSON.stringify(shellOf(table({}, (s) => { gap(s); edge("secret-door", { state: "secret" })(s); }))), plain, "a secret door where the wall is missing is a wall");
  assert.equal(JSON.stringify(shellOf(table({}, (s) => { gap(s); edge("chest")(s); }))), hole, "a chest where the wall is missing is not");
});
test("a floor the party has not been sent over ground that is all sent is no building (a balcony), and a pit under a sent floor changes nothing", () => {
  const over = table({}, (s) => { for (const k of Object.keys(s.map.levels[0].tiles)) if (keepKeys.has(k)) delete s.map.levels[0].tiles[k]; s.map.levels[0].tiles = { ...s.map.levels[0].tiles, ...tilesOf(KEEP, "grass") }; s.map.regions = s.map.regions.filter((r) => r.id === "lawn").map((r) => ({ ...r, hexes: [...r.hexes, ...KEEP.map(H.col)] })); });
  assert.equal(view(over, PAT).map.shell, undefined, "the keep's ground is all sent: its upper floors, unsent, make no shell");
  const a = table(), b = table({}, (s) => { s.map.levels[0].tiles["2,1"] = { t: "stone", h: -10 }; });
  assert.equal(JSON.stringify(shellOf(b)), JSON.stringify(shellOf(a)), "a pit in the keep's hidden ground");
});
