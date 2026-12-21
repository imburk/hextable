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

test("the keep is sent as its shell: every column of the footprint at the height of its roof, the outer walls on both floors, and no more", () => {
  const sh = shellOf(table());
  assert.ok(sh, "a shell is sent");
  assert.deepEqual(sh.tiles.map((t) => t.k).sort(), [...keepKeys].sort(), "the footprint is the keep's columns, the lawn is not in it");
  assert.ok(sh.tiles.every((t) => t.base === 0 && t.top === 20 && t.b === 0));
  assert.deepEqual([...new Set(sh.tiles.flatMap((t) => Object.keys(t)))].sort(), ["b", "base", "k", "top"]);
  assert.deepEqual([...new Set(sh.walls.flatMap((w) => Object.keys(w)))].sort(), ["a", "b", "bld", "kind", "z0", "z1"]);
  for (const f of ["tiles", "walls"]) assert.equal(SHELL_FIELDS[f], "sent");
  const low = sh.walls.filter((w) => w.z0 === 0), up = sh.walls.filter((w) => w.z0 === 10);
  assert.ok(low.length && up.length, "walls stand on both floors");
  assert.ok(low.every((w) => w.z1 === 10) && up.every((w) => w.z1 === 20), "each to the floor above it");
  const perimeter = (ws) => ws.reduce((n, w) => n + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), 0), edge = 5 / Math.sqrt(3);
  assert.ok(Math.abs(perimeter(up) - perimeter(low) - edge) < 0.1, "the ground floor's pieces are the perimeter less the gate, which is sent as a door; the inner wall is not among them");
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
