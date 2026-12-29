// A lasting area stops at a floor (#1433, DEBT T191; docs/specs/rules-expansion.md, "Build note: a lasting area stops at a floor"). zones.js `holds` put a creature in a zone by its columns and its height from the zone's
// origin and looked at nothing between, so a creature on the ground under a loft was in a 20-foot Sphere centred on that loft. Now a creature is in a lasting area only if no floor lies between it and the area's
// point of origin (space.js `floorBetween`, the test a spell's line of effect makes). The clouds and the beam are cast through apply(); the Emanation is laid by hand, as zone-levels.test.js does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf, startEffect } from "../src/durations.js";
import { holds } from "../src/zones.js";
import { floorBetween } from "../src/space.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const LOFT = 20;

// Grass at 0 ft everywhere except the columns named in `bare`; a stone loft 20 ft up over q -4..14, r 4..12, with no tile at the columns named in `holes`; a balcony 20 ft up over the columns q 18..19, r 0, which
// have NO tile under them (a column whose only tile is the balcony); `rise`: the ground of q 4..12, r -12..-6 stands 5 feet higher.
function field({ holes = [], rise = false } = {}) {
  const g = {}, up = {}, bal = { "18,0": { t: "stone" }, "19,0": { t: "stone" } };
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) if (!bal[`${q},${r}`]) g[`${q},${r}`] = rise && q >= 4 && q <= 12 && r >= -12 && r <= -6 ? { t: "grass", h: 5 } : { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) if (!holes.includes(`${q},${r}`)) up[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: g }, { id: "loft", name: "Loft", z: LOFT, tiles: up }, { id: "bal", name: "Balcony", z: LOFT, tiles: bal }] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The cleric casts; the fighter, the wizard and the rogue stand about. A goblin far away keeps the fight going.
function yard(opts) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(opts) }, DM));
  s.settings.autoEngage = false;
  const slots = () => ({ slots: { 1: 9, 2: 9, 3: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.wizard, { pos: { q: -10, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.rogue, { pos: { q: -12, r: 14, z: 0 }, ...slots() });
  for (const id of ["cleric", "wizard"]) s.entities[id].spells.push("stinking-cloud", "moonbeam");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  return s;
}
const SLOT = { "stinking-cloud": 3, moonbeam: 2 };
function cast(s, spell, at, who = "cleric") {
  turnOf(s, who);
  s.entities[who].pos = { q: at.q - 8, r: at.r, z: 0 };                    // 8 hexes west on the ground: in range, outside the area
  ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  const fx = effectsOf(s).find((x) => x.spell === spell && x.source === who);
  assert.ok(fx, `${spell} lasts`);
  return fx;
}
const put = (s, id, pos) => { s.entities[id].pos = { ...pos }; return s.entities[id]; };
const zoneOf = (fx) => ({ ...fx, zone: fx.zone ?? { ...fx.terrain, spare: [], on: [] } });

test("space.js floorBetween is the floor test line of effect makes: over the lower's head, at or below the higher, a balcony column counts, a rise at the foot does not", () => {
  const map = field();
  assert.ok(floorBetween(map, { q: 8, r: 8, z: 0 }, { q: 8, r: 8, z: LOFT }), "ground under a loft, and on it");
  assert.ok(floorBetween(map, { q: 8, r: 8, z: LOFT }, { q: 8, r: 8, z: 0 }), "either way round");
  assert.ok(!floorBetween(map, { q: 8, r: 8, z: LOFT }, { q: 9, r: 8, z: LOFT }), "two spots on the loft");
  assert.ok(!floorBetween(map, { q: 8, r: 0, z: 0 }, { q: 8, r: 0, z: 10 }), "open air");
  assert.ok(floorBetween(map, { q: 18, r: 0, z: 0 }, { q: 18, r: 0, z: LOFT }), "a column whose only tile is a balcony: a floor over a height under it");
});

test("a creature on the ground under a loft is not in a Stinking Cloud centred on the loft; one on the loft is", () => {
  const s = yard();
  const fx = cast(s, "stinking-cloud", { q: 8, r: 8, z: LOFT });
  const under = put(s, "fighter", { q: 8, r: 8, z: 0 }), on = put(s, "wizard", { q: 9, r: 8, z: LOFT });
  assert.ok(fx.terrain.hexes.includes("8,8") && fx.terrain.hexes.includes("9,8"), "the cloud covers both columns");
  assert.ok(holds(s, zoneOf(fx), on), "on the loft, in the cloud");
  assert.ok(!holds(s, zoneOf(fx), under), "on the ground under it, though the Sphere reaches down to -2.5 feet: a floor is between");
  const beside = put(s, "rogue", { q: 3, r: 8, z: 0 });
  assert.ok(!fx.terrain.hexes.includes("3,8"), "premise: the edge of the loft is outside the cloud's columns");
  assert.ok(!holds(s, zoneOf(fx), beside));
});

test("the same column with no floor: a Stinking Cloud on open ground holds a creature on the ground and one flying over it; under a hole in the loft's floor too", () => {
  const s = yard({ holes: ["8,8"] });
  const open = cast(s, "stinking-cloud", { q: 8, r: -4, z: 0 });
  const a = put(s, "fighter", { q: 8, r: -4, z: 0 }), b = put(s, "wizard", { q: 8, r: -4, z: 15 });
  assert.ok(holds(s, zoneOf(open), a) && holds(s, zoneOf(open), b), "no floor: held");
  s.entities.wizard.saveBonus = { ...(s.entities.wizard.saveBonus ?? {}), con: 40 };      // it stands in the first cloud as its turn starts: since #2295 a failure would bar its cast
  const hole = cast(s, "stinking-cloud", { q: 8, r: 8, z: LOFT }, "wizard");
  put(s, "rogue", { q: 8, r: 8, z: 0 });
  assert.ok(holds(s, zoneOf(hole), s.entities.rogue), "the column of the cloud's centre has no floor: the creature under it is in the Sphere");
  assert.ok(!holds(s, zoneOf(hole), put(s, "rogue", { q: 9, r: 8, z: 0 })), "the next column has one: not");
});

test("through apply: at the start of its turn a creature under the cloud's loft is not made to save; one on the loft is", () => {
  const s = yard();
  cast(s, "stinking-cloud", { q: 8, r: 8, z: LOFT });
  put(s, "fighter", { q: 8, r: 8, z: 0 });
  put(s, "rogue", { q: 8, r: 9, z: LOFT });
  const saved = new Set();
  for (let i = 0; i < 16; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    for (const e of r.events) if (e.type === "save") saved.add(e.id);
  }
  assert.ok(saved.has("rogue"), `on the loft: the cloud's own (saw ${[...saved]})`);
  assert.ok(!saved.has("fighter"), "under the loft: the floor is between");
});

test("a Moonbeam's cylinder stops at a floor: a creature on the loft over its origin is not in the beam, one flying at that height over open ground is", () => {
  const s = yard();
  const fx = cast(s, "moonbeam", { q: 8, r: 8, z: 0 });
  assert.equal(fx.zone.area.shape, "cylinder");
  assert.ok(fx.zone.hexes.includes("8,8"));
  const on = put(s, "fighter", { q: 8, r: 8, z: LOFT });
  assert.ok(!holds(s, fx, on), "20 feet up in a 40-foot cylinder, but over a floor");
  const open = cast(s, "moonbeam", { q: 8, r: -4, z: 0 }, "wizard");
  const fly = put(s, "fighter", { q: 8, r: -4, z: LOFT });
  assert.ok(holds(s, open, fly), "the same height over ground with no loft: in the beam");
});

test("an Emanation from a creature on a balcony: a creature under the balcony is not in it, one beside it and one on the balcony are", () => {
  const s = yard();
  const mk = (id, pos) => put(s, id, pos);
  const cleric = mk("cleric", { q: 18, r: 0, z: LOFT });                    // a column whose only tile is the balcony
  const fx = startEffect(s, { name: "Spirit Guardians", spell: "spirit-guardians", source: "cleric", conc: true, duration: "1 minute", level: 3 });
  fx.zone = { area: { shape: "emanation", size: 30 }, on: ["enter", "turnEnd"], follows: "cleric", spare: [], steps: [], src: { name: "Spirit Guardians" }, last: {} };
  const under = mk("fighter", { q: 18, r: 0, z: 0 });                        // flying beneath the balcony, in its own column
  const near = mk("wizard", { q: 16, r: 0, z: 0 });                          // on the ground, beside it: 2 hexes and 20 feet away
  const on = mk("rogue", { q: 19, r: 0, z: LOFT });
  assert.ok(holds(s, fx, on), "on the balcony");
  assert.ok(holds(s, fx, near), "on the ground beside it: nothing is over its head");
  assert.ok(!holds(s, fx, under), "under the balcony: the balcony floors the column, though no ground does");
  assert.ok(holds(s, fx, { ...under, pos: { q: 18, r: 0, z: LOFT } }), "the same column at the balcony's own height");
});

test("a creature on the loft over a Sphere's origin on the ground under it, both ways round, and an Emanation under the loft", () => {
  const s = yard();
  const sph = cast(s, "stinking-cloud", { q: 8, r: 8, z: 0 });
  assert.ok(!holds(s, zoneOf(sph), put(s, "fighter", { q: 8, r: 8, z: LOFT })), "a cloud under the floor does not reach up through it");
  assert.ok(holds(s, zoneOf(sph), put(s, "wizard", { q: 8, r: 8, z: 0 })));
  const fx = startEffect(s, { name: "Spirit Guardians", spell: "spirit-guardians", source: "cleric", conc: true, duration: "1 minute", level: 3 });
  fx.zone = { area: { shape: "emanation", size: 15 }, on: [], follows: "rogue", spare: [], steps: [], src: { name: "x" }, last: {} };
  put(s, "rogue", { q: 8, r: 6, z: 0 });
  assert.ok(holds(s, fx, put(s, "cleric", { q: 8, r: 8, z: 0 })), "on the ground beside it, under the loft with it");
  put(s, "rogue", { q: 8, r: 8, z: LOFT });
  assert.ok(!holds(s, fx, s.entities.cleric), "under the loft that its creature stands on");
});

test("a rise in the ground is no floor: a Sphere laid out at 0 on ground 5 feet higher still holds a creature standing on the rise", () => {
  const s = yard({ rise: true });
  const fx = cast(s, "stinking-cloud", { q: 8, r: -8, z: 0 });                  // centred at 0 ft over a column whose ground is at 5
  assert.ok(holds(s, zoneOf(fx), put(s, "fighter", { q: 8, r: -8, z: 5 })), "a creature on the rise: the origin is taken as on it");
});

test("a flyer under a balcony is not in a Sphere whose origin is on it: only the origin is settled, not the creature", () => {
  const s = yard();
  const fx = cast(s, "stinking-cloud", { q: 18, r: 0, z: LOFT });                  // a column whose only tile is the balcony
  assert.ok(fx.terrain.hexes.includes("18,0"));
  for (const z of [0, 15, 17, 19]) assert.ok(!holds(s, zoneOf(fx), put(s, "fighter", { q: 18, r: 0, z })), `a flyer at ${z} ft under the balcony`);
  assert.ok(holds(s, zoneOf(fx), put(s, "fighter", { q: 18, r: 0, z: LOFT })), "on the balcony");
});
