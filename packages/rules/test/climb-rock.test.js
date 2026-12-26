// Nobody climbs through rock or a floor (#2204). A climb goes up its own column, then across; from below ground onto a ground or roof level the map does not say whether what lies between is air or rock, so it is
// rock unless a stair, a sunk tile or an open trapdoor or pit opened it. One function says it (walls.js `climbable`), which every way the engine lays out asks (`moveOptions`).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { apply, moveOptions } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { surfaces, STEP_MAX, HEADROOM } from "../src/space.js";
import { barriers, climbable } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = (cells, h = {}) => Object.fromEntries(cells.map(([q, r]) => [`${q},${r}`, h[`${q},${r}`] === undefined ? { t: "stone" } : { t: "stone", h: h[`${q},${r}`] }]));
const row = (from, to, r) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, r]);

// An invented map: a yard at 0 (q -4..0), a cellar 30 feet down (q -2..4) that reaches out past the yard, and a loft 20 feet up over the yard's west end.
function yard({ ground = {}, cellar = {}, objects = [] } = {}) {
  const g = [...row(-4, 0, 0), ...row(-4, 0, 1)], c = [...row(-2, 4, 0), ...row(-2, 4, 1)];
  return newMap({ id: "yard", name: "The yard", starts: [{ q: -3, r: 0 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles(g, ground) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(c, cellar) }, { id: "loft", name: "Loft", z: 20, tiles: tiles([[-4, 0]]) }], objects });
}
function on(map) {
  const s = newGame(3);
  for (const [id, e] of Object.entries(s.entities)) if (e.side !== "party") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  return s;
}
// May the fighter, at `from`, get to `to`?
const reaches = (map, from, to) => {
  const s = on(map), e = s.entities.fighter;
  for (const x of Object.values(s.entities)) if (x !== e) x.pos = { q: -4, r: 1, z: 0 };
  e.pos = { ...from };
  return [...moveOptions(s, e).values()].some((v) => v.h.q === to.q && v.h.r === to.r && (v.h.z ?? 0) === to.z);
};
const at = (q, r, z) => ({ q, r, z });

test("from a cellar nobody climbs through the rock onto the yard beside it, and nobody climbs down through it", () => {
  assert.equal(reaches(yard(), at(1, 0, -30), at(0, 0, 0)), false, "up: nothing is drawn over the column, and that is rock");
  assert.equal(reaches(yard(), at(0, 0, 0), at(1, 0, -30)), false, "down: the same way back");
  assert.equal(reaches(yard(), at(-1, 0, -30), at(-1, 0, 0)), false, "under the yard's floor");
  const s = on(yard()), e = s.entities.fighter;
  e.pos = at(1, 0, -30);
  assert.ok([...moveOptions(s, e).values()].every((v) => v.h.z === -30), "no way from the cellar leads to another height");
  const r = apply(s, { type: "move", actor: "fighter", to: at(0, 0, 0) }, DM);
  assert.equal(r.ok, false);
  assert.equal(r.error, "Can't get there. There is no way up to that level.");
  assert.deepEqual(s.entities.fighter.pos, at(1, 0, -30), "and nothing changed");
});

test("a stair or ramp, and a tile sunk below its floor, open the way from below ground", () => {
  assert.equal(reaches(yard({ cellar: { "1,0": 20 } }), at(1, 0, -10), at(0, 0, 0)), true, "from a stair that rises to it");
  assert.equal(reaches(yard({ cellar: { "1,0": 20 } }), at(0, 0, 0), at(1, 0, -10)), true, "and down to it");
  assert.equal(reaches(yard({ ground: { "0,0": -10 } }), at(1, 0, -30), at(0, 0, -10)), true, "to a pit or ditch dug in the ground above");
});

test("faces within one level, and between levels at or above ground, are climbed as before", () => {
  assert.equal(reaches(yard({ ground: { "-1,0": 15 } }), at(-2, 0, 0), at(-1, 0, 15)), true, "a cliff outdoors");
  assert.equal(reaches(yard({ ground: { "-1,0": -15 } }), at(-2, 0, 0), at(-1, 0, -15)), true, "a ditch outdoors");
  assert.equal(reaches(yard({ cellar: { "2,0": 10 } }), at(1, 0, -30), at(2, 0, -20)), true, "a shelf in the cellar");
  assert.equal(reaches(yard(), at(-3, 0, 0), at(-4, 0, 20)), true, "from the ground to the loft");
  assert.equal(reaches(yard(), at(-4, 0, 20), at(-3, 0, 0)), true, "and down from it");
});

test("an open trapdoor, or a pit's open lid over a room, is no floor; shut, it is one", () => {
  const hatch = (state) => yard({ objects: [{ id: "hatch", def: "trapdoor", level: "ground", at: { q: -1, r: 0 }, state }] });
  assert.equal(reaches(hatch("closed"), at(-1, 0, -30), at(-2, 0, 0)), false);
  assert.equal(reaches(hatch("open"), at(-1, 0, -30), at(-2, 0, 0)), true, "up through the hatch over its head");
  assert.equal(reaches(hatch("open"), at(-2, 0, 0), at(-1, 0, -30)), true, "and down through it");
  const at0 = yard({ objects: [{ id: "hatch", def: "trapdoor", level: "ground", at: { q: 0, r: 0 }, state: "open" }] });
  assert.equal(reaches(at0, at(1, 0, -30), at(0, 0, 0)), true, "up to a hatch beside it");
  const lid = (state) => yard({ objects: [{ id: "lid", def: "hidden-pit", level: "ground", at: { q: -1, r: 0 }, state, fall: 30 }] });
  assert.equal(reaches(lid("open"), at(-1, 0, -30), at(-2, 0, 0)), true);
  assert.equal(reaches(lid("open"), at(-2, 0, 0), at(-1, 0, -30)), false, "a pit is climbed out of, not down into");
  assert.equal(reaches(lid("found"), at(-1, 0, -30), at(-2, 0, 0)), false, "a spotted lid is shut");
});

