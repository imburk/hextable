// A column's walk is cheaper and the same (#1894). `march` (movement.js) asks the footing of the one in front only of places within KEEP_UP, so `footingOf` searches only as far as that (a ceiling on the cost),
// and the columns of surfaces are read once for all the searches of one walk (`columnCache`, space.js). `SHORTCUTS.on = false` (world.js; no setting reaches it) plays the walk the long way. Here the same
// seeded walks are played both ways, from the same game, and must tell the same events and leave the same state, byte for byte: open floor, walls and doors, stairs and heights, traps that go off, a creature
// the party does not know of, Large followers, the formations, hexes and squares.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { footingCeiling, footingOf, moveOptions, SHORTCUTS } from "../src/engine/world.js";
import { gridOf } from "../src/grid.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { apartAt, columnCache, surfaces } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const FOLLOWERS = ["rogue", "cleric", "wizard"];
const rng = (seed) => { let x = seed >>> 0 || 1; return () => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff); };
const PLAIN = (grid) => (grid === "square" ? { grid: "square" } : {});

// A map of `span` x `span` cells around the origin, one level (or more: `levels`), with the height of a cell given by `lift(q, r, level)` (undefined for none) and the walls and objects given.
function floorMap({ grid = "hex", span = 9, lift = () => undefined, levels = 1, hole = () => false, walls = () => [], objects = [] } = {}) {
  const levs = [];
  for (let l = 0; l < levels; l++) {
    const tiles = {};
    for (let q = -span; q <= span + 4; q++) for (let r = -span; r <= span; r++) {
      if (l && (q < 0 || r < 0 || q > span - 3 || r > span - 3)) continue;
      if (hole(q, r, l)) continue;
      const h = lift(q, r, l);
      tiles[`${q},${r}`] = { t: l ? "stone" : "grass", ...(h ? { h } : {}) };
    }
    levs.push({ id: l ? `up${l}` : "ground", name: `Level ${l}`, z: l * 10, tiles });
  }
  const map = newMap({ id: "m", name: "Floor", grid, starts: [{ q: 0, r: 0 }], levels: levs, objects });
  map.walls = walls(gridOf(map));
  return map;
}
function party(map, { grid = "hex", places = [[0, 0], [-1, 0], [-2, 0], [-3, 0]], shape = "column", sizes = {}, seed = 4, monsters = [] } = {}) {
  const s = newGame(seed, PLAIN(grid));
  ok(apply(s, { type: "loadMap", map }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: places[i][0], r: places[i][1], z: 0 }; });
  for (const [id, size] of Object.entries(sizes)) s.entities[id].size = size;
  if (shape === "column") for (const id of FOLLOWERS) ok(apply(s, { type: "follow", actor: id, leader: "fighter" }, DM));
  else ok(apply(s, { type: "partyFollow", leader: "fighter", shape }, DM));
  for (const [q, r] of monsters) ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, hidden: true }, DM));
  return s;
}
// The legs of a walk: `n` targets chosen by the seed among the cells of the map the leader can stand on.
function legs(s, seed, n, span = 7) {
  const next = rng(seed), out = [];
  while (out.length < n) {
    const q = Math.floor(next() * (2 * span + 1)) - span, r = Math.floor(next() * (2 * span + 1)) - span;
    if (s.map.levels[0].tiles[`${q},${r}`]) out.push({ q, r });
  }
  return out;
}
// Play the same legs, with the shortcuts on and off, from copies of `s`; each leg's reply (refused or not) and the state after it must be the same.
function bothWays(s, to, { actor = "fighter", extra = null } = {}) {
  const run = (on) => {
    SHORTCUTS.on = on;
    try {
      const g = structuredClone(s), told = [];
      for (const t of to) {
        const r = apply(g, { type: "move", actor, to: t }, PAT);
        told.push(JSON.stringify(r.ok ? { ok: true, events: r.events } : { ok: false, error: r.error }), JSON.stringify(g));
        if (extra) extra(g, told);
      }
      return told;
    } finally { SHORTCUTS.on = true; }
  };
  const long = run(false), short = run(true);
  assert.equal(long.length, short.length);
  for (let i = 0; i < long.length; i++) assert.ok(long[i] === short[i], `leg ${i >> 1}: ${i % 2 ? "the state" : "the events"} differ with the shortcuts on`);
  return long.filter((_, i) => i % 2 === 0).map((x) => JSON.parse(x));
}
const moved = (replies) => replies.filter((r) => r.ok).flatMap((r) => r.events).filter((e) => e.type === "moved");

