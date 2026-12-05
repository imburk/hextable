// Issue #1344: six SRD 5.2.1 magic items entered in magic-items.js at their honest tiers. Checks the entries are
// there with the SRD's rarity, attunement, charges and save DC, and that the pack still lints with them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { items } from "../src/content/srd52/magic-items.js";
import { PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";

const byId = (id) => items.find((i) => i.id === id);

test("the six items are entered, checked, with the SRD's rarity", () => {
  const want = {
    "periapt-of-wound-closure": ["wondrous", "uncommon"],
    "necklace-of-adaptation": ["wondrous", "uncommon"],
    "wand-of-web": ["wand", "uncommon"],
    "adamantine-armor": ["armor", "uncommon"],
    "potion-of-water-breathing": ["potion", "uncommon"],
    "potion-of-climbing": ["potion", "common"],
  };
  for (const [id, [category, rarity]] of Object.entries(want)) {
    const e = byId(id);
    assert.ok(e, id);
    assert.equal(e.category, category, id);
    assert.equal(e.rarity, rarity, id);
    assert.equal(e.checked, true, id);
  }
});

test("attunement and charges match the SRD text", () => {
  assert.equal(byId("periapt-of-wound-closure").attune, true);
  assert.equal(byId("necklace-of-adaptation").attune, true);
  assert.deepEqual(byId("wand-of-web").attune, { spellcaster: true });
  assert.deepEqual(byId("wand-of-web").charges, { max: 7, regain: "1d6+1" });
  assert.equal(byId("potion-of-water-breathing").attune, undefined);
});

test("Wand of Web casts Web at save DC 13 for one charge", () => {
  const use = byId("wand-of-web").activate[0];
  assert.equal(use.spell, "web");
  assert.equal(use.dc, 13);
  assert.equal(use.cost, 1);
});

test("Necklace of Adaptation gives Advantage on saves against Poisoned, and the pack lints", () => {
  const mods = byId("necklace-of-adaptation").grants.modifiers;
  assert.deepEqual(mods, [{ on: "save", op: "advantage", scope: { condition: "poisoned" } }]);
  const srd = PACKS[0];
  assert.deepEqual(lintPack(srd), [], "the pack lints");
});
