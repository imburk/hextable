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

test("companions, classes and drawer are each alone; meld, legendary, wallpick, bring and standin share only short bins", () => {
  const b = bins();
  const binOf = (n) => b.find((x) => x.passes.includes(n));
  for (const n of ["companions", "classes", "drawer"]) assert.deepEqual(binOf(n).passes, [n], `${n} is not alone in its bin`);
  const shortNames = ["meld", "legendary", "wallpick", "bring", "standin"];
  const shortBins = new Set(shortNames.map((n) => binOf(n).group));
  assert.ok(shortBins.size <= 2, "the short passes are in more than two bins");
  for (const g of shortBins) {
    const bin = b.find((x) => x.group === g);
    assert.ok(bin.passes.every((n) => shortNames.includes(n)), `${g} holds a pass that is not a short one`);
    assert.ok(bin.minutes <= 10, `${g} is not short`);
  }
});

test("the bins are 10 to 12 minutes of passes (a bin is `minutes` less 0.5 overhead): none over 16, and only a lone pass is over 12", () => {
  for (const x of bins()) assert.ok(x.minutes <= 16 && (x.minutes <= 12.5 || x.passes.length === 1), `${x.group}: ${x.minutes} minutes for ${x.passes.length} passes`);
});

test("smoke.yml and ci.yml skip a tree already tested: a `tree` job gates the smoke, stress and rest jobs, and `check` still requires the rest", () => {
  const smoke = readFileSync(root(".github/workflows/smoke.yml"), "utf8");
  const ci = readFileSync(root(".github/workflows/ci.yml"), "utf8");
  for (const [name, src] of [["smoke.yml", smoke], ["ci.yml", ci]]) {
    assert.match(src, /^  tree:\n(?:.*\n)*?    outputs:\n      tested: /m, `${name}: no tree job with a tested output`);
    assert.match(src, /fetch-depth: 2/, `${name}: the tree job needs fetch-depth: 2`);
    assert.match(src, /HEAD\^\{tree\}/, `${name}: HEAD's tree is not read`);
    assert.match(src, /HEAD\^2\^\{tree\}/, `${name}: the second parent's tree is not read`);
  }
  const gate = "if: needs.tree.outputs.tested != 'true'";
  assert.equal(smoke.split(gate).length - 1, 2, "smoke.yml: the matrix job and the fast job are not both gated");
  assert.equal(ci.split(gate).length - 1, 2, "ci.yml: stress and rest are not both gated");
  assert.match(ci, /^  build:\n    runs-on/m, "build must not be gated");
  assert.match(ci, /^  check:\n    name: check\n    if: always\(\)\n    needs: \[tree, stress, rest, build\]/m, "check keeps its name, always() and needs the tree job");
  for (const f of ["docker.yml", "pages.yml"]) assert.ok(!/needs\.tree/.test(readFileSync(root(".github/workflows/" + f), "utf8")), `${f} must not depend on the tree job`);
});