for (const grid of ["hex", "square"]) {
  test(`${grid}s: seeded walks of a column over open floor are the same with the shortcuts off`, () => {
    for (const seed of [1, 2, 3]) {
      const s = party(floorMap({ grid }), { grid, seed: 10 + seed });
      const replies = bothWays(s, legs(s, seed, 8));
      assert.ok(moved(replies).some((e) => e.id !== "fighter"), "the followers walked");
    }
  });

  test(`${grid}s: a Large follower, a Large leader, and a Huge one in the column`, () => {
    for (const sizes of [{ rogue: "large" }, { fighter: "large" }, { cleric: "huge", wizard: "large" }]) {
      const s = party(floorMap({ grid }), { grid, sizes, places: [[0, 0], [-2, 0], [-4, 0], [-6, 1]] });
      bothWays(s, legs(s, 7, 4));
    }
  });

  test(`${grid}s: the formations`, () => {
    for (const shape of ["pairs", "line", "wedge"]) {
      const s = party(floorMap({ grid }), { grid, shape });
      const replies = bothWays(s, legs(s, 5, 6));
      assert.ok(moved(replies).length > 6);
    }
  });

  test(`${grid}s: walls, a door shut and a door open, and a gap in the floor`, () => {
    const wall = (G, q, r, edge) => { const [a, b] = G.edgeSegment({ q, r }, edge); return { id: `w${q}_${r}_${edge}`, level: "ground", a, b, kind: "wall" }; };
    const walls = (G) => { const out = []; for (let r = -6; r <= 6; r++) if (r !== 2 && r !== -3) out.push(wall(G, 3, r, 0)); return out; };
    const objects = [{ id: "d1", def: "door-wooden", level: "ground", at: { q: 3, r: 2 }, edge: 0, state: "closed" }, { id: "d2", def: "door-wooden", level: "ground", at: { q: 3, r: -3 }, edge: 0, state: "open" }];
    const s = party(floorMap({ grid, walls, objects, hole: (q, r) => q === -5 && r > -3 && r < 3 }), { grid });
    const replies = bothWays(s, [...legs(s, 11, 7), { q: 6, r: 2 }, { q: 6, r: -3 }, { q: -4, r: 0 }]);
    assert.ok(moved(replies).length > 10);
    // the shut door is opened between the legs (a change of the map between walks)
    bothWays(s, legs(s, 12, 4), { extra: (g, told) => { if (told.length === 4) g.map.objects[0].state = "open"; } });
  });

  test(`${grid}s: stairs, ledges, a second level, and the heights a step is or is not`, () => {
    // a ramp up the middle in steps of 2.5 feet (stairs), a ledge of 5 feet, a plateau of 15
    const lift = (q, r) => (q >= 2 && q <= 5 ? (q - 1) * 2.5 : q > 5 ? (r > 3 ? 15 : 10) : r < -5 ? 5 : undefined);
    const s = party(floorMap({ grid, lift, levels: 2 }), { grid });
    const replies = bothWays(s, [...legs(s, 21, 8), { q: 7, r: 0 }, { q: 0, r: 0 }, { q: 8, r: 6 }, { q: -3, r: -7 }, { q: 1, r: 1 }]);
    assert.ok(moved(replies).length > 8);
  });

  test(`${grid}s: traps nobody found go off on the way (some of the party falls), and ones the party has found are kept off`, () => {
    for (const state of ["hidden", "found"]) {
      const spots = [[0, 1], [2, -2], [2, -3], [4, 1], [5, -1], [-1, 2], [3, 3], [6, 0]];
      const objects = spots.map(([q, r], i) => ({ id: `t${i}`, def: "pit-trap", level: "ground", at: { q, r }, state }));
      const s = party(floorMap({ grid, objects }), { grid });
      const replies = bothWays(s, legs(s, 31, 9));
      if (state === "hidden") assert.ok(replies.some((r) => r.ok && r.events.some((e) => e.type === "triggered" || e.type === "fell")), "something went off");
    }
  });

  test(`${grid}s: a creature the party does not know of, a Prone one and one that cannot move`, () => {
    const s = party(floorMap({ grid }), { grid, monsters: [[3, 0], [5, -2]] });
    s.entities.cleric.cond = { prone: true };
    s.entities.wizard.speed = 0;
    bothWays(s, legs(s, 41, 7));
  });

  test(`${grid}s: the rules of squares and heights that measure the keep-up, and the walk by the other diagonal rule`, () => {
    for (const settings of [{ diagonals: "alternate" }, { diagonals: "srd" }, { squareRange: "srd" }, { vertical: "sum" }, { vertical: "true" }]) {
      const s = party(floorMap({ grid, lift: (q) => (q > 1 ? (q % 3) * 2.5 : undefined) }), { grid });
      for (const [key, value] of Object.entries(settings)) { const r = apply(s, { type: "setting", key, value }, DM); if (!r.ok) s.settings[key] = value; }
      bothWays(s, legs(s, 51, 5));
    }
  });
}

