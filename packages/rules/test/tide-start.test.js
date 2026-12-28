// #1719, the Cliff Keep's causeway: what a tide does at its start, and what a walk onto water does. A tide started with no surface changes no tile until a round turns (its first step is the start of round 2); one started
// at a surface floods at once, as `water` always did. Water 5 feet over dry ground is walked into; water more than a step above it is a wall to the walker beside it, and the DM alone is told so.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const Z = -140;                                                // a cave far below the ground, as the keep's is

// A landing at 0,0 (where the fighter stands), a causeway of stone at 1,0 to 4,0, all on a level at Z.
function cave() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  const tiles = {};
  for (let q = -1; q <= 5; q++) tiles[`${q},0`] = { t: "stone" };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "cave", name: "Cave", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: Z, tiles }],
    regions: [{ id: "causeway", name: "Causeway", level: "g", hexes: ["1,0", "2,0", "3,0", "4,0"], revealed: true }] }) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.fighter, { pos: { q: 0, r: 0, z: Z }, hp: 500, maxHp: 500 });
  return s;
}
const walk = (s, q = 3) => apply(s, { type: "move", actor: "fighter", to: { q, r: 0 } }, DM);
const tile = (s, q) => s.map.levels[0].tiles[`${q},0`];
const water = (s, a) => apply(s, { type: "water", level: "g", region: "causeway", ...a }, DM);

test("a tide started with no surface changes no tile and no creature: the walk onto the causeway is allowed", () => {
  const s = cave();
  const r = ok(water(s, { rise: { by: 5, to: Z + 15 } }));
  assert.equal(s.tides[0].at, Z, "it starts at the lowest floor");
  for (const q of [1, 2, 3, 4]) assert.deepEqual(tile(s, q), { t: "stone" });
  assert.ok(!r.events.some((e) => e.type === "water" && e.cells));
  ok(walk(s));
  assert.deepEqual(s.entities.fighter.pos, { q: 3, r: 0, z: Z });
});

test("a tide's first step is the start of round 2: ankle deep, and the landing still reaches the causeway", () => {
  const s = cave();
  ok(water(s, { rise: { by: 5, to: Z + 15 } }));
  s.entities.fighter.pos = { q: 0, r: 0, z: Z };
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 6 }, DM));
  assert.equal(s.encounter.round, 1);
  assert.deepEqual(tile(s, 2), { t: "stone" }, "round 1: no water");
  for (let i = 0; i < 40 && s.encounter.round < 2; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(tile(s, 2).depth, 5, "round 2: 5 feet over the causeway");
  assert.equal(s.tides[0].at, Z + 5);
});

test("water 5 feet over dry ground is walked into; 10 feet is a wall to the walker, refused as before, and the DM is told", () => {
  const s = cave();
  const low = ok(water(s, { surface: Z + 5 }));
  assert.equal(tile(s, 2).depth, 5);
  assert.ok(!low.events.some((e) => e.type === "manual"), "5 feet is no wall: nothing is said");
  ok(walk(s));
  const t = cave();
  const hi = ok(water(t, { surface: Z + 10 }));
  const note = hi.events.find((e) => e.type === "manual");
  assert.ok(note && note.partial === true && note.actor === null, "a line for the DM alone");
  assert.match(note.text, /^The water on G now stands more than 5 feet above the dry ground beside it \(2 hexes\)\./);       // #2254: the level's name, and how many
  assert.deepEqual(note.at, { map: "cave", level: "g", q: 1, r: 0, hexes: ["1,0", "4,0"] });
  assert.match(note.text, /Can't get there\./);
  assert.equal(walk(t).error, "Can't get there.");
  assert.ok(!viewEvents(hi.events, t, PAT).some((e) => e.type === "manual"), "no player is sent it");
  assert.ok(viewEvents(hi.events, t, DM).includes(note), "the DM is");
});

test("a rising tide says so once, the round the water first stands more than a step over the landing's edge", () => {
  const s = cave();
  ok(water(s, { surface: Z + 5, rise: { by: 5, to: Z + 15 } }));
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 6 }, DM));
  const told = [];
  for (let i = 0; i < 60 && s.encounter?.round < 4; i++) { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); told.push(...r.events.filter((e) => e.type === "manual" && e.name === "Water")); }
  assert.equal(told.length, 1, "told when it reached 10 feet, not again at 15");
  assert.equal(s.tides, undefined, "the tide reached its end");
});

// #2254 changed only the words of that note and gave it a place. The same actions leave the same card and record apart from `text` and `at`, and the same water, creatures and dice.
test("#2254: the note's words and place are all that the change of words touches", () => {
  const s = cave();
  ok(water(s, { surface: Z + 10 }));
  const [card] = s.todo.cards, { text, at, ...rest } = card;
  assert.deepEqual(rest, { n: 1, up: 1, t: s.clock, kind: "manual", actor: null, name: "Water", ids: [], partial: true });
  assert.deepEqual(at, { map: "cave", level: "g", q: 1, r: 0, hexes: ["1,0", "4,0"] });
  const line = s.timeline.find((e) => e.type === "manual"), { text: said, at: where, ...entry } = line;
  assert.deepEqual(entry, { t: s.clock, type: "manual", actor: null, name: "Water", partial: true });
  for (const q of [1, 2, 3, 4]) assert.deepEqual(tile(s, q), { t: "water", h: 10, depth: 10, dry: { t: "stone" } });
  assert.deepEqual(s.entities.fighter.pos, { q: 0, r: 0, z: Z });
  const again = cave();
  ok(water(again, { surface: Z + 10 }));
  assert.equal(JSON.stringify(again), JSON.stringify(s), "the same actions, the same game");
});
