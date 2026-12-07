// Floors between a Gust of Wind's Line and a gas cloud (#1422, DEBT T190; docs/specs/rules-expansion.md, "Build note: floors between a Gust of Wind and a cloud (#1422)"). #1420 gave the Line a band of heights
// (10 feet up from its caster's feet) and compared it with the cloud's own heights, and nothing between them: a 20-foot Sphere centred on a loft 20 feet up reaches down to the ground (as zones.js `holds`
// measures it), so a Line on the ground under that loft dispersed it through the floor. Now the Line reaches the cloud only in a column they share where no floor or ceiling lies between the band's base and
// the height the cloud is laid out from. Every test goes through apply(); the first two fail on the base.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { areaSpan, holds, windBand } from "../src/zones.js";
import { surfaces } from "../src/space.js";
import { parse } from "../src/grid.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const LOFT = 20;

// Grass everywhere at 0 ft, and a stone loft 20 ft up over the columns q -4..14, r 4..12, with no tile at the columns named in `holes` (an opening in the floor). `rise`: the ground of the columns
// q 4..12, r -12..-6 stands 5 feet higher (one level, one surface in each column: a rise, with nothing under it).
function field({ holes = [], rise = false } = {}) {
  const g = {}, up = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) g[`${q},${r}`] = rise && q >= 4 && q <= 12 && r >= -12 && r <= -6 ? { t: "grass", h: 5 } : { t: "grass" };
  for (let q = -4; q <= 14; q++) for (let r = 4; r <= 12; r++) if (!holes.includes(`${q},${r}`)) up[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: g }, { id: "loft", name: "Loft", z: LOFT, tiles: up }] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The wizard at `at` holds Gust of Wind; the cleric and the fighter the clouds. A goblin far away keeps the fight going.
function yard(at, opts) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(opts) }, DM));
  s.settings.autoEngage = false;
  const slots = () => ({ slots: { 1: 9, 2: 9, 3: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.wizard, { pos: { ...at }, ...slots() });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 14, z: 0 }, ...slots() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 14, z: 0 }, ...slots() });
  s.entities.wizard.spells.push("gust-of-wind");
  s.entities.wizard.abil.con = 50;                      // it shrugs off a Stinking Cloud's save, so it can cast inside one
  for (const id of ["cleric", "fighter"]) (s.entities[id].spells ??= []).push("fog-cloud", "stinking-cloud");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  return s;
}
const SLOT = { "fog-cloud": 1, "stinking-cloud": 3 };
function cloud(s, spell, at, who = "cleric") {
  turnOf(s, who);
  ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  const fx = effectsOf(s).find((x) => x.spell === spell && x.source === who);
  assert.ok(fx, `${spell} lasts`);
  assert.equal(fx.terrain.origin.z, at.z, "centred at the height named");
  return fx;
}
// The wizard casts the Line toward the next space east of it, at its own height.
const gust = (s) => { turnOf(s, "wizard"); const p = s.entities.wizard.pos; return ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex: { q: p.q + 1, r: p.r, z: p.z } }, DM)); };
const line = (s) => effectsOf(s).find((x) => x.spell === "gust-of-wind");
const lasts = (s, fx) => effectsOf(s).includes(fx);
const shared = (s, fx) => fx.terrain.hexes.filter((k) => line(s).zone.hexes.includes(k));
const ends = (events, fx) => events.filter((e) => e.type === "effectEnd" && e.fx === fx.id);
const floors = (s, k) => surfaces(s.map, parse(k)).slice(1).map((sf) => sf.z);      // the surfaces of a column above its ground
// The two meet by #1420's rule, floors aside: columns in common, and the band touches or overlaps the cloud's heights.
function meets(s, fx) {
  const b = windBand(line(s)), c = areaSpan(s, fx);
  assert.ok(shared(s, fx).length > 0, "the cloud and the Line share columns");
  assert.ok(b[0] <= c[1] && c[0] <= b[1], `the band ${b} and the cloud's heights ${c} overlap`);
}

test("the loft case: a cloud centred on a loft 20 feet up is not dispersed by a Line on the ground under that floor, though its Sphere reaches the ground", () => {
  const s = yard({ q: -2, r: 8, z: 0 });                               // on the ground, under the loft, west of the cloud's columns
  const up = cloud(s, "fog-cloud", { q: 8, r: 8, z: LOFT });           // a Sphere of 20 feet about the loft's floor: -2.5 to 42.5 ft
  assert.deepEqual(areaSpan(s, up), [-2.5, 42.5]);
  const r = gust(s);
  assert.deepEqual(line(s).line.band, { base: 0, height: 10 });
  meets(s, up);
  assert.ok(shared(s, up).every((k) => floors(s, k).includes(LOFT)), "the loft's floor is over every column they share");
  assert.ok(!up.terrain.hexes.includes("-2,8"), "the caster is not in the cloud's columns");
  assert.ok(lasts(s, up), "the floor is between them: the cloud is left");
  assert.equal(ends(r.events, up).length, 0);
  assert.ok(!r.events.some((e) => e.type === "manual" && e.text.includes("Fog Cloud")), "and the cloud is handed to no one: it is the rule");
  // The Line laid out again under it (the caster steps east, still outside the cloud's columns) leaves it too.
  turnOf(s, "wizard");
  const m = ok(apply(s, { type: "move", actor: "wizard", to: { q: -1, r: 8 } }, DM));
  assert.ok(m.events.some((e) => e.type === "zoneMoved"), "the Line went with its caster");
  meets(s, up);
  assert.ok(lasts(s, up));
});

