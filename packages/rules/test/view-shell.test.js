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
import { crosses } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const block = (q0, q1, r0, r1) => { const o = []; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o.push({ q, r }); return o; };
const KEEP = block(0, 5, 0, 3), keepKeys = new Set(KEEP.map(H.col)), LAWN = block(-5, -1, 0, 3);
const tilesOf = (hs, t = "stone") => Object.fromEntries(hs.map((h) => [H.col(h), { t }]));
// The wall on every side of the footprint that has no keep beside it, on the ground floor and the upper storey; one wall across the middle of the ground floor, and a door in the west wall.
const outline = (level) => KEEP.flatMap((h) => HEX.DIRS.map((_, i) => [h, i]).filter(([, i]) => { const n = { q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }; return !keepKeys.has(H.col(n)); })
  .map(([h2, i]) => ({ id: `${level}-${H.col(h2)}-${i}`, level, kind: "wall", a: HEX.edgeSegment(h2, i)[0], b: HEX.edgeSegment(h2, i)[1] })));
function keepMap({ rooms = ["Great hall", "Armoury"], door = true, objectAt = null, hexesRevealed = false, raise = 0 } = {}) {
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
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: { ...tilesOf(LAWN, "grass"), ...Object.fromEntries(KEEP.map((h) => [H.col(h), raise ? { t: "stone", h: raise } : { t: "stone" }])) } }, { id: "upper", name: "Upper", z: 10, tiles: tilesOf(KEEP) }, { id: "roof", name: "Roof", z: 20, tiles: tilesOf(KEEP, "stone") }],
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
  assert.ok(low.length && up.length, "walls stand from the ground, and from the height of a door over the gate (the upper floor's wall is not told)");
  assert.ok(sh.walls.every((w) => w.z1 === 20), "each to the roof: how many floors it has is not told");
  const perimeter = (ws) => ws.reduce((n, w) => n + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), 0), edge = 5 / Math.sqrt(3);
  assert.ok(Math.abs(perimeter(up) - edge) < 0.1, "the wall over the gate, which is sent as a door, is the only one that stands from a door's height; the inner wall is not among them");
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

