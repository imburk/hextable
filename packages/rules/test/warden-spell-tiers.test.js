// Cliff Keep k03 (#1548): the Warden's ten spells that are not `auto`, looked at again after #1536 and #1541
// (Light on a map object, Mage Armor on a monster whose block counts it). None may honestly be raised: each still
// leaves a part of the spell to the DM that the closed vocabulary cannot say (docs/DEBT.md, T306). This pins the tier
// and the shape that holds it, so a later change that really closes a gap has to raise the tier here on purpose.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";

const steps = (id) => SPELLS[id].def.effects ?? [];
const manualOf = (id) => steps(id).filter((st) => "manual" in st);

// id: [tier, has a manual step]
const HELD = {
  light: ["assist", false],              // colour, covering, a lit thing that changes hands (T300 (2), (3))
  "mage-armor": ["assist", false],       // a built character in armour is refused (#1564); a creature the engine does not know the armour of goes to the DM (T300 (9), T316)
  "mind-blank": ["assist", false],       // #1556: spells with `pry` are barred; features, monster abilities, items and Wish that sense or locate it are the DM's
  "detect-magic": ["assist", true],      // run by the engine since #1568; left: stat-block magic, magic the party does not know of (T320), what a wall is made of
  teleport: ["assist", true],            // an object carried, a Similar Area or Off Target arrival, a place off the map
  "mage-hand": ["assist", true],         // what the hand handles, 10 pounds
  scrying: ["manual", true],             // the save's modifiers, the sensor, a place beyond the map
  "detect-thoughts": ["manual", true],   // Sense Thoughts has no `sense`; what a probe learns
  "disguise-self": ["manual", true],     // no step holds an appearance; the Study action's check
  prestidigitation: ["manual", true],    // a choice among minor effects
};

test("the Warden's non-auto spells keep the tier the engine can honestly run", () => {
  for (const [id, [tier, manual]] of Object.entries(HELD)) {
    const d = SPELLS[id]?.def;
    assert.ok(d, `${id} is entered`);
    assert.equal(d.tier, tier, `${id} tier`);
    assert.equal(d.checked, true, `${id} checked`);
    assert.equal(manualOf(id).length > 0, manual, `${id} manual step`);
  }
});

test("an auto spell has no manual step, a manual one has: the linter's rule that holds these tiers", () => {
  for (const id of Object.keys(HELD)) {
    const d = SPELLS[id].def;
    if (d.tier === "auto") assert.equal(manualOf(id).length, 0, id);
    if (d.tier === "manual") assert.ok(manualOf(id).length > 0, id);
  }
});

test("Mind Blank (#1556): the two immunities and the shield from spells that pry; what is left (features, items, Wish) holds it at assist", () => {
  const mods = steps("mind-blank").map((st) => st.modifier);
  assert.deepEqual(mods.map((m) => [m.on, m.op]), [["damage.taken", "immune"], ["condition", "immune"], ["pry", "immune"]]);
  assert.match(SPELLS["mind-blank"].def.text, /features, monster abilities and items that sense or locate it, and Wish/);
  for (const id of ["scrying", "detect-thoughts"]) assert.ok(SPELLS[id].def.pry, `${id} is a spell Mind Blank bars`);
});

test("Detect Thoughts and Scrying still have only a manual step: `sense` is traps or magic, and a save has one fixed DC", () => {
  for (const id of ["detect-thoughts", "scrying", "disguise-self", "prestidigitation"]) {
    assert.equal(steps(id).length, 1, id);
    assert.equal(manualOf(id).length, 1, id);
  }
});

test("Detect Magic (#1568): the engine runs the sense for the duration and the aura; the spell's manual step keeps what is left to the DM", () => {
  assert.deepEqual(steps("detect-magic").filter((st) => "sense" in st), [{ sense: "magic", feet: 30 }]);
  const left = manualOf("detect-magic")[0].manual;
  assert.match(left, /stat block/, "magic in a monster's stat block");
  assert.match(left, /the party does not know of/, "magic on a creature or thing the party does not know of (DEBT T320)");
  assert.match(left, /1 foot of stone, dirt or wood, 1 inch of metal, or a thin sheet of lead/, "what a wall is made of");
});
