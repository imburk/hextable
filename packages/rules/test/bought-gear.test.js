// The small things of #2200 beside readying a weapon: when a lasting effect held by its parts ends, in words; and no "Left behind" note for the untouched starter valley.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { partsEndWords } from "../src/durations.js";
import { STARTER_FOES } from "../src/engine/dm.js";
import { newGame } from "../src/scenario.js";

test("an effect held by its parts says when they end", () => {
  const s = newGame(5), name = (id) => s.entities[id].name;
  const of = (ends, more = {}) => partsEndWords(s, { source: "wizard", parts: [{ target: "m1", modifier: {}, ends, ...more }] }, name);
  assert.equal(of({ on: "turnEnd", of: "source" }), `until the end of ${name("wizard")}'s next turn`, "Chill Touch");
  assert.equal(of({ on: "turnStart" }), "until the start of Goblin Warrior 1's next turn", "Shocking Grasp");
  assert.equal(of({ on: "save", at: "turnEnd", save: "wis" }), "until a saving throw ends it");
  assert.equal(of({ on: "damaged" }), "until Goblin Warrior 1 takes damage");
  assert.equal(of(undefined), "until something ends it");
  assert.equal(of({ on: "turnStart" }, { target: "nobody" }), "", "a creature the reader has not got is not named");
  assert.equal(partsEndWords(s, undefined, name), "", "an effect already gone");
});

test("the valley's foes are the starter scenario's", () => {
  for (const s of [newGame(3), newGame(3, { grid: "square" })]) assert.deepEqual(Object.values(s.entities).filter((e) => e.side !== "party").map((e) => e.name), STARTER_FOES);
});