test("the footing asked only as far as march asks is the footing for every place march asks of", () => {
  // For each front, each follower's size, each grid and measure, and ground with heights, walls and a gap in it: `footingOf` with the ceiling `march` gives it tells the same for every place that a follower there would
  // be within KEEP_UP of the front, as the footing with no ceiling does.
  let asked = 0, beyond = 0;
  for (const grid of ["hex", "square"]) for (const sizes of [{}, { rogue: "large" }, { fighter: "large", rogue: "large" }, { fighter: "huge", rogue: "huge" }, { fighter: "tiny", rogue: "gargantuan" }]) for (const lift of [() => undefined, (q, r) => ((q + 2 * r) % 5 === 0 ? 5 : (q % 3 === 0 ? 2.5 : undefined))]) {
    const wall = (G, q, r, edge) => { const [a, b] = G.edgeSegment({ q, r }, edge); return { id: `w${q}_${r}_${edge}`, level: "ground", a, b, kind: "wall" }; };
    const walls = (G) => [-2, -1, 0, 1, 2].map((r, i) => wall(G, 2, r, i % 2));
    const s = party(floorMap({ grid, lift, walls, hole: (q, r) => q === 1 && r === -2 }), { grid, sizes, places: [[0, 0], [-2, 0], [-4, 0], [-5, 1]] });
    if (grid === "square") for (const range of ["real", "srd"]) for (const diagonals of ["real", "alternate", "srd"]) {
      s.settings.squareRange = range; s.settings.diagonals = diagonals;
      check(s);
    } else check(s);
  }
  function check(s) {
    const front = s.entities.fighter, f = s.entities.rogue;
    for (const side of [front, f]) {
      const ceiling = footingCeiling(s, side), whole = footingOf(s, side), cut = footingOf(s, side, { ceiling, columns: columnCache() });
      for (let q = -10; q <= 14; q++) for (let r = -10; r <= 10; r++) for (const sf of surfaces(s.map, { q, r })) {
        const h = { q, r, z: sf.z };
        // `march` asks `withFront(h)` only where `apartAt(front, h as f)` is within KEEP_UP; the other creature of the pair too (the roles are swapped)
        const who = side === front ? f : front;
        if (apartAt(s, side, side.pos, who, h) > 2) { if (whole(h) !== cut(h)) beyond++; continue; }
        asked++;
        assert.equal(cut(h), whole(h), `${gridOf(s.map).kind}: a place at ${q},${r},${sf.z} ${side.id} (${side.size}) with ${who.id} (${who.size})`);
      }
    }
  }
  assert.ok(asked > 2000, `${asked} places asked`);
  assert.ok(beyond > 0, "the ceiling cuts places no one asks of");
});

test("the ceiling spares the search: the places reached are the same cost, and fewer", () => {
  const s = party(floorMap({ span: 14 }), {});
  const e = s.entities.fighter, whole = moveOptions(s, e, { footing: true }), cut = moveOptions(s, e, { footing: true, ceiling: footingCeiling(s, e) });
  assert.ok(cut.size < whole.size / 2, `${cut.size} of ${whole.size}`);
  for (const [k, v] of cut) assert.equal(v.cost, whole.get(k).cost, k);
  // a ceiling of nothing still says the creature can move at all (followingChain)
  assert.equal(moveOptions(s, e, { ceiling: 0 }).size, 1);
});

test("the columns of surfaces are kept only while the map is what it was", () => {
  const s = party(floorMap({ levels: 2, lift: (q) => (q > 2 ? 5 : undefined) }), {});
  const cache = columnCache(), h = { q: 1, r: 1 };
  const same = (map) => assert.deepEqual(cache(map)(h), surfaces(map, h));
  const map = s.map;
  same(map);
  assert.equal(cache(map)(h), cache(map)(h), "kept while it is the same");
  map.levels[0].tiles["1,1"] = { ...map.levels[0].tiles["1,1"], h: 2.5 };           // a tile is replaced (a tide, an overgrowth)
  same(map);
  assert.equal(cache(map)(h)[0].z, 2.5);
  map.levels[0].tiles["1,1"].h = 5;                                                   // a tile's height changes in place
  same(map);
  assert.equal(cache(map)(h)[0].z, 5);
  delete map.levels[0].tiles["1,1"];                                                  // a tile gone
  same(map);
  assert.equal(cache(map)(h).length, 1, "only the level above is left");
  map.levels[0].tiles["1,1"] = { t: "stone" };                                        // and back
  same(map);
  map.levels[1].z = 40;                                                               // a level moved
  same(map);
  map.levels.push({ id: "extra", name: "Extra", z: 3, tiles: { "1,1": { t: "stone" } } });   // a level added
  same(map);
  assert.equal(cache(map)(h).length, 3);
  map.levels.pop();
  same(map);
  const other = structuredClone(map);                                                 // another map altogether
  same(other);
});

test("a search that is handed the columns finds what one that is not finds, before and after the map changes", () => {
  const s = party(floorMap({ span: 6, lift: (q) => (q > 2 ? 2.5 : undefined) }), {});
  const e = s.entities.rogue, cache = columnCache();
  const show = (opts) => JSON.stringify([...moveOptions(s, e, opts)].map(([k, v]) => [k, v.cost, v.prev, v.canStop]));
  assert.equal(show({ columns: cache }), show({}));
  s.map.levels[0].tiles["1,0"] = { t: "grass", h: 5 };                                 // the floor rises under the way
  s.map.levels[0].tiles["2,0"] = { t: "water", depth: 10 };
  assert.equal(show({ columns: cache }), show({}));
  delete s.map.levels[0].tiles["0,1"];
  assert.equal(show({ columns: cache }), show({}));
});