// #2034 second review: what is under the ground, between the floors, or beside a keep the party has all the ground of, moves no byte of the shell. Each case is the same map twice, and the pieces that
// carry the hidden thing (a cellar, a pit, an attic with walls of its own, floors over a seen keep) are what differ.
const json = (s) => JSON.stringify(shellOf(s));
const level = (id, z, hs, { h = 0, walls = null } = {}) => (s) => {
  s.map.levels.push({ id, name: id, z, tiles: Object.fromEntries(hs.map((x) => [H.col(x), { t: "stone", ...(h ? { h } : {}) }])) });
  s.map.regions.push({ id, name: id, level: id, hexes: hs.map(H.col), revealed: false });
  if (walls) for (const x of hs) for (let i = 0; i < 6; i++) { const n = { q: x.q + HEX.DIRS[i][0], r: x.r + HEX.DIRS[i][1] }; if (!hs.some((y) => H.col(y) === H.col(n))) { const e = HEX.edgeSegment(x, i); s.map.walls.push({ id: `${id}-${H.col(x)}-${i}`, level: id, kind: walls, a: e[0], b: e[1] }); } }
};
test("a keep whose own floor is above the known ground: a cellar or a pit under it, at any depth, changes nothing (review 2, 1)", () => {
  const plain = json(table({ raise: 3 }));
  assert.ok(plain.includes('"base":0'), "the building stands on the ground the party knows, not on its own raised floor");
  for (const z of [-20, -6, -2.5]) for (const walls of [null, "wall"]) {
    const s = table({ raise: 3 }, level("cellar", z, KEEP, { walls }));
    assert.ok(s.map.levels.some((l) => l.id === "cellar"), "the hidden case happened");
    assert.equal(json(s), plain, `a cellar at ${z}${walls ? " with walls" : ""}`);
  }
  for (const col of ["0,0", "2,1", "5,3"]) {
    const [q, r] = col.split(",").map(Number), s = table({ raise: 3 }, level("pit", 0, [{ q, r }], { h: -10 }));
    assert.equal(json(s), plain, `a pit at ${col} in a hidden level`);
  }
  assert.equal(json(table({ raise: 3 }, (s) => { s.map.levels[0].tiles["2,1"].h = -10; })), plain, "a pit in place of the floor of a column");
});
test("a column that has only a roof is not roofed by a floor under the ground (review 2, 1)", () => {
  const roofOnly = (s) => { for (const h of KEEP.filter((x) => x.q === 5)) { delete s.map.levels[0].tiles[H.col(h)]; delete s.map.levels[1].tiles[H.col(h)]; } };
  const plain = table({}, roofOnly), floored = table({}, (s) => { roofOnly(s); level("under", -3, KEEP.filter((x) => x.q === 5))(s); });
  assert.ok(floored.map.levels.some((l) => l.id === "under"), "the hidden case happened");
  assert.equal(json(floored), json(plain));
  assert.equal(shellOf(plain).tiles.length, 20, "the column with only a roof is not part of the building");
});
test("an attic's walls, of another kind or on other ends, add no piece, and the attic's height is not told (review 2, 2)", () => {
  const plain = json(table());
  const west = KEEP.filter((h) => h.q < 3);
  for (const [z, kind] of [[14, "window"], [14, "wall"], [10, "window"], [16, "curtain"]]) assert.equal(json(table({}, level("attic", z, west, { walls: kind }))), plain, `an attic at ${z} with ${kind} walls`);
  assert.equal(json(table({}, level("attic", 14, [{ q: 1, r: 1 }, { q: 2, r: 1 }, { q: 1, r: 2 }], { walls: "window" }))), plain, "an attic of three hexes inside, its walls on other ends");
  assert.equal(json(table({}, level("attic", 14, KEEP.filter((h) => h.q > 2), { walls: "window" }))), plain, "an attic over the east half");
});
test("a keep the party has all the ground of is no shell; a tower beside it is the outside of its own, and the hidden floors of the keep change nothing (review 2, 3)", () => {
  const tower = (s) => { level("towerfoot", 0, [{ q: 6, r: 1 }])(s); level("tower", 30, [{ q: 6, r: 1 }])(s); };
  const seen = (roof) => table({ hexesRevealed: true }, (s) => { tower(s); s.map.levels.find((l) => l.id === "roof").z = roof; s.map.levels.find((l) => l.id === "upper").z = roof / 2; });
  const a = seen(20), b = seen(26), c = seen(14);
  assert.equal(json(a), json(b), "the keep's roof is not told");
  assert.equal(json(a), json(c));
  const sh = shellOf(a);
  assert.deepEqual(sh.tiles, [{ k: "6,1", base: 0, top: 30, b: 0 }], "only the tower, the one column nothing was sent of");
  const lone = table({ hexesRevealed: true });
  assert.equal(view(lone, PAT).map.shell, undefined, "a keep all of whose ground is sent has no shell");
});
test("a building has one ground height and one top: the height of its outer columns, nothing taller or lower inside", () => {
  const sh = shellOf(table({}, (s) => { level("spire", 30, [{ q: 2, r: 1 }])(s); }));
  assert.ok(sh.tiles.every((t) => t.base === 0 && t.top === 20), "a spire over an inner column (its neighbours are all the keep's) is not the outside");
  const edge = shellOf(table({}, level("spire", 30, [{ q: 0, r: 0 }])));
  assert.ok(edge.tiles.every((t) => t.base === 0 && t.top === 30), "a tower on an outer column is what is seen from outside");
  assert.ok(edge.walls.every((w) => w.z0 === 0 || w.z0 === 10) && edge.walls.every((w) => w.z1 === 30), "and the walls stand to it");
});