test("the other way up: a cloud on the ground under the loft is not dispersed by a Line on the loft over it", () => {
  const s = yard({ q: -2, r: 8, z: LOFT });                            // on the loft
  const down = cloud(s, "fog-cloud", { q: 8, r: 8, z: 0 });            // -22.5 to 22.5 ft: up past the loft's floor
  const r = gust(s);
  assert.deepEqual(line(s).line.band, { base: LOFT, height: 10 });
  meets(s, down);
  assert.ok(lasts(s, down), "the floor the Line's caster stands on is between them");
  assert.equal(ends(r.events, down).length, 0);
});

test("open air: the same heights with no floor between are dispersed as before, and so is a cloud under the same ceiling as the Line", () => {
  const s = yard({ q: 0, r: 0, z: 0 });                                // in the open, south of the loft
  const up = cloud(s, "fog-cloud", { q: 8, r: 0, z: LOFT });           // centred 20 feet up in the air: -2.5 to 42.5 ft, as the cloud on the loft
  const r = gust(s);
  meets(s, up);
  assert.ok(shared(s, up).every((k) => floors(s, k).length === 0), "no floor in the columns they share");
  assert.ok(!lasts(s, up), "dispersed");
  assert.equal(ends(r.events, up)[0].why, "Gust of Wind dispersed it");
  // Both under the loft: the floor is over the two of them, between nothing.
  const t = yard({ q: -2, r: 8, z: 0 });
  const under = cloud(t, "stinking-cloud", { q: 8, r: 8, z: 0 }, "fighter");
  const rt = gust(t);
  meets(t, under);
  assert.ok(shared(t, under).every((k) => floors(t, k).includes(LOFT)));
  assert.ok(!lasts(t, under), "a ceiling over both stops nothing");
  assert.equal(ends(rt.events, under).length, 1);
});

test("an opening: a cloud on the loft that reaches down through a hole in the floor, into a column of the Line, is dispersed", () => {
  const s = yard({ q: -2, r: 8, z: 0 }, { holes: ["6,8"] });           // one tile of the loft is missing, over the Line
  const up = cloud(s, "fog-cloud", { q: 8, r: 8, z: LOFT });
  const r = gust(s);
  meets(s, up);
  const open = shared(s, up).filter((k) => !floors(s, k).includes(LOFT));
  assert.deepEqual(open, ["6,8"], "one column they share has no floor between");
  assert.ok(!lasts(s, up), "reached there, the cloud ends whole");
  assert.equal(ends(r.events, up)[0].why, "Gust of Wind dispersed it");
});

test("past the loft's edge: a cloud centred on the loft's edge spreads over open ground, and a Line there on the ground reaches it", () => {
  const s = yard({ q: 0, r: 2, z: 0 });                                // in the open, two rows south of the loft's edge (r 4)
  const up = cloud(s, "fog-cloud", { q: 8, r: 4, z: LOFT });           // on the edge row: its columns r 0..3 are off the loft
  const r = gust(s);
  meets(s, up);
  assert.ok(shared(s, up).some((k) => floors(s, k).length === 0), "a column they share is off the loft");
  assert.ok(!lasts(s, up));
  assert.equal(ends(r.events, up).length, 1);
});

test("a rise in the ground is no floor: a cloud on ground 5 feet higher than the caster's is dispersed as before", () => {
  const s = yard({ q: 0, r: -8, z: 0 }, { rise: true });
  const hill = cloud(s, "fog-cloud", { q: 8, r: -8, z: 5 });           // centred on the rise
  const r = gust(s);
  meets(s, hill);
  assert.ok(shared(s, hill).some((k) => surfaces(s.map, parse(k))[0].z === 5), "columns they share stand 5 feet higher");
  assert.ok(shared(s, hill).every((k) => floors(s, k).length === 0), "with one surface each: the ground");
  assert.ok(!lasts(s, hill), "dispersed");
  assert.equal(ends(r.events, hill).length, 1);
});

// Changed by #1433 (DEBT T191): #1422 kept the ruling of #1420 across a floor ("a cloud whose columns hold the caster is dispersed", `holds` putting the caster in the cloud under its floor). `holds` judges floors now, so
// the caster under the cloud's floor is not in it, and the exception (`bandReaches` reading `fx.line.at`) is gone: the cloud on the loft is left, as it is by a Line in any other column under the same floor.
test("the ruling of #1420 across a floor, as #1433 reads it: a caster on the ground under a cloud on the loft, in the cloud's own columns, is not in it, and its Gust leaves it", () => {
  const s = yard({ q: 6, r: 8, z: 0 });                                // on the ground under the loft, in the columns of the cloud up on it
  const up = cloud(s, "stinking-cloud", { q: 8, r: 8, z: LOFT }, "fighter");
  assert.ok(!holds(s, up, s.entities.wizard), "the cloud on the loft does not hold the caster under its floor");
  const r = gust(s);
  meets(s, up);
  assert.ok(shared(s, up).every((k) => floors(s, k).includes(LOFT)), "the floor is over every column they share");
  assert.ok(lasts(s, up), "the Line does not reach through the floor");
  assert.equal(ends(r.events, up).length, 0);
});
