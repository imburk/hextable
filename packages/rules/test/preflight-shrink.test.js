// The doc-shrink check of scripts/preflight.mjs (#1984): a throwaway git repo, a base commit, and branches that cut a doc.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { shrinkProblems, shrinksOf } from "../../../scripts/preflight.mjs";

const doc = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "preflight-shrink-"));
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const put = (f, n) => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), doc(n)); };
  git("init", "-q", "-b", "main");
  put("docs/specs/big.md", 1000); put("docs/small.md", 100); put("AGENTS.md", 200); put("notes.md", 100);
  git("add", "-A"); git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "work");
  return { dir, git, put, commit: () => { git("add", "-A"); git("commit", "-qm", "work"); }, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a small cut and growth pass", () => {
  const r = repo();
  try {
    r.put("docs/specs/big.md", 960); r.put("docs/small.md", 120); r.commit();
    assert.deepEqual(shrinkProblems(r.dir, "origin/main"), []);
  } finally { r.done(); }
});

test("losing 41 lines of a big doc fails, naming the file and the counts", () => {
  const r = repo();
  try {
    r.put("docs/specs/big.md", 959); r.commit();
    const out = shrinkProblems(r.dir, "origin/main");
    assert.equal(out.length, 1);
    assert.match(out[0], /^shrink: docs\/specs\/big\.md goes from 1000 to 959 lines \(loses 41, 4%\)/);
    assert.match(out[0], /\*\*Shrinks:\*\* docs\/specs\/big\.md/);
  } finally { r.done(); }
});

test("losing more than 15% of a small doc fails, in the working tree too", () => {
  const r = repo();
  try {
    r.put("docs/small.md", 80);   // uncommitted
    const out = shrinkProblems(r.dir, "origin/main");
    assert.equal(out.length, 1);
    assert.match(out[0], /docs\/small\.md goes from 100 to 80 lines \(loses 20, 20%\)/);
    r.put("docs/small.md", 86);
    assert.deepEqual(shrinkProblems(r.dir, "origin/main"), []);
  } finally { r.done(); }
});

test("AGENTS.md counts; a .md outside docs/ does not", () => {
  const r = repo();
  try {
    r.put("AGENTS.md", 100); r.put("notes.md", 10); r.commit();
    const out = shrinkProblems(r.dir, "origin/main");
    assert.equal(out.length, 1);
    assert.match(out[0], /^shrink: AGENTS\.md /);
  } finally { r.done(); }
});

test("a **Shrinks:** line in the issue allows that file only", () => {
  const r = repo();
  try {
    r.put("docs/specs/big.md", 500); r.put("docs/small.md", 10); r.commit();
    const allowed = shrinksOf("Cut it.\n**Shrinks:** `docs/specs/big.md`\n");
    assert.deepEqual(allowed, ["docs/specs/big.md"]);
    const out = shrinkProblems(r.dir, "origin/main", null, allowed);
    assert.equal(out.length, 1);
    assert.match(out[0], /docs\/small\.md/);
  } finally { r.done(); }
});

test("a deleted doc fails unless allowed", () => {
  const r = repo();
  try {
    r.git("rm", "-q", "docs/small.md"); r.commit();
    assert.equal(shrinkProblems(r.dir, "origin/main").length, 1);
    assert.deepEqual(shrinkProblems(r.dir, "origin/main", null, ["docs/small.md"]), []);
  } finally { r.done(); }
});
