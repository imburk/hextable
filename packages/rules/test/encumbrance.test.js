// Declared table rules and Encumbrance (#2378; docs/specs/rules-expansion.md, Decision 8 and R12).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, SETTINGS, SETTING_TEXT } from "../src/engine.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack, RULE_POINTS } from "../src/content/schema.js";
import { SETTING_FIELDS } from "../src/view-fields.js";
import { tableRule } from "../src/tablerules.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r.events; };

// ---------- declaration ----------
test("the linter holds a declared table rule to its shape", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const good = PACKS[0].tableRules[0];
  const lint = (...list) => lintPack({ ...PACKS[0], tableRules: list }).filter((p) => p.startsWith("tableRules")).join(" | ");
  assert.equal(lint(good), "");
  assert.match(lint({ ...good, extra: 1 }), /"extra" is not something a table rule has/);
  assert.match(lint(good, { ...good, point: "spell.materials" }), /duplicate id/);
  assert.match(lint(good, { ...good, id: "other" }), /another rule is at the point "carry"/);
  assert.match(lint({ ...good, point: "flight" }), /point is one of carry, spell\.materials/);
  assert.match(lint({ ...good, choices: good.choices.slice(0, 1) }), /at least two choices/);
  assert.match(lint({ ...good, default: "none" }), /default is one of its choices/);
  assert.match(lint({ ...good, choices: [good.choices[0], { id: "x", name: "X" }] }), /a choice is \{ id, name, text \}/);
  assert.deepEqual(RULE_POINTS, ["carry", "spell.materials"]);
});

test("a declared rule is a setting: no built-in id, sent to players, set by the setting action, absent means the default", () => {
  for (const r of Object.values(CONTENT.tableRules)) {
    assert.deepEqual([...SETTINGS[r.id]].sort(), r.choices.map((c) => c.id).sort(), `${r.id}: no built-in setting has this id`);
    assert.equal(SETTINGS[r.id][0], r.default);
    for (const c of r.choices) assert.equal(SETTING_TEXT[r.id][c.id], c.text);
    assert.equal(SETTING_FIELDS[r.id], "sent", `view-fields.js lists ${r.id}`);
  }
  const s = newGame(5);
  assert.equal(s.settings.encumbrance, undefined);
  assert.equal(tableRule(s, "encumbrance"), "off");
  must(s, { type: "setting", key: "encumbrance", value: "strict" });
  assert.equal(tableRule(s, "encumbrance"), "strict");
  assert.equal(apply(s, { type: "setting", key: "encumbrance", value: "heavy" }, DM).ok, false);
});
