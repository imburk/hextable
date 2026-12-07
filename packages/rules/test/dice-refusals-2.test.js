// Dice refusals, the second round (#1418, DEBT T186 (1), (2), (4), (5)): a dice refusal in the settle phase is answered in the dice's own words; the linter's and the
// reader's dice messages say why dice are refused; Overchannel's Necrotic dice are counted in the work meter. (1) is an audit, said in comments at the catches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// ---------- (2) the settle phase ----------
// A creature that carries a modifier with dice `roll` will not roll (what a saved game or an import that skipped the checker could hold), and is set down in the
// air: the action that follows rolls nothing, and `gravity` (the settle phase) deals the fall, which meets the dice.
function airborne(dice) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const w = s.entities.wizard;
  w.feats = [...(w.feats ?? []), { name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: dice }] }];
  w.pos = { ...w.pos, z: 30 };
  return s;
}
test("a dice refusal in the settle phase is refused in the dice's words, not the settle-phase sentence, and the game is the same to the byte", () => {
  const s = airborne("1d5000");
  const before = JSON.stringify(s);
  let r;
  assert.doesNotThrow(() => { r = apply(s, { type: "setting", key: "autoEngage", value: false }, DM); });
  assert.equal(r.ok, false);
  assert.equal(r.error, '"1d5000" has dice of 5,000 sides; the most is 1,000.');
  assert.doesNotMatch(r.error, /settle phase/);
  assert.deepEqual(r.events, []);
  assert.equal(JSON.stringify(s), before, "the fall, the setting and the dice are all where they were");
  assert.equal(s.stack, undefined);
});
test("the same fall with dice inside the limit is dealt as before (the other settle-phase refusals stay a crash: refusal-mend.test.js)", () => {
  const s = airborne("1d4");
  const r = ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.ok(r.events.some((e) => e.type === "fell" && e.id === "wizard"), "the fall is dealt, its dice rolled");
});