test("a party walk keeps to the cellar: nobody takes the yard above as a short cut", () => {
  // A U-shaped passage round a block of rock, the yard over the middle and east of it.
  const passage = [...row(1, 30, 0), [30, 1], ...row(1, 30, 2)], over = [...row(-2, 0, 0), ...row(-2, 0, 1), ...row(-2, 0, 2)];
  const s = on(newMap({ id: "u", name: "The passage", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles(over) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(passage) }] }));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = at(1 + i, 0, -30); });
  s.entities.fighter.pos = at(4, 0, -30); s.entities.wizard.pos = at(1, 0, -30);
  ok(apply(s, { type: "partyFollow", leader: "fighter", shape: "column" }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: at(1, 2, -30) }, DM));
  for (const ev of r.events) if (ev.type === "moved") assert.ok(ev.path.every((p) => p.z === -30), `${ev.id} left the cellar: ${JSON.stringify(ev.path)}`);
  for (const e of Object.values(s.entities)) assert.equal(e.pos.z, -30, `${e.id} is in the cellar`);
});

test("a Large creature that straddles a hole over a cellar moves without a fault", () => {
  const all = [-2, -1, 0, 1, 2, 3].flatMap((r) => row(-4, 4, r));
  const s = on(newMap({ id: "gap", name: "The gap", starts: [{ q: -3, r: 0 }], levels: [
    { id: "ground", name: "Ground", z: 0, tiles: tiles(all.filter(([q, r]) => !(r === 0 && (q === 0 || q === 1)))) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(all) }] }));
  const ogre = ok(apply(s, { type: "spawn", monster: "ogre", at: at(-2, 0, 0), name: "Ogre" }, DM)).events[0].id;
  ok(apply(s, { type: "place", actor: ogre, to: at(0, 0, 0) }, DM));
  assert.doesNotThrow(() => moveOptions(s, s.entities[ogre]));
  assert.ok([...moveOptions(s, s.entities[ogre]).values()].every((v) => v.h.z === 0), "and it does not climb down through the rock");
  const to = [...moveOptions(s, s.entities[ogre]).values()].find((v) => v.canStop).h;
  ok(apply(s, { type: "move", actor: ogre, to: { q: to.q, r: to.r, z: to.z ?? 0 } }, DM));
});

// ---------- the maps that ship ----------
const dir = new URL("../src/content/maps/", import.meta.url), mill = new URL("../../../examples/adventures/flooded-mill/maps/", import.meta.url);
const shipped = async () => [
  ...await Promise.all(readdirSync(dir).filter((f) => f !== "index.js").map(async (f) => [f, (await import(new URL(f, dir))).default])),
  ...readdirSync(mill).map((f) => [f, JSON.parse(readFileSync(new URL(f, mill), "utf8"))]),
  ["valley", newGame(3).map], ["square valley", newGame(3, { grid: "square" }).map],
];

test("every face the starter maps, the ready maps and the Flooded Mill let a creature climb, they still do", async () => {
  let seen = 0;
  for (const [name, map] of await shipped()) {
    const G = gridOf(map), B = barriers(map);
    for (const level of map.levels) for (const k of Object.keys(level.tiles)) {
      const [q, r] = k.split(",").map(Number), from = { q, r }, column = surfaces(map, from), low = column.find((x) => x.level === level);
      for (const n of G.neighbors(from)) for (const high of surfaces(map, n)) {
        if (high.z - low.z <= STEP_MAX || column.some((x) => x.z > low.z && x.z < high.z + HEADROOM) || B.blocked(high.level.id, from, n)) continue;
        seen++;
        assert.ok(climbable(map, B, from, low, n, high, column), `${name}: ${k} at ${low.z} up to ${n.q},${n.r} at ${high.z}`);
      }
    }
  }
  assert.ok(seen > 0);
});

test("every stair and ladder between the floors of those maps is still a way, up and down", async () => {
  let floors = 0;
  for (const [name, map] of await shipped()) {
    if (map.levels.length < 2) continue;
    const s = on(structuredClone(map)), e = s.entities.fighter;
    for (const x of Object.values(s.entities)) if (x !== e) delete s.entities[x.id];
    for (const o of s.map.objects) if (o.state === "closed" || o.state === "locked") o.state = "open";          // the doors stand open
    s.map.objects = s.map.objects.filter((o) => !/trap|pit/.test(o.def));
    // Walk from the lowest level's cells and from the ground: each must reach the other.
    const spot = (l) => { for (const [k, t] of Object.entries(l.tiles)) { const [q, r] = k.split(",").map(Number); e.pos = { q, r, z: l.z + (t.h ?? 0) }; if ((t.h ?? 0) === 0 && moveOptions(s, e).size > 20) return { ...e.pos }; } return null; };
    const spots = map.levels.map((l) => [l, spot(s.map.levels.find((x) => x.id === l.id))]);
    for (const [l, from] of spots) for (const [other] of spots) {
      if (other.id === l.id) continue;
      e.pos = { ...from };
      const there = [...moveOptions(s, e).values()].some((v) => v.h.z === other.z);
      assert.ok(there, `${name}: from ${l.id} to ${other.id}`);
      floors++;
    }
  }
  assert.ok(floors >= 6, `the keep, the tavern and the mill: ${floors}`);
});
