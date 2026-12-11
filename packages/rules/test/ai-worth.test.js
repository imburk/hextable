// #1639 (DEBT T351): on a save made for half damage no guarded step (`failedBy` / `failedByLess`, #1605) runs on a success, so `worth` (ai.js) weighs a guarded step of such a save at the
// failure share alone (0.5 of its own share of the margins), and the damage that is not guarded at the half-save weight (0.75), as it always did.
import assert from "node:assert/strict";
import { test } from "node:test";
import { worth } from "../src/ai.js";

const HIT = () => 0.65;
const save = (onFail, extra = {}) => [{ save: "con", dc: 12, ...extra, onFail }];
const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);

test("a half save weighs a guarded step at the failure share, not the half-save share", () => {
  close(worth(save([{ damage: "10", type: "poison", failedBy: 5 }], { half: true }), HIT, 0), 0.5 * 10 * 0.6, "failedBy 5");
  close(worth(save([{ damage: "10", type: "poison", failedByLess: 5 }], { half: true }), HIT, 0), 0.5 * 10 * 0.4, "failedByLess 5");
  close(worth(save([{ damage: "10", type: "poison", failedBy: 3, failedByLess: 8 }], { half: true }), HIT, 0), 0.5 * 10 * 0.5, "a band");
  assert.ok(worth(save([{ damage: "10", type: "poison", failedBy: 5 }], { half: true }), HIT, 0) < 0.75 * 10 * 0.6, "less than the old weight");
});

test("the half-damage part of a half save is as it was; a guarded step beside it takes only the failure share", () => {
  close(worth(save([{ damage: "10", type: "poison" }], { half: true }), HIT, 0), 0.75 * 10, "unguarded, half");
  close(worth(save([{ damage: "10", type: "poison" }, { damage: "4", type: "poison", failedBy: 5 }], { half: true }), HIT, 0), 0.75 * 10 + 0.5 * 4 * 0.6, "both");
  close(worth(save([{ damage: "10", type: "poison" }, { damage: "4", type: "poison", failedBy: 5 }]), HIT, 0), 0.5 * 10 + 0.5 * 4 * 0.6, "a save with no half is as before");
  close(worth(save([{ damage: "10", type: "poison", failedBy: 5 }], { half: true, onSuccess: [{ damage: "3", type: "fire" }] }), HIT, 0), 0.5 * 10 * 0.6 + 0.5 * 3, "an onSuccess step is untouched");
});

test("a guarded step of a half save inside a hit, and one that cannot be read", () => {
  const atk = [{ attack: "melee", kind: "weapon", bonus: 4, onHit: save([{ damage: "10", type: "poison", failedBy: 5 }], { half: true }) }];
  close(worth(atk, HIT, 0), 0.65 * 0.5 * 10 * 0.6, "under a hit");
  assert.ok(Number.isNaN(worth(save([{ damage: "lots", type: "poison", failedBy: 5 }], { half: true }), HIT, 0)), "unreadable dice stay unreadable");
});