// #2034 review 3: a cellar the party has been sent beside the keep is no ground, and a hidden level at -6 or -3 changes no byte of the shell; and a hidden block of a hundred times the keep builds a view in under a second.
const YARD = block(0, 5, 4, 5), BESIDE = block(-1, -1, 0, 3);
const exploredCellar = (s) => {
  s.map.levels.push({ id: "known", name: "Known cellar", z: -10, tiles: tilesOf(BESIDE, "stone") });
  s.map.regions.push({ id: "known", name: "Known cellar", level: "known", hexes: BESIDE.map(H.col), revealed: true });
  s.map.levels[0].tiles = { ...s.map.levels[0].tiles, ...tilesOf(YARD, "grass") };      // a yard south of the keep that nobody has been shown
  s.map.regions.push({ id: "yard", name: "Yard", level: "ground", hexes: YARD.map(H.col), revealed: false });
};
test("an explored cellar beside the keep is no ground: a hidden level at -6 or -3 under the keep or the yard changes nothing (review 3, 2)", () => {
  const plain = table({}, exploredCellar), pj = json(plain), sh = shellOf(plain);
  assert.ok(view(plain, PAT).map.levels.some((l) => l.id === "known"), "the cellar is sent");
  assert.equal(sh.tiles.length, 24, "the footprint is the keep");
  assert.ok(sh.tiles.every((t) => t.base === 0 && t.top === 20), "on the lawn, not on the cellar");
  assert.ok(sh.walls.length > 10 && sh.walls.some((w) => w.z0 === 0), "and its walls stand");
  for (const z of [-6, -3]) for (const [name, hs] of [["a column of the keep", [{ q: 2, r: 1 }]], ["the keep", KEEP], ["a column of the yard", [{ q: 2, r: 4 }]], ["the yard", YARD], ["both", [...KEEP, ...YARD]]]) {
    const s = table({}, (st) => { exploredCellar(st); level("hid", z, hs, { walls: "wall" })(st); });
    assert.ok(s.map.levels.some((l) => l.id === "hid"), "the hidden case happened");
    assert.equal(json(s), pj, `a hidden level at ${z} under ${name}`);
  }
});
test("a hidden block of 60 by 60 columns of three levels builds a view in well under a second (review 3, 1)", () => {
  const N = 60, far = block(6, 6 + N - 1, 0, N - 1), s = table({}, (st) => {
    const m = st.map;
    m.levels.push({ id: "bg", name: "bg", z: 0, tiles: tilesOf(far, "stone") }, { id: "bu", name: "bu", z: 10, tiles: tilesOf(far, "stone") }, { id: "br", name: "br", z: 20, tiles: tilesOf(far, "stone") });
    m.regions.push({ id: "bg", name: "bg", level: "bg", hexes: far.map(H.col), revealed: false }, { id: "bu", name: "bu", level: "bu", hexes: far.map(H.col), revealed: false }, { id: "br", name: "br", level: "br", hexes: far.map(H.col), revealed: false });
  });
  const t0 = performance.now(), sh = view(s, PAT).map.shell, ms = performance.now() - t0;
  console.log(`view of a hidden 60x60 block of three levels: ${ms.toFixed(0)} ms`);
  assert.ok(sh.tiles.length > N * N, "the block is in the shell");
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
});

// #2043: the ground of a sent column is not the level with the most sent tiles: a cellar the party explored that is larger than the lawn over it would be the ground, and a hidden level at -6 under the yard
// beside it would then keep both its surfaces, span more than ROOF_CLEAR and roof the column in one world only. Here the cellar (z -10) is 36 columns under and beyond the lawn (20), and a hidden level at -6 lies under the yard.
const BIG = block(-10, -1, 0, 3);
const bigCellar = (s) => {
  s.map.levels.push({ id: "known", name: "Known cellar", z: -10, tiles: tilesOf(BIG, "stone") });
  s.map.regions.push({ id: "known", name: "Known cellar", level: "known", hexes: BIG.map(H.col), revealed: true });
  s.map.levels[0].tiles = { ...s.map.levels[0].tiles, ...tilesOf(YARD, "grass") };
  s.map.regions.push({ id: "yard", name: "Yard", level: "ground", hexes: YARD.map(H.col), revealed: false });
};
test("an explored cellar larger than the ground over it is no ground: a hidden level at -6 or -3 under the yard or the keep changes nothing (#2043)", () => {
  assert.ok(BIG.length > LAWN.length, "the cellar has more tiles than the lawn");
  const plain = table({}, bigCellar), pj = json(plain), sh = shellOf(plain);
  assert.ok(view(plain, PAT).map.levels.some((l) => l.id === "known"), "the cellar is sent");
  assert.equal(sh.tiles.length, 24, "the footprint is the keep");
  assert.ok(sh.tiles.every((t) => t.base === 0 && t.top === 20), "on the lawn, not on the cellar");
  for (const z of [-6, -3]) for (const [name, hs] of [["a column of the yard", [{ q: 2, r: 4 }]], ["the yard", YARD], ["a column of the keep", [{ q: 2, r: 1 }]], ["both", [...KEEP, ...YARD]]]) {
    const s = table({}, (st) => { bigCellar(st); level("hid", z, hs, { walls: "wall" })(st); });
    assert.ok(s.map.levels.some((l) => l.id === "hid"), "the hidden case happened");
    assert.equal(json(s), pj, `a hidden level at ${z} under ${name}`);
  }
});

