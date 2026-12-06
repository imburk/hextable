// scripts/preflight-map.json (the map scripts/preflight.mjs reads): every file it names exists, every smoke pass is in the
// registry of scripts/smoke.mjs, every line says when and why, and the glob matcher and the picker choose the right lines for
// fixed file lists. No git calls: CI checks out one commit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { globMatch, parseRegistry, pick, refsOf, failuresOf, addedLines, patternFired } from "../../../scripts/preflight.mjs";

const root = (p) => fileURLToPath(new URL("../../../" + p, import.meta.url));
const map = JSON.parse(readFileSync(root("scripts/preflight-map.json"), "utf8"));
const registry = parseRegistry(readFileSync(root("scripts/smoke.mjs"), "utf8"));

test("the map is an array of lines with when, tests, smoke and why", () => {
  assert.ok(Array.isArray(map) && map.length > 0);
  map.forEach((l, i) => {
    assert.ok(Array.isArray(l.when) && l.when.length > 0 && l.when.every((g) => typeof g === "string"), `line ${i + 1}: when`);
    assert.ok(typeof l.why === "string" && l.why.length > 0, `line ${i + 1}: why`);
    assert.ok(Array.isArray(l.tests ?? []) && Array.isArray(l.smoke ?? []), `line ${i + 1}: tests and smoke are arrays`);
    assert.ok((l.tests?.length || 0) + (l.smoke?.length || 0) > 0, `line ${i + 1}: picks nothing`);
  });
});

test("a line's optional pattern is a string or a list of strings that compile", () => {
  map.forEach((l, i) => {
    if (l.pattern == null) return;
    const ps = [].concat(l.pattern);
    assert.ok(ps.length > 0 && ps.every((p) => typeof p === "string"), `line ${i + 1}: pattern is a string or a list of strings`);
    for (const p of ps) assert.doesNotThrow(() => new RegExp(p), `line ${i + 1}: /${p}/ compiles`);
  });
});

test("every test file in the map exists", () => {
  for (const [i, l] of map.entries()) for (const t of l.tests || []) assert.ok(existsSync(root(t)), `line ${i + 1}: ${t} is missing`);
});

test("every smoke pass in the map is a key of the smoke REGISTRY", () => {
  assert.ok(registry.size > 20, "REGISTRY not read");
  for (const [i, l] of map.entries()) for (const s of l.smoke || []) assert.ok(registry.has(s), `line ${i + 1}: smoke pass ${s} is not in the registry`);
});

test("the glob matcher", () => {
  assert.ok(globMatch("packages/rules/src/engine/**", "packages/rules/src/engine/casting.js"));
  assert.ok(!globMatch("packages/rules/src/engine/**", "packages/rules/src/engine.js"));
  assert.ok(globMatch("packages/rules/src/**/*.js", "packages/rules/src/zones.js"));
  assert.ok(globMatch("packages/rules/src/**/*.js", "packages/rules/src/content/srd52/spells-1.js"));
  assert.ok(globMatch("packages/rules/src/content/srd52/spells-*.js", "packages/rules/src/content/srd52/spells-8.js"));
  assert.ok(!globMatch("packages/rules/src/content/srd52/spells-*.js", "packages/rules/src/content/srd52/spells/x.js"));
  assert.ok(globMatch("scripts/smoke/homebrew*.mjs", "scripts/smoke/homebrew-pack.mjs"));
  assert.ok(!globMatch("packages/client/*.js", "packages/client/test/a.test.js"));
  assert.ok(globMatch("a.b/c", "a.b/c") && !globMatch("a.b/c", "aXb/c"));
});

const lineOf = (name) => (picked) => picked.tests.get(name);
const picked = (changed, refs = new Map()) => pick(changed, { map, registry, refs });

test("a schema or effects change picks the zone, area and reader pins", () => {
  const p = picked(["packages/rules/src/effects.js"]);
  for (const t of ["zone-caster", "dryrun-areas", "homebrew-subclass-zone", "reader", "dryrun", "homebrew-subclass"]) assert.ok(lineOf(`packages/rules/test/${t}.test.js`)(p), t);
  assert.ok(!p.smoke.has("homebrew-solo"));
});

test("a sample-pack change picks the homebrew passes; a new action picks the history and hidden-ids tests", () => {
  const p = picked(["packages/rules/test/fixtures/sample-pack.json"]);
  assert.deepEqual([...p.smoke.keys()], ["homebrew-solo", "homebrew-table", "homebrew-subclass", "homebrew-choice"]);
  const q = picked(["packages/rules/src/history.js"]);
  for (const t of ["history", "hidden-ids", "apply-terrain"]) assert.ok(q.tests.has(`packages/rules/test/${t}.test.js`), t);
  assert.ok(q.tests.has("packages/client/test/feedback.test.js"));
});

