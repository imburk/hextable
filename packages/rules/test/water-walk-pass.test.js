// (copied helpers) Swimming, stage E1 of docs/specs/fly-swim-control.md (#836): a water tile has a depth, a position between its bed and its surface is in the water,
// the water holds a creature up, and a creature swims through it at the SRD's cost: 5 feet a step from a Swim Speed, 10 from the walking Speed without one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { plunge } from "../src/engine/world.js";
import { newGame } from "../src/scenario.js";
import { lintMap, migrateMap, newMap, MAP_FORMAT } from "../src/map.js";
import { WATER_DEPTH } from "../src/content/terrain.js";
import { ground, inWater, submerged, under, waterAt } from "../src/space.js";
import { aiStep } from "../src/ai.js";
import { CONTENT } from "../src/content/index.js";
import { migrate as migrateGame } from "../src/migrate.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "it was refused"); if (re) assert.match(r.error, re); return r; };
const stand = (id, pos) => (s) => { s.entities[id].pos = { ...pos }; };

// The valley with its creatures gone but the fighter, grass all over, and a pool of water from q = 1 to q = 4 (r from -4 to 4), the fighter at 0,0 on its shore.
// `foe`: a goblin far off, so that a fight started here goes on.
// `swim`: a Swim Speed for the fighter (0: it has none). Squares: the square valley.
function pool({ grid = "hex", depth = 20, swim = 0, walk = 30, foe = false, wizard = false } = {}) {
  const s = newGame(7, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (id !== "fighter" && !(wizard && id === "wizard")) delete s.entities[id];
  const tiles = s.map.levels[0].tiles;
  for (const t of Object.values(tiles)) { t.t = "grass"; delete t.depth; }
  for (let q = 1; q <= 4; q++) for (let r = -4; r <= 4; r++) if (tiles[`${q},${r}`]) tiles[`${q},${r}`] = { t: "water", ...(depth ? { depth } : {}) };
  s.settings.autoEngage = false;
  if (foe) { const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id; Object.assign(s.entities[id], { hp: 500, maxHp: 500 }); }
  if (wizard) { Object.assign(s.entities.wizard, { pos: { q: -3, r: 0, z: 0 }, hp: 500, maxHp: 500, slots: { 3: 3 }, slotsMax: { 3: 3 } }); s.entities.wizard.spells.push("water-walk"); }
  Object.assign(s.entities.fighter, { pos: { q: 0, r: 0, z: 0 }, hp: 500, maxHp: 500, speed: walk, ...(swim ? { speeds: { swim } } : {}) });
  return s;
}
const reach = (s, id = "fighter") => moveOptions(s, s.entities[id]);
const at = (r, q, z = 0, rr = 0) => [...r.values()].find((v) => v.h.q === q && v.h.r === rr && (v.h.z ?? 0) === z);
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const squares = { grid: "square" };


const walker = (opts = {}) => {
  const s = pool({ depth: 20, wizard: true, foe: true, ...opts });
  ok(apply(s, { type: "cast", actor: "wizard", spell: "water-walk", targets: ["fighter"], slot: 3 }, DM));
  return s;
};
const pos = (s) => s.entities.fighter.pos;
const go = (s, q, z) => apply(s, { type: "move", actor: "fighter", to: { q, r: 0, z } }, DM);
const bonus = (s) => s.encounter.budget.bonus;

test("Water Walk, out of a fight: going under and coming up cost no budget (none is counted)", () => {
  const s = walker();
  ok(go(s, 2, -5));
  assert.deepEqual(pos(s), { q: 2, r: 0, z: -5 });
  assert.ok(submerged(s, s.entities.fighter));
  ok(go(s, 2, 0));
  assert.deepEqual(pos(s), { q: 2, r: 0, z: 0 });
});

test("Water Walk: going under spends the Bonus Action, and is refused without one (nothing moves)", () => {
  const s = walker();
  fight(s); turnOf(s, "fighter");
  const b = bonus(s);
  assert.ok(b >= 1);
  ok(go(s, 2, 0));
  assert.equal(bonus(s), b, "walking on the surface is free of it");
  ok(go(s, 2, -5));
  assert.equal(bonus(s), b - 1);
  assert.equal(pos(s).z, -5);
  // Used: no second pass.
  const t = walker();
  fight(t); turnOf(t, "fighter");
  t.encounter.budget.bonus = 0;
  const before = JSON.stringify(t.entities.fighter.pos), mv = t.encounter.budget.move;
  no(go(t, 2, -5), /Bonus Action/);
  assert.equal(JSON.stringify(t.entities.fighter.pos), before);
  assert.equal(t.encounter.budget.move, mv, "no movement spent");
});

test("Water Walk: coming back up to the surface spends the Bonus Action; swimming along below does not", () => {
  const s = walker();
  fight(s); turnOf(s, "fighter");
  s.entities.fighter.pos = { q: 2, r: 0, z: -10 };
  const b = bonus(s);
  ok(go(s, 3, -10));
  assert.equal(bonus(s), b, "along under the water costs no Bonus Action");
  ok(go(s, 3, 0));
  assert.deepEqual(pos(s), { q: 3, r: 0, z: 0 });
  assert.equal(bonus(s), b - 1, "one pass: up to the surface");
  s.encounter.budget.bonus = 0; s.encounter.budget.move = 30;
  s.entities.fighter.pos = { q: 3, r: 0, z: -5 };
  no(go(s, 3, 0), /Bonus Action/);
  assert.equal(pos(s).z, -5);
});

test("a creature without the spell swims in by `move` as before, with no Bonus Action charged", () => {
  const s = pool({ depth: 20, swim: 30 });
  ok(go(s, 2, -5));
  assert.equal(pos(s).z, -5);
});

test("Water Walk: a creature that falls onto the water goes through the surface into the water", () => {
  const s = walker({ foe: false });
  const f = s.entities.fighter, ev = [];
  f.pos = { q: 2, r: 0, z: 0 };
  assert.equal(plunge(s, f, ev), true);
  assert.deepEqual(f.pos, { q: 2, r: 0, z: -5 });
  assert.ok(ev.some((e) => e.type === "moved" && e.forced));
  const bed = pool({ depth: 5, wizard: true });
  ok(apply(bed, { type: "cast", actor: "wizard", spell: "water-walk", targets: ["fighter"], slot: 3 }, DM));
  bed.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  assert.equal(plunge(bed, bed.entities.fighter, []), true);
  assert.equal(bed.entities.fighter.pos.z, -5, "no deeper than the bed");
  const dry = pool({ depth: 20, wizard: true });
  dry.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  assert.equal(plunge(dry, dry.entities.fighter, []), false, "no spell: left to swimming");
  const shore = walker({ foe: false });
  assert.equal(plunge(shore, shore.entities.fighter, []), false, "on grass");
  const under = walker({ foe: false });
  under.entities.fighter.pos = { q: 2, r: 0, z: -10 };
  assert.equal(plunge(under, under.entities.fighter, []), false, "already under");
});

test("Water Walk ending: on the surface the creature swims from there; under the water it simply goes on swimming", () => {
  const s = walker({ foe: false });
  ok(go(s, 3, 0));
  const fx = () => s.effects.find((x) => x.spell === "water-walk");
  ok(apply(s, { type: "endEffect", effect: fx().id }, DM));
  assert.deepEqual([pos(s).z, inWater(s, s.entities.fighter), submerged(s, s.entities.fighter)], [0, true, false]);
  const u = walker({ foe: false });
  ok(go(u, 3, -10));
  ok(apply(u, { type: "endEffect", effect: u.effects.find((x) => x.spell === "water-walk").id }, DM));
  assert.deepEqual(u.entities.fighter.pos, { q: 3, r: 0, z: -10 }, "it stays where it is, under");
  ok(go(u, 3, 0));
  assert.equal(u.entities.fighter.pos.z, 0, "and swims up with no Bonus Action to pay");
});

test("Water Walk: a walker that falls from height onto the water ends up under the surface (through apply)", () => {
  const s = walker({ foe: false });
  s.entities.fighter.pos = { q: 2, r: 0, z: 30 };
  ok(apply(s, { type: "say", as: "fighter", text: "Whoa." }, DM));
  assert.deepEqual(pos(s), { q: 2, r: 0, z: -5 });
  const u = pool({ depth: 20, wizard: true });
  u.entities.fighter.pos = { q: 2, r: 0, z: 30 };
  ok(apply(u, { type: "say", as: "fighter", text: "Whoa." }, DM));
  assert.equal(pos(u).z, 0, "without the spell it lands on the surface as before");
});

test("Water Walk: a move from a budget not its own turn's (a legendary action's) cannot pass between the surface and the liquid", async () => {
  const { legendaryMove } = await import("../src/engine/movement.js");
  const s = walker();
  ok(go(s, 2, 0));                                                    // on the surface, out of a fight
  fight(s);
  const other = Object.keys(s.entities).find((id) => id !== "fighter" && s.entities[id].side !== "party");
  turnOf(s, other);
  const before = JSON.stringify(s.entities.fighter.pos), give = { move: 30, dashes: 0, diagonals: 0, out: true };
  assert.throws(() => legendaryMove(s, { type: "move", actor: "fighter", to: { q: 2, r: 0, z: -5 } }, DM, [], give), /only on its own turn/);
  assert.equal(JSON.stringify(s.entities.fighter.pos), before);
});
