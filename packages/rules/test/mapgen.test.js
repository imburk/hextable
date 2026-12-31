// A map made from a seed (#2384; src/mapgen.js): every one is a clean map, every room can be walked to, a Large creature has room in half of them, and it is the same map for the same input.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, moveOptions } from "../src/engine.js";
import { generateMap, MAP_KINDS, MAP_SIZES, walkFrom } from "../src/mapgen.js";
import { lintMap, mapWarnings, MAP_LIMITS } from "../src/map.js";
import { gridOf, col, parse } from "../src/grid.js";
import { fitsOn } from "../src/engine/world.js";
import { barriers } from "../src/walls.js";
import { footprint } from "../src/space.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { CONTENT } from "../src/content/index.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SEEDS = { small: 200, medium: 200, large: 30 };     // 200 of every kind, size and grid but the large ones, to keep the run short
const rooms = (map) => map.regions.filter((r) => /^Room \d+$/.test(r.name));
const passages = (map) => map.regions.filter((r) => /assage to Room \d+$/.test(r.name));
const isDoor = (o) => CONTENT.objects[o.def].kind === "door";

// Every place a Large creature can get to from the first room: the engine's `footprint` and `fitsOn`, on floor, round what is solid, through no wall, every door open.
function largeWalk(map) {
  const G = gridOf(map), level = map.levels[0], big = { size: "large" };
  const open = { ...map, objects: map.objects.map((o) => (isDoor(o) ? { ...o, state: "open" } : o)) }, B = barriers(open);
  const known = new Map(), judge = (h) => footprint(big, h, G).every((f) => level.tiles[col(f)]?.t === "stone" && !B.solid(level.id, f)) && fitsOn(open, big, h, B);
  const fits = (h) => known.get(col(h)) ?? known.set(col(h), judge(h)).get(col(h));
  const at = (k) => ({ ...parse(k), z: level.tiles[k]?.h ?? 0 });
  const start = rooms(map)[0].hexes.filter((k) => level.tiles[k].t === "stone").map(at).find(fits);
  const seen = new Set(start ? [col(start)] : []), todo = start ? [start] : [];
  while (todo.length) {
    const h = todo.pop(), here = footprint(big, h, G);
    for (const n of G.neighbors(h).slice(0, G.EDGES)) {
      const k = col(n);
      if (seen.has(k) || !level.tiles[k] || !fits(at(k))) continue;
      if (footprint(big, n, G).some((f, i) => B.blocked(level.id, here[i], f))) continue;
      seen.add(k); todo.push(at(k));
    }
  }
  return seen;
}

function check(map, kind, size, grid, at) {
  assert.deepEqual(lintMap(map), [], at);
  assert.deepEqual(mapWarnings(map), [], at);
  assert.equal(map.grid, grid);
  const G = gridOf(map), level = map.levels[0], n = MAP_SIZES[size];
  assert.equal(rooms(map).length, n, `${at}: rooms`);
  assert.equal(passages(map).length, n >= 5 ? n : n - 1, `${at}: one passage more than a tree when there is a loop`);
  assert.equal(map.regions.length, rooms(map).length + passages(map).length);
  assert.equal(new Set(map.regions.map((r) => r.name)).size, map.regions.length, `${at}: names of their own`);
  // Every tile is in one region, so that nothing is shown before it is revealed.
  const held = map.regions.flatMap((r) => r.hexes);
  assert.equal(held.length, new Set(held).size, at);
  assert.equal(held.length, Object.keys(level.tiles).length, `${at}: a tile with no region is sent to players from the start`);
  assert.ok(held.length <= (kind === "cave" ? 1400 : 600) && held.length <= MAP_LIMITS.tiles, `${at}: ${held.length} tiles`);
  // Walking from the way in, every door open.
  assert.ok(map.starts.length >= 4);
  const reach = walkFrom(map, map.starts[0]), first = rooms(map)[0];
  for (const st of map.starts) assert.ok(reach.has(col(st)) && first.hexes.includes(col(st)), `${at}: the party starts in the first room`);
  for (const r of map.regions) assert.ok(r.hexes.some((k) => reach.has(k)), `${at}: ${r.name} can't be walked to`);
  // A Large creature walks from the way in to at least half of the rooms, judged by the engine's own footprint and fitting.
  const walked = largeWalk(map), got = rooms(map).filter((r) => {
    const mine = new Set(r.hexes);
    return [...mine].some((k) => walked.has(k) && footprint({ size: "large" }, parse(k), G).every((f) => mine.has(col(f))));
  });
  assert.ok(got.length * 2 >= n, `${at}: a Large creature walks to ${got.length} of ${n}`);
  // What stands in it: doors (built rooms only), a little dressing out of every way, one chest, no traps, nothing hidden.
  const doors = map.objects.filter(isDoor), things = map.objects.filter((o) => !isDoor(o));
  if (kind === "cave") assert.ok(!map.walls.length && !doors.length, `${at}: a cave has no walls`);
  else {
    // A passage has a door, or two side by side on a wide one (squares), or an archway both ends (a wide one on hexes).
    const sizes = passages(map).map((r) => { const mine = new Set(r.hexes); return doors.filter((o) => mine.has(col({ q: o.at.q + G.DIRS[o.edge][0], r: o.at.r + G.DIRS[o.edge][1] }))).length; });
    assert.ok(map.walls.length && doors.length >= 1 && sizes.reduce((x, y) => x + y, 0) === doors.length, at);
    assert.ok(sizes.every((x) => x === 1 || (grid === "square" ? x === 2 : x === 0)), `${at}: ${sizes}`);
    assert.ok(doors.every((o) => o.def === "door-wooden" && o.state === "closed"), at);
  }
  assert.ok(things.every((o) => ["chest", "brazier", "crate"].includes(o.def)), at);
  assert.equal(things.filter((o) => o.def === "chest").length, 1);
  assert.ok(!first.hexes.includes(col(things.find((o) => o.def === "chest").at)), `${at}: the chest is not by the way in`);
  assert.ok(things.length <= 2 + n, at);
  const way = new Set(passages(map).flatMap((r) => r.hexes).filter((k) => level.tiles[k].t !== "rock"));
  const besideDoor = new Set(doors.flatMap((o) => [o.at, { q: o.at.q + G.DIRS[o.edge][0], r: o.at.r + G.DIRS[o.edge][1] }]).map(col));
  for (const o of things) {
    assert.ok(!way.has(col(o.at)) && !besideDoor.has(col(o.at)), `${at}: ${o.def} is in a way`);
    assert.ok(!G.neighbors(o.at).slice(0, G.EDGES).some((h) => way.has(col(h))), `${at}: ${o.def} is at a passage's mouth`);
  }
}

