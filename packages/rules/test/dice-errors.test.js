// Dice errors are refused in words (#1407, DEBT T178 (2) to (5)): what `rng.roll` will not roll is a RuleError, so any caller refuses its action and
// changes nothing; Overchannel refuses the use whose Necrotic dice pass the limit; a dice string's flat part is bounded in the checker and in `roll`;
// and the reader judges dice with the checker's own test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import * as shared from "../src/engine/shared.js";
import * as rng from "../src/rng.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); assert.match(r.error, re); return r; };
const thrown = (fn) => { try { fn(); } catch (err) { return err; } return assert.fail("nothing was thrown"); };

// ---------- (2) a refused expression is a RuleError ----------
test("RuleError is one class: rng.js declares it, shared.js re-exports it, and `fail` and `roll` both throw it", () => {
  assert.equal(typeof rng.RuleError, "function", "rng.js exports RuleError");
  assert.equal(shared.RuleError, rng.RuleError, "the same class, not a copy");
  const refusal = thrown(() => shared.fail("No."));
  assert.ok(refusal instanceof shared.RuleError && refusal instanceof rng.RuleError && refusal instanceof Error);
  assert.equal(refusal.message, "No.");
  assert.equal(refusal.constructor.name, "RuleError", "ai.js tells a refusal by this name");
  const s = { rng: 5 };
  for (const x of ["3000000d6", "2001d4", "1d99999999999", "1d0"]) {
    const err = thrown(() => rng.roll(s, x));
    assert.ok(err instanceof shared.RuleError, `${x} is refused as a rule failure`);
    assert.ok(err instanceof rng.DiceError, x);
    assert.match(err.message, /most|no sides/, x);
  }
  assert.equal(s.rng, 5, "no die was thrown");
  assert.ok(!(thrown(() => rng.roll(s, "lots")) instanceof shared.RuleError), "a string that is not dice at all is still a bug, not a refusal");
});

// A monster in a fight, next to the wizard, with these actions put on it as a saved game or an import that skipped the checker would have them.
function field(actions) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM));
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id];
  g.actions = [...actions, ...g.actions];
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== g.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, g };
}
const step = (id, damage) => ({ id, name: "Gout", target: { creature: { reach: 5 } }, effects: [{ condition: "prone" }, { damage, type: "fire" }] });

test("an effect step (not a weapon's damageRoll) that meets dice `roll` refuses: the action is refused in words and the game is the same to the byte", () => {
  for (const [damage, words] of [["1d5000", /"1d5000" has dice of 5,000 sides; the most is 1,000\./], ["1d0", /"1d0" has a die with no sides\./]]) {
    const { s, g } = field([step("gout", damage)]);
    const before = JSON.stringify(s);
    let r;
    assert.doesNotThrow(() => { r = apply(s, { type: "act", actor: g.id, action: "gout", target: "wizard" }, DM); }, damage);
    no(r, words);
    assert.deepEqual(r.events, []);
    assert.equal(JSON.stringify(s), before, "no condition, no spent action, no stack, the dice where they were");
    // The same game goes on.
    ok(apply(s, { type: "act", actor: g.id, action: g.actions.find((a) => a.id !== "gout").id, target: "wizard" }, DM));
  }
});
