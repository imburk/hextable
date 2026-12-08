// #1481 (DEBT T251 (1)): a flyer in the air at a height off the 5-foot steps from the ground beneath can come down to it. `moveOptions` flies up or down 5 feet a step and `airspace` refuses
// a place less than 5 feet over a surface, so a flyer 18 feet up came down to 8 feet and no lower (3 feet is refused). A step down that would hang it so lands on the surface instead when
// that is under 10 feet below it, costing the feet it really comes down, to the next 5. A flyer at a multiple of 5 feet moves as before; one that cannot fly is not touched.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, moveOptions } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);

// An open field of grass; Wing (`monster`) at `from` (`z` feet up), the party far off but the wizard at `wizard`. No fight unless `fight`.
function table({ monster = "animated-flying-sword", from = { q: 7, r: -1, z: 18 }, grid, fight = false, wizard = { q: 3, r: 0 } } = {}) {
  const s = newGame(5, grid ? { grid } : undefined);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", wizard], ["fighter", { q: -5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  must(s, { type: "spawn", monster, at: { q: 8, r: -6 }, name: "Wing" });
  const wing = byName(s, "Wing");
  wing.pos = { ...from };
  if (fight) must(s, { type: "startEncounter", center: { q: 4, r: 0 }, radius: 8 });
  return { s, wing };
}
const turnOf = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const here = (e) => `${e.pos.q},${e.pos.r},${e.pos.z ?? 0}`;

test("a sword 18 feet up comes down: 13, 8, then the ground, which costs the 10 feet it comes down", () => {
  const { s, wing } = table({ from: { q: 7, r: -1, z: 8 } });
  const o = moveOptions(s, wing);
  const ground = o.get("7,-1");
  assert.ok(ground, "straight down to the ground from 8 feet up");
  assert.equal(ground.cost, 10, "8 feet down, to the next 5");
  assert.equal(o.get("7,-1,3"), undefined, "never hanging 3 feet over it");
  assert.equal(o.get("6,-1").cost, 15, "across and down is not a landing: it goes down first, then across");
  assert.ok(o.get("7,-1,13") && o.get("7,-1,13").cost === 5, "up is as before");
  must(s, { type: "move", actor: wing.id, to: { q: 7, r: -1, z: 0 } });
  assert.equal(here(wing), "7,-1,0");
});

test("from 18 feet up it walks the whole way down, a step at a time", () => {
  const { s, wing } = table();
  must(s, { type: "move", actor: wing.id, to: { q: 7, r: -1, z: 8 } });
  assert.equal(here(wing), "7,-1,8");
  must(s, { type: "move", actor: wing.id, to: { q: 7, r: -1, z: 0 } });
  assert.equal(here(wing), "7,-1,0");
});

test("a character under the Fly spell put 13 feet up lands", () => {
  const { s } = table();
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("fly");
  const f = s.entities.fighter;
  must(s, { type: "place", actor: "fighter", to: { q: 3, r: 1 } });
  must(s, { type: "cast", actor: "wizard", spell: "fly", target: "fighter" });
  f.pos = { ...f.pos, z: 13 };
  const o = moveOptions(s, f);
  const down = `${f.pos.q},${f.pos.r},8`;
  assert.ok(o.get(down), "down to 8 feet");
  must(s, { type: "move", actor: "fighter", to: { q: f.pos.q, r: f.pos.r, z: 8 } });
  const o2 = moveOptions(s, f), land = o2.get(`${f.pos.q},${f.pos.r}`);
  assert.ok(land, "and from 8 feet onto the ground");
  assert.equal(land.cost, 10);
  must(s, { type: "move", actor: "fighter", to: { q: f.pos.q, r: f.pos.r, z: 0 } });
  assert.equal(f.pos.z ?? 0, 0);
});

test("a flyer at a multiple of 5 feet moves exactly as before: a step down is 5 feet, onto the ground too", () => {
  const { s, wing } = table({ from: { q: 7, r: -1, z: 10 } });
  const o = moveOptions(s, wing);
  assert.equal(o.get("7,-1,5").cost, 5);
  assert.equal(o.get("6,-1,5").cost, 5);
  assert.equal(o.get("7,-1").cost, 10, "10 feet is two steps");
  wing.pos.z = 5;
  assert.equal(moveOptions(s, wing).get("7,-1").cost, 5);
  wing.pos.z = 7;
  const seven = moveOptions(s, wing);
  assert.equal(seven.get("7,-1").cost, 10, "7 feet down is two 5s");
  assert.equal(seven.get("7,-1,2"), undefined);
});

