// A merge that mangles an appended spec section repeats headings or list items (#1184). Every docs/specs/*.md has no
// `##`/`###` heading twice and no numbered item line longer than 60 characters twice verbatim (short items such as
// "1. **Tests.**" legitimately repeat, so they are not counted; fenced code is skipped). Also run by scripts/preflight.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { specDupes, specDupeProblems, SPEC_ALLOWED as ALLOWED } from "../../../scripts/preflight.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));


test("no spec repeats a heading or a long numbered item", () => {
  assert.deepEqual(specDupeProblems(root, ALLOWED), []);
});

test("a spec with one section duplicated fails the check", () => {
  const spec = readFileSync(`${root}docs/specs/rules-expansion.md`, "utf8");
  assert.deepEqual(specDupes(spec), []);
  const start = spec.indexOf("\n## ");
  const end = spec.indexOf("\n## ", start + 1);
  const section = spec.slice(start, end);
  const bad = specDupes(spec + section);
  assert.ok(bad.some((d) => d.kind === "heading" && d.lines.length === 2));
  assert.ok(readdirSync(`${root}docs/specs`).length > 0);
});

test("a section spliced into another's middle breaks the numbering", () => {
  const spec = "## A\n\n1. first\n2. second\n3. third\n\n## B\n\n1. b one\n2. b two\n";
  assert.deepEqual(specDupes(spec), []);
  const spliced = "## A\n\n1. first\n2. second\n" + "1. b one\n2. b two\n".replace("1. ", "7. ") + "3. third\n";
  assert.deepEqual(specDupes(spliced).map((d) => d.kind), ["order", "order"]);
  assert.deepEqual(specDupes("## A\n```\n1. x\n5. y\n```\n1. a\n\nprose\n2. b\n"), []);
});

test("items: long repeats count, short ones and fenced code do not", () => {
  const long = "1. " + "x".repeat(70);
  assert.equal(specDupes(`${long}\n\ntext\n${long}\n`)[0].kind, "item");
  assert.deepEqual(specDupes("1. **Tests.**\n1. **Tests.**\n"), []);
  assert.deepEqual(specDupes("```\n## A\n## A\n```\n"), []);
  assert.deepEqual(specDupes("## A\n## A\n", ["A"]), []);
});