// #2072 (KT52 finding 1): a map with a backdrop stands in the open, so the outside of every building on it is sent (the outer shell): a column's own top, a roof over air, a building away from the party.
test("the outer shell: with a backdrop each column has its own top, a roof over air is roofed, and a building nobody stands beside is sent; without one, as before", () => {
  const BACKDROP = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, water: { z: -55, kind: "sea" } };
  const FAR = block(10, 11, 0, 1);
  const more = (bd) => (s) => {
    if (bd) s.map.backdrop = structuredClone(BACKDROP);
    level("spire", 30, [{ q: 2, r: 1 }])(s);                                    // a spire over an inner column
    level("walk", 25, [{ q: 6, r: 1 }])(s);                                     // a wall-walk over air, beside the keep
    level("farfoot", 0, FAR, { walls: "wall" })(s); level("fartop", 15, FAR)(s);                   // a lodge away from the lawn, beyond open ground nobody was sent
  };
  const open = shellOf(table({}, more(true))), top = new Map(open.tiles.map((t) => [t.k, t.top]));
  assert.equal(top.get("2,1"), 30, "the spire's roof is the top of its column");
  assert.equal(top.get("0,0"), 20, "the keep's own roof elsewhere");
  assert.equal(top.get("6,1"), 25, "a column with only a floor 25 ft up is a roof over air");
  assert.ok(FAR.every((h) => top.get(H.col(h)) === 15), "the lodge away from the party is sent");
  assert.ok(open.walls.some((w) => w.z1 === 15) && open.walls.every((w) => w.z0 === 0 || w.z0 === 10), "its walls stand to its own top");
  const shut = shellOf(table({}, more(false))), top2 = new Map(shut.tiles.map((t) => [t.k, t.top]));
  assert.ok(!FAR.some((h) => top2.has(H.col(h))) && !top2.has("6,1") && top2.get("2,1") === 20, "without a backdrop: one top, only what stands beside the party");
});

// #2072 (review): ground raised by its tiles' height (`h`) stands over its own level's `z`, and the outer shell still has that level's walls.
test("the outer shell: a lawn and keep raised 2.5 ft on the ground level keep their walls", () => {
  const at = (raise) => shellOf(table({}, (s) => {
    s.map.backdrop = { land: { z: 0, kind: "grass" }, sky: "day" };
    s.map.walls = s.map.walls.filter((w) => w.level === "ground");           // no upper storey's wall to fall back on
    const l = s.map.levels.find((x) => x.id === "ground");
    if (raise) l.tiles = Object.fromEntries(Object.entries(l.tiles).map(([k, t]) => [k, { ...t, h: raise }]));
  }));
  const flat = at(0), up = at(2.5);
  assert.ok(flat.walls.length > 0 && up.tiles.every((t) => t.base === 2.5), "the raised case happened");
  assert.equal(up.walls.length, flat.walls.length, "as many walls as on flat ground");
  assert.ok(up.walls.every((w) => w.z0 >= 2.5 && w.z1 === 20), "standing on the raised ground, to the roof");
});

// #2082 (DEBT T419 c): in the open, a court beside the keep (a yard open to the sky that nobody has been shown) with a curtain wall round it on the ground level. Its outside is sent as a piece of the
// shell with no building (`bld: null`), from the land to 10 ft; nothing within it is told: a wall across the court, a secret door in the curtain, a pit or a cellar in the court, a creature there.
const COURT = block(6, 9, 0, 3), courtKeys = new Set(COURT.map(H.col));
const courtEdges = (skip = () => false) => COURT.flatMap((h) => HEX.DIRS.map((d, i) => [i, { q: h.q + d[0], r: h.r + d[1] }]).filter(([, n]) => !courtKeys.has(H.col(n)) && !keepKeys.has(H.col(n)) && !skip(h, n)).map(([i]) => [h, i]));
const court = ({ backdrop = true, gap = null, edit = () => {} } = {}) => (s) => {
  if (backdrop) s.map.backdrop = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, sky: "day" };
  s.map.levels[0].tiles = { ...s.map.levels[0].tiles, ...tilesOf(COURT, "grass") };
  s.map.regions.push({ id: "court", name: "The court", level: "ground", hexes: COURT.map(H.col), revealed: false });
  for (const [h, i] of courtEdges()) { if (gap && H.col(h) === H.col(gap[0]) && i === gap[1]) continue; const e = HEX.edgeSegment(h, i); s.map.walls.push({ id: `cw-${H.col(h)}-${i}`, level: "ground", kind: "wall", a: e[0], b: e[1] }); }
  edit(s);
};
const curtainOf = (sh) => sh.walls.filter((w) => w.bld === null);
const across = (sh, h, n) => { const p = HEX.center(h), q = HEX.center(n); return sh.walls.filter((w) => crosses(p, q, w.a, w.b)); };
const EAST = HEX.DIRS.findIndex(([dq, dr]) => dq === 1 && dr === 0);

