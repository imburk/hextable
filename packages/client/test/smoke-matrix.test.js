// Every pass in the smoke registry (scripts/smoke.mjs) runs in exactly one job of CI's matrix (.github/workflows/smoke.yml),
// and the jobs list nothing the registry does not know. A new pass cannot be left out again (#478).
// The files are read as text: smoke.mjs runs a browser when imported.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = (p) => fileURLToPath(new URL("../../../" + p, import.meta.url));

function registry() {
  const src = readFileSync(root("scripts/smoke.mjs"), "utf8");
  const body = src.match(/const REGISTRY = \{\n([\s\S]*?)\n\};/);
  assert.ok(body, "REGISTRY not found in scripts/smoke.mjs");
  const out = new Map();
  for (const m of body[1].matchAll(/^\s*'?([\w-]+)'?:\s*\[([^\]]*)\]/gm)) {
    out.set(m[1], [...m[2].matchAll(/'([^']+)'/g)].map((f) => f[1]));
  }
  return out;
}

// The bins of smoke.yml: `- {group: g01, minutes: 20.2, timeout: 36, passes: 'a b c'}`, one job each.
function bins() {
  const src = readFileSync(root(".github/workflows/smoke.yml"), "utf8");
  const out = [];
  for (const m of src.matchAll(/^\s*- \{group: ([\w-]+), minutes: ([\d.]+), timeout: (\d+), passes: '([^']*)'\}/gm)) {
    out.push({ group: m[1], minutes: Number(m[2]), timeout: Number(m[3]), passes: m[4].split(/\s+/).filter(Boolean) });
  }
  assert.ok(out.length > 0, "no bins (matrix.include) found in smoke.yml");
  // The file is read as text, so check the one YAML shape that text matching cannot see: each bin is indented under `include:`
  // (a bin at or left of `include:` is a YAML error that GitHub reports only when the workflow runs).
  const inc = src.match(/^( *)include:\s*$/m);
  assert.ok(inc, "matrix.include not found in smoke.yml");
  for (const m of src.matchAll(/^( *)- \{group: /gm)) assert.ok(m[1].length > inc[1].length, "a bin is not indented under include:");
  return out;
}

test("every registry entry runs in exactly one job, and the jobs run nothing else", () => {
  const reg = [...registry().keys()].sort();
  const all = bins().flatMap((b) => b.passes);
  const seen = new Map();
  for (const n of all) seen.set(n, (seen.get(n) ?? 0) + 1);
  for (const [n, c] of seen) assert.equal(c, 1, `${n} runs in ${c} jobs`);
  assert.deepEqual([...seen.keys()].filter((n) => !reg.includes(n)), [], "a job names a pass the registry does not know");
  assert.deepEqual(reg.filter((n) => !seen.has(n)), [], "a pass runs in no job");
});

test("the jobs are named once and their timeouts leave room for the planned minutes", () => {
  const b = bins();
  assert.equal(new Set(b.map((x) => x.group)).size, b.length, "a group name is used twice");
  for (const x of b) assert.ok(x.passes.length > 0 && x.timeout > x.minutes, `${x.group}: timeout ${x.timeout} against ${x.minutes} planned`);
});

test("every pass file is run by some registry entry, and a split pass is covered by its parts", () => {
  const used = new Set([...registry().values()].flat());
  const shared = new Set(["lib", "homebrew"]);        // helpers: lib.mjs, and the code the homebrew-<part> files call
  const files = readdirSync(root("scripts/smoke")).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4));
  for (const f of files) if (!shared.has(f)) assert.ok(used.has(f), `scripts/smoke/${f}.mjs is in no registry entry`);
  const parts = files.filter((f) => f.startsWith("homebrew-"));
  assert.ok(parts.length > 1, "homebrew is split into parts");
  const src = readFileSync(root("scripts/smoke/homebrew.mjs"), "utf8");
  const listed = [...src.matchAll(/^  (\w+): async \(browser, url\)/gm)].map((m) => "homebrew-" + m[1]).sort();
  assert.deepEqual(listed, parts.sort(), "homebrew.mjs's parts and the homebrew-*.mjs files differ");
});

test("every registry entry names pass files that exist", () => {
  for (const [name, files] of registry()) {
    assert.ok(files.length > 0, `${name} has no files`);
    for (const f of files) assert.ok(existsSync(root(`scripts/smoke/${f}.mjs`)), `${name}: scripts/smoke/${f}.mjs is missing`);
  }
});