for (const kind of MAP_KINDS) for (const grid of ["hex", "square"]) {
  test(`${kind} on ${grid}: every seed of every size is a clean map with every room walked to`, () => {
    for (const size of Object.keys(MAP_SIZES)) for (let seed = 1; seed <= SEEDS[size]; seed++) check(generateMap({ kind, size, grid, seed }), kind, size, grid, `${kind} ${size} ${grid} seed ${seed}`);
  });
}

test("the same input gives the same map, another seed another, and nothing draws on chance outside the seed", (t) => {
  t.mock.method(Math, "random", () => { throw new Error("Math.random"); });
  for (const kind of MAP_KINDS) for (const grid of ["hex", "square"]) {
    const input = { kind, size: "large", grid, seed: 91 };
    assert.deepEqual(generateMap(input), generateMap(input));
    assert.notDeepEqual(generateMap(input), generateMap({ ...input, seed: 92 }));
  }
});

test("neither the id nor the name says which seed it was", () => {
  const a = generateMap({ kind: "cave", seed: 123456 }), b = generateMap({ kind: "cave", seed: 7 });
  assert.equal(a.id, b.id);
  assert.equal(a.name, b.name);
  assert.ok(!JSON.stringify(a).includes("123456"));
  assert.equal(generateMap({ name: "The old mill cellar" }).name, "The old mill cellar");
});

test("built rooms differ: a hall with pillars, sizes apart, and a room that is not a rectangle", () => {
  for (const grid of ["hex", "square"]) {
    let pillars = 0, spread = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const map = generateMap({ size: "large", grid, seed }), tiles = map.levels[0].tiles;
      pillars += Object.values(tiles).filter((x) => x.t === "rock").length;
      const n = rooms(map).map((r) => r.hexes.length);
      spread += Math.max(...n) / Math.min(...n);
    }
    assert.ok(pillars >= 40, `${grid}: ${pillars} pillars in 20 maps`);
    assert.ok(spread / 20 >= 2.5, `${grid}: the biggest room is ${(spread / 20).toFixed(1)} times the smallest`);
  }
});

test("a cave has Difficult Terrain: rubble that stands up, and water", () => {
  const tiles = Object.values(generateMap({ kind: "cave", size: "large", seed: 3 }).levels[0].tiles);
  assert.ok(tiles.some((x) => x.t === "water"));
  assert.ok(tiles.some((x) => x.t === "stone" && x.h === 3));
});

test("an unknown kind or size is refused", () => {
  assert.throws(() => generateMap({ kind: "castle" }));
  assert.throws(() => generateMap({ size: "vast" }));
});

for (const grid of ["hex", "square"]) test(`at the table on ${grid}: the party is set down in the first room, no game dice are drawn, a door opens and a hero can walk into the next room`, () => {
  const s = newGame(5, { grid }), dice = JSON.stringify(s.rng);
  const map = generateMap({ kind: "rooms", size: "medium", grid, seed: 12 });
  ok(apply(s, { type: "loadMap", map }, DM));
  assert.equal(JSON.stringify(s.rng), dice);
  const heroes = Object.values(s.entities).filter((e) => e.side === "party"), first = rooms(map)[0];
  assert.ok(heroes.every((e) => first.hexes.includes(col(e.pos))));
  const G = gridOf(map), doors = s.map.objects.filter(isDoor);
  for (const o of doors) o.state = "open";
  const second = rooms(map)[1], hero = heroes[0];
  const there = second.hexes.map((k) => parse(k)).find((h) => moveOptions(s, hero).get(G.key({ ...h, z: 0 }))?.canStop);
  assert.ok(there, "a cell of Room 2 is in reach");
  ok(apply(s, { type: "move", actor: hero.id, to: { ...there, z: 0 } }, DM));
  assert.ok(second.hexes.includes(col(s.entities[hero.id].pos)));
  // A player is told the names of no region that is not revealed.
  const seen = JSON.stringify(view(s, { role: "player", userId: "pat" }).map.regions ?? []);
  assert.ok(!seen.includes(`Room ${MAP_SIZES.medium}`));
});