test("the outer shell: a court's curtain wall with no building beside it is sent from the land to 10 ft; without a backdrop it is not", () => {
  const sh = shellOf(table({}, court()));
  assert.ok(!view(table({}, court()), PAT).map.levels.some((l) => COURT.some((h) => l.tiles[H.col(h)])), "no tile of the court is sent");
  assert.ok(!sh.tiles.some((t) => courtKeys.has(t.k)), "the court is no part of the footprint");
  const cur = curtainOf(sh);
  assert.ok(cur.length > 0 && cur.every((w) => w.z0 === 0 && w.z1 === 10 && w.kind === "wall"), "curtain pieces stand from the land to 10 ft");
  for (const [h, i] of courtEdges()) { const n = { q: h.q + HEX.DIRS[i][0], r: h.r + HEX.DIRS[i][1] }; assert.equal(across(sh, h, n).filter((w) => w.bld === null).length, 1, `the curtain between ${H.col(h)} and ${H.col(n)}`); }
  assert.ok(across(sh, { q: 5, r: 1 }, { q: 6, r: 1 }).every((w) => w.bld === 0 && w.z1 === 20), "the keep's wall on the court is the keep's, to its roof");
  assert.equal(curtainOf(shellOf(table({}, court({ backdrop: false })))).length, 0, "without a backdrop no curtain is sent");
});

test("the outer shell: nothing within the court or behind its curtain changes a byte: a wall across it, a secret door, a pit, a cellar, a creature", () => {
  const plain = json(table({}, court()));
  const cases = [
    ["a pen walled off inside the court, against the curtain", (s) => { for (const r of [0, 1, 2, 3]) { const e = HEX.edgeSegment({ q: 8, r }, EAST); s.map.walls.push({ id: `pen-${r}`, level: "ground", kind: "window", a: e[0], b: e[1] }); } }],
    ["a secret door in the curtain", (s) => { const h = { q: 9, r: 1 }, k = s.map.walls.findIndex((w) => w.id === `cw-${H.col(h)}-${EAST}`); s.map.walls.splice(k, 1); s.map.objects.push({ id: "secret1", def: "secret-door", level: "ground", at: h, edge: EAST, state: "secret" }); }],
    ["a pit in the court beside the curtain", (s) => { delete s.map.levels[0].tiles["9,2"]; delete s.map.levels[0].tiles["7,0"]; }],
    ["a cellar under the court, with walls", (s) => level("ccellar", -20, COURT, { walls: "window" })(s)],
    ["a sunken court", (s) => { for (const h of COURT) s.map.levels[0].tiles[H.col(h)].h = -2; }],
  ];
  for (const [name, edit] of cases) {
    const s = table({}, court({ edit }));
    assert.notEqual(JSON.stringify(s.map), JSON.stringify(table({}, court()).map), `the hidden case happened: ${name}`);
    assert.equal(json(s), plain, name);
  }
  const ogre = table({}, court());
  ogre.entities.ogre1 = makeEntity(MONSTERS.ogre, { id: "ogre1", tpl: "ogre", side: "foe", pos: { q: 8, r: 2, z: 0 } }); ogre.entities.ogre1.hidden = true;
  assert.equal(json(ogre), plain, "a creature in the court");
});

test("the outer shell: a curtain with a gap in it sends no wall of the court rather than one too many", () => {
  const sh = shellOf(table({}, court({ gap: [{ q: 9, r: 1 }, EAST], edit: (s) => { const e = HEX.edgeSegment({ q: 7, r: 1 }, EAST); s.map.walls.push({ id: "inner-court", level: "ground", kind: "wall", a: e[0], b: e[1] }); } })));
  assert.equal(curtainOf(sh).length, 0, "the court is open to the outside: no piece of it");
  assert.equal(across(sh, { q: 7, r: 1 }, { q: 8, r: 1 }).length, 0, "the wall across the court is not told");
});

