// #1746 (4): `advanceTime` took `a.minutes > 0`, which a string ("30") and Infinity pass: the clock became a string, or Infinity, and every dawn and lasting effect after it was wrong.
// The minutes are a finite number above 0 (a fraction is a round of 6 seconds, as ever) and at most a million; a refused action changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const json = (x) => JSON.stringify(x);

test("advanceTime refuses minutes that are not a finite number above 0, or are over the cap, and changes nothing", () => {
  const s = newGame(5);
  const before = json(s), clock = s.clock;
  for (const minutes of ["30", "1e3", " 5 ", Infinity, -Infinity, NaN, null, undefined, [30], { valueOf: () => 30 }, true, 0, -5, 1000001, Number.MAX_SAFE_INTEGER]) {
    const r = apply(s, { type: "advanceTime", minutes }, DM);
    assert.equal(r.ok, false, `refused: ${String(minutes)}`);
    assert.deepEqual(r.events, []);
    assert.equal(s.clock, clock, `the clock did not move for ${String(minutes)}`);
    assert.equal(json(s), before, `nothing changed for ${String(minutes)}`);
  }
});

test("advanceTime still takes a whole number, a fraction (a round is 0.1 minute) and the cap itself", () => {
  const s = newGame(5);
  const start = s.clock;
  assert.ok(apply(s, { type: "advanceTime", minutes: 30 }, DM).ok);
  assert.ok(apply(s, { type: "advanceTime", minutes: 0.1 }, DM).ok);
  assert.ok(Math.abs(s.clock - (start + 30.1)) < 1e-9);
  assert.ok(apply(s, { type: "advanceTime", minutes: 1000000 }, DM).ok);
  assert.ok(Number.isFinite(s.clock));
});
