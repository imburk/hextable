// The scope check of scripts/preflight.mjs (#1351): a change's files against the file list of its issue. Fixtures only, never the
// network: the issue reader is injected.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileListOf, inFileList, issuesOfBranch, scopeCheck } from "../../../scripts/preflight.mjs";

const BODY = [
  "Owner's ruling.",
  "",
  "**Files:** `scripts/preflight.mjs`, a test under `packages/rules/test/` or `scripts/x/**`, `docs/DEBT.md` only if needed.",
  "",
  "**Tests:** parse `not/a/file.js` bodies.",
  "",
  "**Files** (second paragraph)",
  "`packages/client/*.js` and `AGENTS.md`",
].join("\n");

const read = (map) => (n) => { if (!(n in map)) throw new Error("HTTP 404: Not Found"); return map[n]; };

test("the list is every backticked path of the Files paragraphs, and nothing from other paragraphs", () => {
  const l = fileListOf(BODY);
  assert.deepEqual(l, ["scripts/preflight.mjs", "packages/rules/test/", "scripts/x/**", "docs/DEBT.md", "packages/client/*.js", "AGENTS.md"]);
  assert.ok(!l.includes("not/a/file.js"));
  assert.deepEqual(fileListOf("**Filesystem** `a.js`\n\nFiles: `b.js`"), [], "only `**Files:**` and `**Files**` open a paragraph");
  assert.deepEqual(fileListOf("x\n**Files:** `a.js`\n`b.js`\n\n`c.js`"), ["a.js", "b.js"], "a line opens it and a blank line closes it");
  assert.deepEqual(fileListOf(null, ""), []);
});

test("a path, a folder and a glob each match as the issue means them", () => {
  const l = fileListOf(BODY);
  assert.ok(inFileList("scripts/preflight.mjs", l));
  assert.ok(inFileList("packages/rules/test/deep/new.test.js", l), "a folder takes every file under it");
  assert.ok(inFileList("scripts/x/a/b.mjs", l), "** crosses folders");
  assert.ok(inFileList("packages/client/app.js", l) && !inFileList("packages/client/sub/app.js", l), "* stays within one part");
  assert.ok(!inFileList("scripts/preflight.mjs.bak", l) && !inFileList("packages/rules/src/engine.js", l));
  assert.ok(!inFileList("packages/rules/testing/x.js", l), "a folder entry matches whole path parts");
});

test("a file in the list passes, the map is always allowed", () => {
  const r = scopeCheck(["scripts/preflight.mjs", "packages/rules/test/a.test.js", "scripts/preflight-map.json"], { issues: [7], read: read({ 7: { body: BODY } }) });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.problems, []);
});

test("a file outside the list fails, one line each", () => {
  const r = scopeCheck(["scripts/preflight.mjs", "packages/rules/src/engine.js", "docs/ROADMAP.md"], { issues: [7], read: read({ 7: { body: BODY } }) });
  assert.equal(r.status, "fail");
  assert.deepEqual(r.problems, ["scope: packages/rules/src/engine.js is not in #7's file list", "scope: docs/ROADMAP.md is not in #7's file list"]);
});

test("a lead comment that starts **Files** adds to the list, any other comment does not", () => {
  const issue = { body: BODY, comments: ["**Files** (added) `packages/server/src/x.js`", "also touch `packages/rules/src/engine.js`\n\n**Files:** `nope.js`"] };
  const r = scopeCheck(["packages/server/src/x.js", "packages/rules/src/engine.js", "nope.js"], { issues: [7], read: read({ 7: issue }) });
  assert.deepEqual(r.problems, ["scope: packages/rules/src/engine.js is not in #7's file list", "scope: nope.js is not in #7's file list"]);
});

test("a branch name picks the issues; no number skips with one line; --no-scope says it skipped", () => {
  assert.deepEqual(issuesOfBranch("1350-hit-die-size"), [1350]);
  assert.deepEqual(issuesOfBranch("train-1340-1342-quick-fixes"), [1340, 1342]);
  assert.deepEqual(issuesOfBranch("origin/12-rate-limiting"), [12]);
  assert.deepEqual(issuesOfBranch("main"), []);
  assert.deepEqual(issuesOfBranch("fix-1350"), []);
  assert.deepEqual(issuesOfBranch("HEAD"), []);
  const never = () => { throw new Error("must not read"); };
  const s = scopeCheck(["anything.js"], { branch: "main", read: never });
  assert.equal(s.status, "skip");
  assert.match(s.note, /^scope: no issue number in branch "main"/);
  assert.deepEqual(s.problems, []);
  const o = scopeCheck(["anything.js"], { branch: "1-x", noScope: true, read: never });
  assert.equal(o.status, "off");
  assert.match(o.note, /--no-scope/);
});

test("the branch number is read, --issue wins over it, and a train is the union of its issues", () => {
  const rd = read({ 1: { body: "**Files:** `a.js`" }, 2: { body: "**Files:** `b.js`" }, 9: { body: "**Files:** `z.js`" } });
  assert.equal(scopeCheck(["a.js"], { branch: "1-x", read: rd }).status, "ok");
  assert.equal(scopeCheck(["a.js"], { branch: "1-x", issues: [9], read: rd }).status, "fail");
  assert.equal(scopeCheck(["a.js", "b.js"], { branch: "train-1-2-x", read: rd }).status, "ok");
  assert.deepEqual(scopeCheck(["c.js"], { branch: "train-1-2-x", read: rd }).problems, ["scope: c.js is not in #1/#2's file list"]);
});

test("an issue that cannot be read fails with the reason and how to skip it", () => {
  const r = scopeCheck(["a.js"], { issues: [404], read: read({}) });
  assert.equal(r.status, "fail");
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /^scope: cannot read #404 \(HTTP 404: Not Found\).*--no-scope/);
  const g = scopeCheck(["a.js"], { issues: [5], read: () => { throw new Error("gh is not installed"); } });
  assert.match(g.problems[0], /gh is not installed/);
});

test("an issue with no Files paragraph fails once, never passes silently", () => {
  const r = scopeCheck(["a.js", "b.js"], { issues: [5], read: read({ 5: { body: "Do a thing.", comments: ["looks good"] } }) });
  assert.equal(r.status, "fail");
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /^scope: #5 has no \*\*Files:\*\* paragraph/);
});