test("a smoke file picks the passes that list it, a changed smoke registry picks the matrix test", () => {
  const fake = new Map([["a", ["x", "y"]], ["b", ["y"]], ["c", ["z"]]]);
  const p = pick(["scripts/smoke/y.mjs"], { map: [], registry: fake, refs: new Map() });
  assert.deepEqual([...p.smoke.keys()], ["a", "b"]);
  assert.ok(picked(["scripts/smoke.mjs"]).tests.has("packages/client/test/smoke-matrix.test.js"));
});

test("a changed smoke pass, the runner or a shared helper picks a smoke pass (#1396)", () => {
  assert.ok(registry.has("mychars") && registry.has("base"));
  assert.deepEqual([...picked(["scripts/smoke/mychars.mjs"]).smoke.keys()], ["mychars"]);
  assert.ok(picked(["scripts/smoke.mjs"]).smoke.has("base"));
  assert.ok(picked(["scripts/smoke/lib.mjs"]).smoke.has("base"));
  assert.ok(picked(["scripts/smoke/lib-extra.mjs"]).smoke.has("base"));
});

test("a module is picked through the tests that import it, unless it is a hub", () => {
  const refs = new Map();
  refs.set("packages/rules/test/one.test.js", ["packages/rules/src/zones.js"]);
  for (let i = 0; i < 20; i++) refs.set(`packages/rules/test/hub${i}.test.js`, ["packages/rules/src/hubby.js"]);
  const p = pick(["packages/rules/src/zones.js", "packages/rules/src/hubby.js"], { map: [], registry, refs });
  assert.deepEqual([...p.tests.keys()], ["packages/rules/test/one.test.js"]);
  assert.ok(p.hubs.has("packages/rules/src/hubby.js"));
});

test("refsOf resolves quoted relative paths from the test's folder", () => {
  const r = refsOf("packages/rules/test/a.test.js", `import { x } from "../src/zones.js"; readFileSync(join(d, './fixtures/sample-pack.json'))`);
  assert.deepEqual(r.sort(), ["packages/rules/src/zones.js", "packages/rules/test/fixtures/sample-pack.json"]);
});

test("failuresOf keeps names and the first line of an error, nothing more", () => {
  const tap = ["not ok 1 - the thing", "  ---", "  failureType: 'testCodeFailure'", "  error: |-", "    Expected values to be strictly equal:", "    + actual", "  ---", "ok 2 - fine"].join("\n");
  assert.deepEqual(failuresOf(tap), ["the thing: Expected values to be strictly equal:"]);
});

test("a spell file or ai.js picks the casting AI's pinned list; a workflow file picks the shape check", () => {
  for (const f of ["packages/rules/src/content/srd52/spells-3.js", "packages/rules/src/ai.js"]) assert.ok(picked([f]).tests.has("packages/rules/test/ai-casting.test.js"), f);
  assert.ok(picked([".github/workflows/ci.yml"]).tests.has("packages/client/test/smoke-matrix.test.js"));
  assert.ok(!picked(["packages/rules/src/content/srd52/monsters-1.js"]).tests.has("packages/rules/test/ai-casting.test.js"));
});

test("a map line with a pattern fires only when an added line of a file it matched has it", () => {
  const diff = ["diff --git a/a.js b/a.js", "--- a/a.js", "+++ b/a.js", "@@ -1 +1 @@", "-import x from './x.js';", "+const y = 1;", "diff --git a/b.js b/b.js", "--- a/b.js", "+++ b/b.js", "@@ -2,0 +3 @@", "+import z from './z.js';"].join("\n");
  const added = addedLines(diff);
  assert.deepEqual(added.get("a.js"), ["const y = 1;"]);
  assert.deepEqual(added.get("b.js"), ["import z from './z.js';"]);
  const line = { when: ["*.js"], tests: ["packages/rules/test/history.test.js"], pattern: ["HOMEBREW", "^import "] };
  assert.equal(patternFired(line, ["a.js"], added), null);
  assert.equal(patternFired(line, ["b.js"], added), "/^import /");
  assert.equal(patternFired({ when: ["*.js"] }, ["a.js"], added), "");
  assert.equal(patternFired(line, ["a.js"], null), "/HOMEBREW/");
  const run = (changed) => pick(changed, { map: [line], registry, refs: new Map(), added }).tests.get("packages/rules/test/history.test.js");
  assert.equal(run(["a.js"]), undefined);
  assert.deepEqual(run(["a.js", "b.js"]), ["map line 1 /^import /"]);
});