// There is no YAML parser here (no dependencies), so check the shape that a mistake breaks: it is read as text, per workflow file.
test("every workflow file has the shape GitHub needs: no tabs, one jobs: block, jobs indented under it, each needs: naming a job of the file", () => {
  const dir = root(".github/workflows");
  const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
  assert.ok(files.length >= 5, "workflow files not found");
  for (const f of files) {
    const src = readFileSync(dir + "/" + f, "utf8");
    assert.ok(!/\t/.test(src), `${f}: a tab`);
    assert.equal(src.split("\n").filter((l) => /^jobs:\s*$/.test(l)).length, 1, `${f}: not exactly one top-level jobs:`);
    const body = src.split(/^jobs:\s*$/m)[1];
    const ids = [...body.matchAll(/^  ([\w-]+):\s*$/gm)].map((m) => m[1]);
    assert.ok(ids.length > 0, `${f}: no job indented two spaces under jobs:`);
    for (const l of body.split("\n")) if (/^\S/.test(l) && !/^#/.test(l)) assert.fail(`${f}: a line at the left edge after jobs: (${l.slice(0, 40)})`);
    for (const m of body.matchAll(/^    needs:\s*(.*)$/gm)) {
      for (const n of m[1].replace(/[\[\]]/g, "").split(",").map((x) => x.trim()).filter(Boolean)) assert.ok(ids.includes(n), `${f}: needs: ${n} is not a job`);
    }
    for (const m of body.matchAll(/^( *)- \{group: /gm)) assert.ok(m[1].length >= 10, `${f}: a matrix entry is not indented under include:`);
  }
});

test("the jobs are named once and their timeouts leave room for the planned minutes", () => {
  const b = bins();
  assert.equal(new Set(b.map((x) => x.group)).size, b.length, "a group name is used twice");
  for (const x of b) assert.ok(x.passes.length > 0 && x.timeout > x.minutes, `${x.group}: timeout ${x.timeout} against ${x.minutes} planned`);
});

test("every pass file is run by some registry entry, and a split pass is covered by its parts", () => {
  const used = new Set([...registry().values()].flat());
  const shared = new Set(["lib", "homebrew", "nexttarget", "hitcard", "shieldcard", "counterspellcard"]);        // helpers: lib.mjs, the code the homebrew-<part> files call, nexttarget.mjs (aimrange.mjs runs it, #1765) and hitcard.mjs (reactions.mjs runs it, #1819: the registry in scripts/smoke.mjs was not among that issue's files) and shieldcard.mjs (the same, #1850)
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

// #1717: the triggers, the full/fast split and the one retry.
test("smoke.yml runs nightly and on demand, and a pull request's paths cover what the full matrix is for", () => {
  const src = readFileSync(root(".github/workflows/smoke.yml"), "utf8");
  assert.match(src, /^  schedule:\s*\n\s+- cron: '\d+ \d+ \* \* \*'/m, "no nightly schedule");
  assert.match(src, /^  workflow_dispatch:/m, "no workflow_dispatch");
  const on = src.split(/^jobs:\s*$/m)[0].split(/^on:\s*$/m)[1];
  for (const p of ["packages/client/**", "packages/server/**", "packages/rules/src/**", "scripts/smoke.mjs", "scripts/smoke/**", "scripts/build.mjs", "assets/**", "package.json", ".github/workflows/smoke.yml"]) {
    assert.ok(on.includes(`- '${p}'`), `pull_request paths lack ${p}`);
  }
});

test("a rules-only pull request runs the fast smoke (base and actionpanel); the matrix and the fast job both wait for the scope job", () => {
  const src = readFileSync(root(".github/workflows/smoke.yml"), "utf8");
  const reg = registry();
  const fast = src.split(/^  smoke-fast:\s*$/m)[1];
  assert.ok(fast, "no smoke-fast job");
  assert.match(fast, /for name in base actionpanel; do/);
  assert.match(fast, /SMOKE_ONLY='base actionpanel'/);
  assert.ok(reg.has("base") && reg.has("actionpanel"));
  const matrixJob = src.split(/^  smoke:\s*$/m)[1].split(/^  smoke-fast:\s*$/m)[0];
  assert.match(matrixJob, /needs: \[tree, scope\]/);
  assert.match(matrixJob, /needs\.scope\.outputs\.full == 'true'/);
  assert.match(fast, /needs: \[tree, scope\]/);
  assert.match(fast, /needs\.scope\.outputs\.full != 'true'/);
  assert.match(src, /git diff --name-only/, "the scope job does not diff the pull request's files");
  // The full list in the scope job matches the issue's list.
  for (const p of ["packages/client/", "packages/server/", "scripts/smoke\\.mjs", "scripts/smoke/", "scripts/build\\.mjs", "assets/", "package\\.json", "smoke\\.yml"]) {
    assert.ok(src.includes(p), `the scope job's full list lacks ${p}`);
  }
});

test("a failed pass is retried once: the runner reads SMOKE_RETRY, and both smoke jobs set it", () => {
  const src = readFileSync(root(".github/workflows/smoke.yml"), "utf8");
  assert.equal((src.match(/SMOKE_RETRY=1 /g) ?? []).length, 2, "the matrix job and the fast job each set SMOKE_RETRY=1");
  const run = readFileSync(root("scripts/smoke.mjs"), "utf8");
  assert.match(run, /SMOKE_RETRY === '1'/);
  assert.ok(run.includes("smoke: RETRY ${name} ok"), "the log line for a retry that passed");
});