// DEBT T419 (d): a keep raised 8 ft by its tiles' height over the ground level, in the open; a hidden level at 4 ft (under its floor, over the land) with walls of its own changes nothing: the stretch's
// wall is the ground level's, the lowest at or above the land with a wall across (`lowestWall`).
test("the outer shell: a hidden level between the land and a raised keep's floor gives no wall of the outside", () => {
  const open = (s) => { s.map.backdrop = { land: { z: 0, kind: "grass" }, sky: "day" }; };
  const plain = table({ raise: 8 }, open), pj = json(plain);
  assert.ok(shellOf(plain).walls.length > 0 && shellOf(plain).tiles.every((t) => t.top === 20), "the raised keep has its shell");
  for (const kind of ["window", "wall"]) {
    const s = table({ raise: 8 }, (st) => { open(st); level("crawl", 4, KEEP, { walls: kind })(st); });
    assert.ok(s.map.levels.some((l) => l.id === "crawl"), "the hidden case happened");
    assert.equal(json(s), pj, `a hidden level at 4 ft with ${kind}s round it`);
  }
});

test("the outer shell: once the court is shown, its curtain is sent as the walls beside its tiles, not again as the shell", () => {
  const s = table({}, court({ edit: (st) => { st.map.regions.find((r) => r.id === "court").revealed = true; } }));
  const v = view(s, PAT).map;
  assert.ok(v.levels[0].tiles["9,1"], "the court is sent");
  assert.equal(curtainOf(v.shell).length, 0, "no curtain piece in the shell");
  assert.ok(v.walls.length >= courtEdges().length, "the curtain's walls are sent as walls");
});

// Review of #2082: what stops the flood that finds the outside. A level the party knows of but that stands more than ROOF_CLEAR over the land is no fence: its wall across the court's gap does not shut the court.
test("the outer shell: a wall across the court's gap on a known level high over the land does not shut the court", () => {
  const gap = [{ q: 9, r: 1 }, EAST], e = HEX.edgeSegment(...gap);
  const high = (s) => {
    s.map.levels.push({ id: "stand", name: "Stand", z: 15, tiles: { "-3,3": { t: "stone" } } });
    s.map.regions.push({ id: "stand", name: "The stand", level: "stand", hexes: ["-3,3"], revealed: true });
    s.map.walls.push({ id: "high-gap", level: "stand", kind: "wall", a: e[0], b: e[1] });
  };
  const s = table({}, court({ gap, edit: high }));
  assert.ok(view(s, PAT).map.levels.some((l) => l.id === "stand"), "the party knows the level");
  assert.equal(curtainOf(shellOf(s)).length, 0, "the court is open: no curtain");
});

// The columns of a building stop the flood (an arch with a roof over air over the way into the court), and so do the columns the party was sent a tile of (the passage under it, once shown): either way the
// court stays shut in and its curtain is sent.
test("the outer shell: an arch over the way into the court, its passage shown or not, keeps the court shut in", () => {
  const gap = [{ q: 9, r: 1 }, EAST], ARCH = block(10, 12, 1, 1);
  for (const shown of [false, true]) {
    const arch = (s) => {
      level("arch", 20, ARCH)(s);
      s.map.levels[0].tiles = { ...s.map.levels[0].tiles, ...tilesOf(ARCH, "stone") };
      s.map.regions.push({ id: "passage", name: "The passage", level: "ground", hexes: ARCH.map(H.col), revealed: shown });
    };
    const s = table({}, court({ gap, edit: arch })), sh = shellOf(s);
    assert.equal(!!view(s, PAT).map.levels[0].tiles["11,1"], shown, `the passage is ${shown ? "" : "not "}sent`);
    assert.equal(ARCH.every((h) => sh.tiles.some((t) => t.k === H.col(h))), !shown, "the arch is a building of the shell until its passage is shown");
    assert.ok(curtainOf(sh).length >= courtEdges().length - 2, `the court's curtain is sent (passage ${shown ? "shown" : "not shown"})`);
  }
});

