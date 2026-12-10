// #1610 (DEBT T345 (3)): `worth` (ai.js) values the steps under a save's failure that run only for a margin (`failedBy` / `failedByLess`, #1605) at their share of the failures,
// not as if they always ran. The AI reads no save bonus, so a failed save misses by a margin spread evenly over 1 to 10: `failedBy: 5` is 0.6 of the failures, `failedByLess: 5` 0.4.
import assert from "node:assert/strict";
import { test } from "node:test";
import { worth } from "../src/ai.js";

const HIT = () => 0.65;
const save = (onFail, extra = {}) => [{ save: "con", dc: 12, ...extra, onFail }];
const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);

test("a save's failure steps with no guard are worth half their damage, as before", () => {
  close(worth(save([{ damage: "2d6", type: "poison" }]), HIT, 0), 0.5 * 7, "2d6");
  close(worth(save([{ damage: "2d6", type: "poison" }], { half: true }), HIT, 0), 0.75 * 7, "half");
});

test("a guarded damage step is worth its share of the failures, not all of them", () => {
  const plain = worth(save([{ damage: "10", type: "poison" }]), HIT, 0);
  const by5 = worth(save([{ damage: "10", type: "poison", failedBy: 5 }]), HIT, 0);
  const less5 = worth(save([{ damage: "10", type: "poison", failedByLess: 5 }]), HIT, 0);
  close(plain, 5, "no guard");
  close(by5, 0.5 * 10 * 0.6, "failed by 5 or more");
  close(less5, 0.5 * 10 * 0.4, "failed by less than 5");
  assert.ok(by5 < plain && less5 < plain);
  close(by5 + less5, plain, "the two halves of a split make the whole");
  close(worth(save([{ damage: "10", type: "poison", failedBy: 3, failedByLess: 8 }]), HIT, 0), 0.5 * 10 * 0.5, "a band");
  close(worth(save([{ damage: "10", type: "poison", failedBy: 10 }]), HIT, 0), 0.5 * 10 * 0.1, "the top of the span");
});

test("the Pseudodragon's Sting is worth the damage it always does and nothing for a condition; a plain 1d4 beside a guarded 1d4 is worth less than two plain", () => {
  close(worth(save([{ damage: "2d4", type: "poison" }, { condition: "poisoned" }, { condition: "unconscious", failedBy: 5 }], { half: false }), HIT, 0), 0.5 * 5, "a condition is worth no damage");
  const two = worth(save([{ damage: "1d4", type: "poison" }, { damage: "1d4", type: "poison" }]), HIT, 0);
  const guarded = worth(save([{ damage: "1d4", type: "poison" }, { damage: "1d4", type: "poison", failedBy: 5 }]), HIT, 0);
  assert.ok(guarded < two);
});

test("a guard inside a hit's save and a step that cannot be worked out", () => {
  const atk = [{ attack: "melee", kind: "weapon", bonus: 4, onHit: [{ damage: "1d4", type: "piercing" }, ...save([{ damage: "10", type: "poison", failedBy: 5 }])] }];
  close(worth(atk, HIT, 0), 0.65 * (2.5 + 0.5 * 10 * 0.6), "under a hit");
  assert.ok(Number.isNaN(worth(save([{ damage: "lots", type: "poison", failedBy: 5 }]), HIT, 0)), "dice it cannot read stay unreadable, as before");
});
