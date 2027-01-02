// A spell's short summary is what a phone's spell row shows: no code name of a modifier's hook (damage.dealt, attack.received) in it (#2447).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";

test("no spell's summary shows a hook's code name", () => {
  for (const [id, sp] of Object.entries(SPELLS)) assert.doesNotMatch(`${sp.short} | ${sp.long}`, /\b(?:attack|damage|speed|save|hp|spell)\.[a-z]/, id);
});

test("the modifier summaries read as words", () => {
  assert.equal(SPELLS["divine-favor"].short, "+1d4 to the damage it deals");
  assert.equal(SPELLS.bless.short, "+1d4 to its attack rolls");
  assert.equal(SPELLS.blur.short, "Disadvantage on attack rolls made against it");
  assert.equal(SPELLS.stoneskin.short, "Resistance to bludgeoning, piercing, slashing damage");
  assert.equal(SPELLS["shield-of-faith"].short, "+2 AC");
});
