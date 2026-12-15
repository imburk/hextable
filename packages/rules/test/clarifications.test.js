// The spell card's clarifications (content/clarifications.js): a data file kept apart from the SRD entries. Not SRD text, not rules; no engine code reads it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PACKS } from "../src/content/index.js";
import { CLARIFICATIONS } from "../src/content/clarifications.js";
import { lintClarifications, CLARIFICATION_BY } from "../src/content/schema.js";

const ids = PACKS[0].spells.map((s) => s.id);
const good = { by: "common", text: "A plain sentence." };

test("the shipped clarifications pass their checker", () => {
  assert.deepEqual(lintClarifications(CLARIFICATIONS, ids), []);
  assert.ok(Object.keys(CLARIFICATIONS).length >= 20);
});

test("the checker refuses an unknown spell id, an unknown by, an empty or over-long text, a seventh line", () => {
  const bad = (t) => lintClarifications(t, ids).join("\n");
  assert.match(bad({ "no-such-spell": [good] }), /not a spell in the pack/);
  assert.match(bad({ fireball: [{ by: "rumour", text: "x" }] }), /"by" must be one of/);
  assert.match(bad({ fireball: [{ by: "open", text: "" }] }), /needs a text/);
  assert.match(bad({ fireball: [{ by: "open", text: "   " }] }), /needs a text/);
  assert.match(bad({ fireball: [{ by: "open", text: "x".repeat(241) }] }), /241 letters, at most 240/);
  assert.deepEqual(lintClarifications({ fireball: [{ by: "open", text: "x".repeat(240) }] }, ids), []);
  assert.match(bad({ fireball: Array.from({ length: 7 }, (_, i) => ({ by: "open", text: `line ${i}` })) }), /7 lines, at most 6/);
  assert.deepEqual(lintClarifications({ fireball: Array.from({ length: 6 }, (_, i) => ({ by: "open", text: `line ${i}` })) }, ids), []);
  assert.match(bad({ fireball: [] }), /needs a list/);
  assert.match(bad({ fireball: [{ ...good, extra: 1 }] }), /unknown field/);
  assert.match(bad({ fireball: [{ by: "open", text: "see https://example.com" }] }), /carries a link/);
  assert.match(bad({ fireball: [good, good] }), /same text twice/);
  assert.match(bad([]), /not a table/);
  assert.deepEqual(CLARIFICATION_BY, ["official", "common", "open"]);
});

test("the file is data only, says it is not SRD text and not rules, and nothing in the engine reads it", () => {
  const code = readFileSync(fileURLToPath(new URL("../src/content/clarifications.js", import.meta.url)), "utf8");
  assert.doesNotMatch(code.replace(/^\/\/.*$/gm, ""), /\bimport\b|=>|\bfunction\b/);
  assert.match(code.split("\n").slice(0, 8).join("\n"), /NOT SRD TEXT AND NOT RULES/);
  for (const f of ["engine.js", "effects.js", "view.js", "content/index.js"]) {
    assert.doesNotMatch(readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), "utf8"), /clarifications/i, f);
  }
});