// Review 2 of #2082: only a column the party was sent a tile of on the land stops the flood. An explored cellar under the court and the ground round it stops nothing: the curtain is as without it.
test("the outer shell: an explored cellar under the court and the ground round it leaves the curtain as it was", () => {
  const plain = curtainOf(shellOf(table({}, court())));
  const UNDER = block(6, 10, -1, 4);
  const s = table({}, court({ edit: (st) => {
    st.map.levels.push({ id: "vault", name: "Vault", z: -20, tiles: tilesOf(UNDER) });
    st.map.regions.push({ id: "vault", name: "The vault", level: "vault", hexes: UNDER.map(H.col), revealed: true });
  } }));
  assert.ok(view(s, PAT).map.levels.some((l) => l.id === "vault"), "the cellar is sent");
  assert.ok(plain.length > 0);
  assert.deepEqual(curtainOf(shellOf(s)), plain);
});

// #2092 (DEBT T420 b): in the open, an explored cellar under the west end of the keep (its tiles sent, nothing on the land over it) leaves the keep whole: the columns over the cellar are of the
// footprint at the keep's height, and the keep's outer wall over them is the keep's, to its roof, never a court's 10 ft curtain. Without a backdrop, as before: a column the party has a tile of is no part of it.
test("the outer shell: an explored cellar under the keep leaves its wall the keep's, to the roof, not a 10 ft curtain", () => {
  const CELLAR = KEEP.filter((h) => h.q <= 1), cellarKeys = new Set(CELLAR.map(H.col));
  const make = (backdrop, shown = true) => table({}, (s) => {
    if (backdrop) s.map.backdrop = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, sky: "day" };
    level("cellar", -20, CELLAR, { walls: "wall" })(s);
    s.map.regions.find((r) => r.id === "cellar").revealed = shown;
  });
  const s = make(true), v = view(s, PAT).map, sh = v.shell;
  assert.ok(v.levels.some((l) => l.id === "cellar" && CELLAR.every((h) => l.tiles[H.col(h)])), "the cellar is sent");
  assert.ok(!v.levels.some((l) => l.id !== "cellar" && CELLAR.some((h) => l.tiles[H.col(h)])), "nothing on the land over it is sent");
  assert.ok(CELLAR.every((h) => sh.tiles.some((t) => t.k === H.col(h) && t.top === 20 && t.base === 0 && t.b === 0)), "the columns over the cellar are the keep's, at its height");
  assert.equal(curtainOf(sh).length, 0, "no curtain piece");
  const west = HEX.DIRS.findIndex(([dq, dr]) => dq === -1 && dr === 0);
  for (const h of CELLAR.filter((x) => x.q === 0 && x.r !== 1)) {
    const n = { q: h.q + HEX.DIRS[west][0], r: h.r + HEX.DIRS[west][1] }, w = across(sh, h, n);
    assert.ok(w.length === 1 && w[0].bld === 0 && w[0].z0 === 0 && w[0].z1 === 20, `the keep's wall west of ${H.col(h)}: ${JSON.stringify(w)}`);
  }
  assert.equal(json(make(true, false)), JSON.stringify(sh), "the same shell as with the cellar not explored");
  const shut = shellOf(make(false));
  assert.ok(!shut.tiles.some((t) => cellarKeys.has(t.k)), "without a backdrop the columns over the cellar are no part of the footprint");
});

// Review of #2092: on raised ground (the lawn and the keep 10 ft up on the ground level) the columns over the explored cellar take their ground from the lawn, as they do unexplored: the same bytes.
test("the outer shell: on raised ground an explored cellar under the keep gives the shell it gives unexplored", () => {
  const CELLAR = KEEP.filter((h) => h.q <= 1);
  const make = (shown) => table({}, (s) => {
    s.map.backdrop = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, sky: "day" };
    const l = s.map.levels.find((x) => x.id === "ground");
    l.tiles = Object.fromEntries(Object.entries(l.tiles).map(([k, t]) => [k, { ...t, h: 10 }]));
    s.map.levels.find((x) => x.id === "upper").z = 20; s.map.levels.find((x) => x.id === "roof").z = 30;
    level("cellar", -20, CELLAR, { walls: "wall" })(s);
    s.map.regions.find((r) => r.id === "cellar").revealed = shown;
  });
  const s = make(true), sh = shellOf(s);
  assert.ok(view(s, PAT).map.levels.some((l) => l.id === "cellar"), "the cellar is sent");
  assert.ok(sh.tiles.length > 0 && sh.tiles.every((t) => t.base === 10), "every column of the keep stands on the raised ground");
  assert.equal(JSON.stringify(sh), json(make(false)), "the same shell as with the cellar not explored");
});
