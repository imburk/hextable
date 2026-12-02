// The file-size check of scripts/preflight.mjs (#1153): a throwaway git repo in a temp directory, a base commit, and branches that
// grow a file past the limit and repair it (the bad commit is named), stay clean, or only touch what is exempt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { sizeProblems } from "../../../scripts/preflight.mjs";

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "preflight-size-"));
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const put = (f, n, ch = "a") => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), ch.repeat(n)); };
  git("init", "-q", "-b", "main");
  put("docs/DEBT.md", 300 * 1024);
  put("assets/big.bin", 3 * 1024 * 1024);
  put("a.txt", 10);
  git("add", "-A"); git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "work");
  const commit = (msg) => { git("add", "-A"); git("commit", "-qm", msg); return git("rev-parse", "--short=12", "HEAD"); };
  return { dir, git, put, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a clean branch passes", () => {
  const r = repo();
  try {
    r.put("a.txt", 5000); r.put("docs/DEBT.md", 320 * 1024); r.commit("small");
    r.put("b.txt", 100);   // untracked
    assert.deepEqual(sizeProblems(r.dir, "origin/main"), []);
  } finally { r.done(); }
});

test("a blob over 2 MB fails, naming the commit, even when a later commit repairs it", () => {
  const r = repo();
  try {
    r.put("docs/DEBT.md", 88 * 1024 * 1024);
    const bad = r.commit("bloat");
    r.put("docs/DEBT.md", 310 * 1024); r.commit("repair");
    const out = sizeProblems(r.dir, "origin/main");
    assert.equal(out.length, 1, out.join("\n"));
    assert.match(out[0], new RegExp(`^docs/DEBT\\.md: .* -> 88\\.0 MB \\(commit ${bad}\\)$`));
  } finally { r.done(); }
});

test("growth of more than 50% and 200 KB fails; smaller growth passes", () => {
  const r = repo();
  try {
    r.put("docs/DEBT.md", 700 * 1024); r.commit("grow");
    const out = sizeProblems(r.dir, "origin/main");
    assert.equal(out.length, 1);
    assert.match(out[0], /docs\/DEBT\.md: 300 KB -> 700 KB \(commit /);
    r.put("a.txt", 300 * 1024); r.put("docs/DEBT.md", 320 * 1024);   // a.txt grows 10 B -> 300 KB: new-ish but under 2 MB
    assert.equal(sizeProblems(r.dir, "origin/main").some((l) => l.startsWith("a.txt") && l.includes("working tree")), true);
  } finally { r.done(); }
});

test("uncommitted growth fails as the working tree; reference/ and an already-large file judged on growth only", () => {
  const r = repo();
  try {
    r.put("reference/srd.txt", 5 * 1024 * 1024); r.commit("reference");
    r.put("assets/big.bin", 3 * 1024 * 1024 + 1000); r.commit("same-size big file");
    assert.deepEqual(sizeProblems(r.dir, "origin/main"), []);
    r.put("assets/big.bin", 6 * 1024 * 1024);
    const out = sizeProblems(r.dir, "origin/main");
    assert.equal(out.length, 1);
    assert.match(out[0], /^assets\/big\.bin: 3\.0 MB -> 6\.0 MB \(working tree\)$/);
  } finally { r.done(); }
});
