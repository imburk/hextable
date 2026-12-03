// scripts/preflight.mjs picks tests that name a content entry whose lines a change touches (#1200). No git calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesOf, hunksOf, touchedIds, pick, ID_HUB } from "../../../scripts/preflight.mjs";

const base = `export const spells = [
  {
    id: "alpha", name: "Alpha",
    effects: [{ id: "inner", x: "{" }],
    text: "a } string",
  },
  {
    id: "beta", name: "Beta",
    // id: "ghost"
    text: "b",
  },
];
`;
const head = base.replace('text: "b",', 'text: "b changed",');
const diff = "@@ -10 +10 @@\n-    text: \"b\",\n+    text: \"b changed\",\n";

test("entriesOf finds the outermost object holding an id, ignoring strings, comments and nested ids", () => {
  assert.deepEqual(entriesOf(base), [{ id: "alpha", from: 2, to: 6 }, { id: "beta", from: 7, to: 11 }]);
});

test("touchedIds names only the entry whose lines changed", () => {
  assert.deepEqual([...touchedIds(base, head, hunksOf(diff))], ["beta"]);
  assert.deepEqual([...touchedIds("", head, [{ oldFrom: 0, oldCount: 0, newFrom: 1, newCount: 12 }])].sort(), ["alpha", "beta"]);
});

test("a changed spell picks the test that names it, not one that does not; a hub id is skipped and reported", () => {
  const texts = new Map([
    ["packages/rules/test/a.test.js", 'x("beta")'],
    ["packages/rules/test/b.test.js", "x('alpha')"],
    ["packages/rules/test/c.test.js", "betamax"],
  ]);
  const opts = { map: [], registry: new Map(), refs: new Map(), texts };
  const r = pick(["packages/rules/src/content/srd52/spells-1.js"], { ...opts, ids: new Map([["beta", "f"]]) });
  assert.deepEqual([...r.tests.keys()], ["packages/rules/test/a.test.js"]);
  assert.deepEqual(r.tests.get("packages/rules/test/a.test.js"), ["names entry beta"]);
  const hub = new Map();
  for (let i = 0; i <= ID_HUB; i++) hub.set(`packages/rules/test/h${i}.test.js`, 'x("goblin")');
  const h = pick([], { ...opts, texts: hub, ids: new Map([["goblin", "f"]]) });
  assert.equal(h.tests.size, 0);
  assert.equal(h.idHubs.get("goblin"), ID_HUB + 1);
});

test("an entry named as a key of an upper-case table (SPELLS.fly) is picked; a lower-case property or a longer name is not (#1210)", () => {
  const texts = new Map([
    ["packages/rules/test/a.test.js", "assert.equal(SPELLS.fly.def.tier, 'auto')"],
    ["packages/rules/test/b.test.js", "e.speeds.fly = 60"],
    ["packages/rules/test/c.test.js", "SPELLS.flyer"],
  ]);
  const r = pick(["packages/rules/src/content/srd52/spells-3.js"], { map: [], registry: new Map(), refs: new Map(), texts, ids: new Map([["fly", "f"]]) });
  assert.deepEqual([...r.tests.keys()], ["packages/rules/test/a.test.js"]);
});
