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

// ---------- (4) the linter's and the reader's dice messages give the reason ----------
import { CONTENT, SPELLS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintEntry } from "../src/content/schema.js";

const setAll = (o, key, value) => { if (Array.isArray(o)) o.forEach((x) => setAll(x, key, value)); else if (o && typeof o === "object") { if (typeof o[key] === "string") o[key] = value; Object.values(o).forEach((x) => setAll(x, key, value)); } return o; };
test("the linter says why dice are refused for a count or a bound, as a typed record's attack does", () => {
  const sp = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "1000d6");
  assert.ok(lintEntry("spells", sp, { strict: false }).some((m) => /damage "1000d6" is not dice like 2d6\+3 \(1,000 dice; the most is 999\)$/.test(m)));
  const cure = setAll(structuredClone(SPELLS["cure-wounds"].def), "heal", "1d1000");
  const lint = lintEntry("spells", cure, { strict: false });
  assert.ok(lint.some((m) => /heal "1d1000" is not dice like 2d8 \(dice of 1,000 sides; the most is 999\)$/.test(m)), lint.join(" | "));
  assert.ok(lint.some((m) => /`higher\.slot\.heal` must be dice \(dice of 1,000 sides; the most is 999\)$/.test(m)), lint.join(" | "));
  const sword = { ...structuredClone(CONTENT.weapons.longsword), damage: "1d8+5000" };
  assert.ok(lintEntry("weapons", sword, { strict: false }).some((m) => /damage "1d8\+5000" is not dice \(adds 5,000; the most is 999\)$/.test(m)));
  // No reason is invented where the count and the bounds are not the trouble.
  const odd = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "lots");
  assert.ok(lintEntry("spells", odd, { strict: false }).some((m) => /damage "lots" is not dice like 2d6\+3$/.test(m)));
});
test("the reader says the same reason", () => {
  const sp = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "1000d6");
  assert.ok(readEntry("spells", sp, { srd: CONTENT }).problems.some((m) => /the damage is not dice like 2d6\+3 \(1,000 dice; the most is 999\)\.$/.test(m)));
  const cure = setAll(structuredClone(SPELLS["cure-wounds"].def), "heal", "1d1000");
  assert.ok(readEntry("spells", cure, { srd: CONTENT }).problems.some((m) => /the healing is not dice \(dice of 1,000 sides; the most is 999\)\.$/.test(m)));
  const sword = { ...structuredClone(CONTENT.weapons.longsword), damage: "1000d6", versatile: "1d10+5000" };
  const r = readEntry("weapons", sword, { srd: CONTENT }).problems;
  assert.ok(r.includes("The damage is not dice like 1d8 (1,000 dice; the most is 999), or a whole number."), r.join(" | "));
  assert.ok(r.includes("`versatile` is not dice (adds 5,000; the most is 999)."), r.join(" | "));
  const odd = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "lots");
  assert.ok(readEntry("spells", odd, { srd: CONTENT }).problems.some((m) => /the damage is not dice like 2d6\+3\.$/.test(m)));
});
