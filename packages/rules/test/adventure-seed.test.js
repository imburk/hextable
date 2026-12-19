// A module may name its own starting seed, `start.seed`, so a guided first game rolls the same dice at every table
// (docs/specs/guided-scenario.md, G1). The module is the worked example's mill, from the test fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { lintAdventure, readAdventureJson, refusal, startAdventure } from "../src/adventure.js";
import { apply } from "../src/engine.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const HASH = "sha256:" + "3".repeat(64);
const DM = { role: "dm", userId: "dm" };

function mill(seed) {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems?.join("; "));
  if (seed !== undefined) r.unpacked.data.start.seed = seed;
  return r.unpacked;
}
// The initiative rolled when the DM starts a fight round the party: the dice the seed decides first.
function initiative(s) {
  const at = Object.values(s.entities).find((e) => e.side === "party").pos;
  const r = apply(s, { type: "startEncounter", center: { q: at.q, r: at.r }, radius: 30 }, DM);
  assert.ok(r.ok, r.error);
  return JSON.stringify(r.events.find((e) => e.type === "encounterStart"));
}

test("in the guided version a module's start.seed is the game's seed, whatever seed the caller passes", () => {
  const a = startAdventure(mill(1312), 5, { hash: HASH, guided: true }), b = startAdventure(mill(1312), 99, { hash: HASH, guided: true });
  assert.equal(a.rng, 1312);
  assert.equal(b.rng, 1312);
  assert.equal(initiative(a), initiative(b));
});

test("outside the guided version the caller's seed is kept even when the module names one, so a real replay gets fresh dice", () => {
  const a = startAdventure(mill(1312), 5, { hash: HASH }), b = startAdventure(mill(1312), 99, { hash: HASH });
  assert.equal(a.rng, 5);
  assert.equal(b.rng, 99);
  assert.notEqual(initiative(a), initiative(b));
  // Only a true `guided` picks the module's seed.
  assert.equal(startAdventure(mill(1312), 5, { hash: HASH, guided: "yes" }).rng, 5);
});

test("a module without start.seed starts on the caller's seed, as before", () => {
  assert.equal(startAdventure(mill(), 5, { hash: HASH }).rng, 5);
  assert.equal(startAdventure(mill(), 6, { hash: HASH }).rng, 6);
  assert.equal(startAdventure(mill(), 6, { hash: HASH, guided: true }).rng, 6);
});

test("the linter refuses a start.seed that is not a whole number from 0 to 2,147,483,647", () => {
  for (const bad of [-1, 1.5, "7", 2147483648]) {
    const r = lintAdventure(mill(bad));
    assert.equal(r.ok, false, `seed ${JSON.stringify(bad)} refused`);
    assert.match(refusal(r, 5).join(" "), /start\/seed: must be a whole number from 0 to 2,147,483,647/);
  }
  assert.equal(lintAdventure(mill(0)).ok, true);
  assert.equal(lintAdventure(mill(2147483647)).ok, true);
});
