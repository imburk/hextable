// #2210: water is no wall to a push, a pull or a shove. A creature goes into it as far as the move goes and is then in the water; a move that something else stops short says what stopped it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { inWater, submerged } from "../src/space.js";
import { forcedStep } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };

// The three cells a push from 0,0 can take a creature at 2,0 to, then the three from 3,0: a push turns aside before it stops.
const NEXT = ["3,0", "3,-1", "2,1"], BEYOND = ["4,0", "4,-1", "3,1"];
// Open grass with the wizard at 0,0 and a goblin the party sees at 2,0 that cannot make the save: Thunderwave pushes it 10 feet, to 3,0 and 4,0. `water` lists cells that are water 20 deep
// with their surface `drop` feet under the grass; `rock` cells are rock; `other` a second goblin's cell.
function wave({ water = [], drop = 0, rock = [], other = null, z = 0, unseen = null } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = s.map.levels[0].tiles;
  for (const k of Object.keys(tiles)) tiles[k] = { t: "grass" };
  for (const k of water) tiles[k] = { t: "water", depth: 20, ...(drop ? { h: -drop } : {}) };
  for (const k of rock) tiles[k] = { t: "rock" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [["wizard", 0, 0], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.wizard.spells.push("thunderwave");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
  const g = byName(s, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
  if (other) must(s, { type: "spawn", monster: "goblin-warrior", at: other, name: "Other" });
  if (unseen) s.map.regions = [{ id: "far", name: "Far", level: s.map.levels[0].id, hexes: unseen, revealed: false }];
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, "wizard");
  if (z) { for (const k of ["0,0", "1,0", "2,0"]) tiles[k] = { t: "water", depth: 20 }; for (const e of [g, s.entities.wizard]) e.pos = { ...e.pos, z }; }
  const r = must(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } });
  return { s, g, r, told: viewEvents(r.events, s, PAT) };
}
const notes = (events) => events.filter((x) => x.type === "note" && /pushed|pulled/.test(x.text)).map((x) => x.text);

test("a push goes on into water, the whole of its distance, and the creature is then in the water", () => {
  for (const drop of [0, 5]) {
    const { s, g, r, told } = wave({ water: ["3,0", "4,0"], drop });
    assert.deepEqual(g.pos, { q: 4, r: 0, z: -drop || 0 }, `drop ${drop}`);
    assert.ok(inWater(s, g) && !submerged(s, g), "at the surface");
    assert.deepEqual(notes(r.events), ["Seen is pushed 10 ft."], "nothing stopped it: the push alone is said (#2231)");
    // What a player is sent says nothing of the water: the same move as on ground at that height.
    assert.deepEqual(told.filter((x) => x.type === "moved").map((x) => x.path.length), [2]);
  }
});

test("a creature under the water is pushed on through it at its own depth", () => {
  const { g } = wave({ water: ["3,0", "4,0"], z: -5 });
  assert.deepEqual(g.pos, { q: 4, r: 0, z: -5 });
});

test("water farther down than a step is a drop: the push stops and says so", () => {
  const { g, told } = wave({ water: NEXT, drop: 10 });
  assert.deepEqual([g.pos.q, g.pos.r], [2, 0]);
  assert.deepEqual(notes(told), ["Seen is not pushed: the ground drops away there."]);
});

test("a push something stops short says how far it went and what stopped it", () => {
  const wall = wave({ rock: BEYOND });
  assert.deepEqual([wall.g.pos.q, wall.g.pos.r], [3, 0]);
  assert.deepEqual(notes(wall.told), ["Seen is pushed only 5 of 10 ft: a wall is in the way."]);
  const body = wave({ water: ["3,0"], rock: ["4,-1", "3,1"], other: { q: 4, r: 0 } });
  assert.ok(inWater(body.s, body.g));
  assert.deepEqual(notes(body.told), ["Seen is pushed only 5 of 10 ft: a creature is in the way."]);
});

test("a push into water the players have not seen says nothing more than a push onto ground there does", () => {
  const cells = ["4,0"], wet = wave({ water: cells, unseen: cells }), dry = wave({ unseen: cells });
  assert.deepEqual(wet.g.pos, dry.g.pos);
  assert.equal(JSON.stringify(wet.told), JSON.stringify(dry.told));
});

// A push of a creature the party knows of passes over one it does not (#1461), so only a move made on the real state can be stopped by one: the step asked with no creature passed over.
test("a creature the party does not know of stops a push as something, never as a creature", () => {
  for (const hidden of [false, true]) {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.walls = []; s.map.objects = [];
    must(s, { type: "place", actor: "wizard", to: { q: 2, r: 0 } });
    NEXT.forEach((k, i) => {
      const [q, r] = k.split(",").map(Number);
      must(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name: `Body ${i}`, hidden });
    });
    assert.equal(forcedStep(s, s.entities.wizard, { q: 0, r: 0, z: 0 }, 1, 10, false, null).stop, hidden ? "other" : "creature");
  }
});
