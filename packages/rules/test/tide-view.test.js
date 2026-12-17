// #1887: what players are sent of a tide that moves at the start of a round (view-events.js `tideStep`). Only that the water they can see moved, and by how much; never which tide, which level,
// how many cells or where it stands; nothing for a tide whose cells they are not sent, and nothing for the DM's own setting or stopping of one. The twin test is in server/test/twin-worlds.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const waterOf = (events) => events.filter((e) => e.type === "water");

// A stone floor from q -4 to 8 on one row; the cells from q = 5 are a region the party has not been shown.
const scene = () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  const tiles = {};
  for (let q = -4; q <= 8; q++) tiles[`${q},0`] = { t: "stone" };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "cave", name: "Cave", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "Sea cave", z: 0, tiles }], regions: [{ id: "deep", name: "Far cave", level: "g", hexes: ["5,0", "6,0", "7,0"], revealed: false }] }) }, DM));
  s.settings.autoEngage = false;
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { pos: { q: -4, r: 0, z: 0 }, hp: 5000, maxHp: 5000 });
  Object.assign(s.entities.fighter, { pos: { q: 0, r: 0, z: 0 }, hp: 500, maxHp: 500 });
  return s;
};
// The events one round turn makes: apply endTurn until the round is the next, and keep what the last of them said.
const nextRound = (s) => {
  const round = s.encounter.round;
  let events = [];
  for (let i = 0; i < 40 && s.encounter.round === round; i++) events = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
  return events;
};
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));

test("a player is sent that the water they can see rose, and by how much, and nothing else of the tide", () => {
  const s = scene();
  ok(apply(s, { type: "water", level: "g", cells: ["1,0", "2,0", "3,0"], surface: -5, rise: { by: 5, to: 15 } }, DM));
  fight(s);
  nextRound(s);                                                                       // -5 to 0: the floor is at 0, nothing is wet yet
  const events = nextRound(s);                                                        // 0 to 5
  assert.equal(waterOf(events).length, 1, "the engine makes one `water` event");
  assert.deepEqual(waterOf(viewEvents(events, s, PAT)), [{ type: "water", by: 5 }], "a player is sent the step and nothing of the tide");
  assert.deepEqual(waterOf(viewEvents(events, s, DM)), waterOf(events), "the DM is sent the engine's event whole");
  assert.deepEqual(waterOf(viewEvents(events, s, {})), [{ type: "water", by: 5 }], "a viewer with no id is a player");
});

test("a falling tide is sent as a negative step", () => {
  const s = scene();
  ok(apply(s, { type: "water", level: "g", cells: ["1,0", "2,0"], surface: 10, rise: { by: -5, to: -5 } }, DM));
  fight(s);
  assert.deepEqual(waterOf(viewEvents(nextRound(s), s, PAT)), [{ type: "water", by: -5 }]);
});

test("a tide in a region the party has not been shown is not told of; a tide the party sees on the same level is", () => {
  const s = scene();
  ok(apply(s, { type: "water", level: "g", cells: ["5,0", "6,0", "7,0"], surface: 0, rise: { by: 5, to: 30 } }, DM));
  fight(s);
  const events = nextRound(s);
  assert.equal(waterOf(events).length, 1, "the far water moved");
  assert.deepEqual(waterOf(viewEvents(events, s, PAT)), [], "no word of it, not even that something moved");
  ok(apply(s, { type: "water", level: "g", cells: ["1,0"], surface: 0, rise: { by: 5, to: 30 } }, DM));
  const both = nextRound(s);
  assert.equal(waterOf(both).length, 2);
  assert.deepEqual(waterOf(viewEvents(both, s, PAT)), [{ type: "water", by: 5 }], "one step: the one they can see");
  const room = s.map.regions.find((r) => r.id === "deep");
  room.revealed = true;
  assert.equal(waterOf(viewEvents(both, s, PAT)).length, 2, "once the room is shown, its water is told like the rest");
});

test("a tide's last step is told, a full one and a short one; the DM's setting and stopping of a tide and a plain change of the water are not", () => {
  const s = scene();
  const set = ok(apply(s, { type: "water", level: "g", cells: ["1,0", "2,0"], surface: -5, rise: { by: 10, to: 10 } }, DM));
  assert.deepEqual(waterOf(viewEvents(set.events, s, PAT)), [], "setting a tide");
  const flat = ok(apply(s, { type: "water", level: "g", cells: ["3,0"], surface: 5 }, DM));
  assert.equal(waterOf(flat.events).length, 1);
  assert.deepEqual(waterOf(viewEvents(flat.events, s, PAT)), [], "a change made at once");
  fight(s);
  const first = nextRound(s);                                                         // -5 to 5: a full step
  assert.equal(s.tides.length, 1);
  assert.deepEqual(waterOf(viewEvents(first, s, PAT)), [{ type: "water", by: 10 }]);
  const last = nextRound(s);                                                          // 5 to 10: the tide ends, with a short step
  assert.equal(s.tides, undefined);
  assert.equal(waterOf(last).length, 1);
  assert.equal(waterOf(last)[0].by, 5, "the engine's event says what this step really moved");
  assert.deepEqual(waterOf(last)[0].keys.sort(), ["1,0", "2,0"]);
  assert.deepEqual(waterOf(viewEvents(last, s, PAT)), [{ type: "water", by: 5 }], "the last step, short, is told as it was");
  const t2 = ok(apply(s, { type: "water", level: "g", cells: ["1,0"], surface: 10, rise: { by: 5, to: 20 } }, DM));
  const stop = ok(apply(s, { type: "water", tide: "T1", stop: true }, DM));
  assert.deepEqual(waterOf(viewEvents([...t2.events, ...stop.events], s, PAT)), [], "stopping a tide");
});

test("the last step of a tide in a region the party has not been shown is not told", () => {
  const s = scene();
  ok(apply(s, { type: "water", level: "g", cells: ["5,0", "6,0"], surface: 0, rise: { by: 5, to: 5 } }, DM));
  fight(s);
  const last = nextRound(s);
  assert.equal(s.tides, undefined);
  assert.equal(waterOf(last).length, 1);
  assert.deepEqual(waterOf(viewEvents(last, s, PAT)), []);
});

test("a step is judged by the cells it changed: a tide over one cell the party sees and one it does not is told, and over none it sees is not", () => {
  const s = scene();
  ok(apply(s, { type: "water", level: "g", cells: ["4,0", "5,0"], surface: 0, rise: { by: 5, to: 30 } }, DM));
  fight(s);
  assert.deepEqual(waterOf(viewEvents(nextRound(s), s, PAT)), [{ type: "water", by: 5 }]);
  const ev = [{ type: "water", level: "g", cells: 1, tide: "T1", surface: 5, by: 5, keys: ["5,0"] }, { type: "water", level: "g", cells: 1, tide: "T1", surface: 5, by: 5 }, { type: "water", level: "g", cells: 1, tide: "T1", surface: 5, keys: ["4,0"] }];
  assert.deepEqual(waterOf(viewEvents(ev, s, PAT)), [], "keys not sent; no keys; no step");
});

test("a dry cell above the water stays dry: a tide whose water is below every floor it covers is told of by no one", () => {
  const s = scene();
  s.map.levels[0].tiles["1,0"] = { t: "stone", h: 20 };
  ok(apply(s, { type: "water", level: "g", cells: ["1,0"], surface: -5, rise: { by: 5, to: 10 } }, DM));
  fight(s);
  for (let i = 0; i < 3; i++) assert.deepEqual(waterOf(viewEvents(nextRound(s), s, PAT)), [], "round " + (i + 2));
});