test("it lands on a surface beneath that is not the ground: a platform 3 feet over it", () => {
  const { s, wing } = table({ from: { q: 7, r: -1, z: 13 } });
  s.map.levels.push({ id: "step", name: "Step", z: 3, tiles: { "7,-1": { t: "stone" } } });
  const o = moveOptions(s, wing);
  assert.equal(o.get("7,-1,8").cost, 5);
  wing.pos.z = 8;
  const low = moveOptions(s, wing);
  assert.equal(low.get("7,-1,3").cost, 5, "5 feet down onto the step");
  assert.ok(low.get("7,-1").cost > 10, "no passing through its floor: round it");
});

test("a flyer on the 5-foot steps moves exactly as before, beside a tile that is not on them", () => {
  // At 10 feet, beside a tile 3 feet up (7 feet down from it, off the steps): the step across is the 5 feet it was, and no one step of 10 lands on the tile (#1481's review: it did).
  const { s, wing } = table({ from: { q: 7, r: -1, z: 10 } });
  s.map.levels.push({ id: "step", name: "Step", z: 3, tiles: { "8,-1": { t: "stone" } } });
  const o = moveOptions(s, wing);
  assert.equal(o.get("8,-1,10").cost, 5, "across, as it was");
  assert.equal(o.get("8,-1,5"), undefined, "across and down is 2 feet over the tile: refused, as it was");
  assert.equal(o.get("8,-1,3").cost, 15, "across, then straight down onto it from 10 (5 and 10): never in one step from the neighbour");
  assert.equal(o.get("7,-1,5").cost, 5);
  assert.equal(o.get("7,-1").cost, 10);
});

test("squares: the same", () => {
  const { s, wing } = table({ grid: "square", from: { q: 7, r: -1, z: 8 } });
  const o = moveOptions(s, wing);
  assert.equal(o.get("7,-1").cost, 10);
  assert.equal(o.get("7,-1,3"), undefined);
  must(s, { type: "move", actor: wing.id, to: { q: 7, r: -1, z: 0 } });
  assert.equal(here(wing), "7,-1,0");
});

test("a Large flyer (a griffon) lands too, on hexes and on squares", () => {
  for (const grid of [undefined, "square"]) {
    const { s, wing } = table({ monster: "griffon", grid, from: { q: 7, r: -1, z: 8 } });
    const o = moveOptions(s, wing);
    assert.equal(o.get("7,-1")?.cost, 10, `${grid ?? "hex"}: lands`);
    assert.equal(o.get("7,-1,3"), undefined);
  }
});

test("a creature that cannot fly is not given a way down through the air", () => {
  const { s } = table({ monster: "goblin-warrior", from: { q: 7, r: -1, z: 8 } });
  const g = byName(s, "Wing");
  for (const k of moveOptions(s, g).keys()) assert.ok(!k.startsWith("7,-1,3") && !k.endsWith(",3"), `no hanging place ${k}`);
  const o = moveOptions(s, g);
  assert.equal(o.get("7,-1"), undefined, "8 feet down is a fall, not a way");
});

test("the sword of #1480, set 18 feet up, closes on the wizard and attacks within the turns its speed allows", () => {
  const { s, wing } = table({ fight: true });
  const wiz = s.entities.wizard;
  let struck = false;
  for (let turn = 0; turn < 4 && !struck; turn++) {
    turnOf(s, wing.id);
    for (let i = 0; i < 16 && current(s) === wing.id; i++) {
      const a = aiStep(s, wing.id) ?? { type: "endTurn", actor: wing.id };
      if (a.type === "act" && a.target === "wizard") struck = true;
      must(s, a);
    }
  }
  assert.ok(struck, `it struck the wizard (at ${here(wing)})`);
  assert.equal(apart(s, wing, wiz), 1);
});
