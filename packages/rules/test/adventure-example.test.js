// Stage A8 (docs/specs/adventure-module.md, "A worked example" and Decision 10): the repo's example module, examples/adventures/flooded-mill,
// is a folder the A7 script builds and lints; every monster is an SRD id with the XP the encounters state; the words the project keeps
// out of its own files appear nowhere but in the SRD attribution statement.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { byPlace, SRD_ATTRIBUTION } from "../src/adventure.js";
import { CONTENT } from "../src/content/index.js";
import { readModuleZip } from "../../client/modulezip.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCRIPT = join(ROOT, "scripts", "adventure.mjs");
const FOLDER = join(ROOT, "examples", "adventures", "flooded-mill");
const GUIDE = join(ROOT, "docs", "adventures.md");
const TRADEMARKS = /D&D|Dungeons (&|and) Dragons|Wizards/;
const adventure = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

let root;
before(() => { root = mkdtempSync(join(tmpdir(), "adventure-example-")); });
after(() => rmSync(root, { recursive: true, force: true }));

// Every file under a folder, recursively; the caller reads only the text ones.
function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

test("the example folder lints clean and builds to a zip that reads back", async () => {
  const lint = adventure("lint", FOLDER);
  assert.equal(lint.code, 0, lint.err);
  const zip = join(root, "flooded-mill.hextable-adventure.zip");
  const build = adventure("build", FOLDER, "-o", zip);
  assert.equal(build.code, 0, build.err);
  const read = await readModuleZip(new Uint8Array(readFileSync(zip)));
  assert.ok(read.ok, read.problems?.join("; "));
  assert.equal(read.manifest.module.id, "flooded-mill");
  assert.equal(read.manifest.module.content, "srd-only");
  assert.equal(read.manifest.module.licence.srd, SRD_ATTRIBUTION);
  assert.deepEqual(read.missing, []);
});

test("the example's encounters are the worked example's, with the SRD's XP", () => {
  const data = JSON.parse(readFileSync(join(FOLDER, "adventure.json"), "utf8"));
  const want = { "cellar-rats": { monster: "giant-rat", count: 6, xp: 25 }, "loft-goblins": { monster: "goblin-warrior", count: 4, xp: 50 } };
  for (const enc of data.encounters) {
    const w = want[enc.id];
    assert.ok(w, `unexpected encounter ${enc.id}`);
    assert.equal(enc.creatures.length, 1);
    assert.equal(enc.creatures[0].monster, w.monster);
    assert.equal(enc.creatures[0].count, w.count);
    const def = CONTENT.monsters[w.monster];
    assert.ok(def, `${w.monster} is not an SRD monster`);
    assert.equal(def.xp, w.xp, `${w.monster} XP`);
  }
  assert.equal(data.encounters.length, Object.keys(want).length);
});

test("every monster the folder names is an id of the SRD pack", () => {
  const data = JSON.parse(readFileSync(join(FOLDER, "adventure.json"), "utf8"));
  const ids = [...data.encounters.flatMap((e) => e.creatures.map((c) => c.monster)), ...data.npcs.map((n) => n.monster)];
  assert.ok(ids.length >= 3);
  for (const id of ids) assert.ok(CONTENT.monsters[id], `${id} is not in the SRD pack`);
});

test("the example and its guide say none of the words the project keeps out, outside the SRD attribution", () => {
  const files = [...filesUnder(FOLDER), GUIDE].filter((f) => [".json", ".txt", ".md"].includes(extname(f)));
  assert.ok(files.length >= 4, "the folder and the guide are read");
  for (const f of files) {
    const text = readFileSync(f, "utf8").split(SRD_ATTRIBUTION).join("");
    assert.doesNotMatch(text, TRADEMARKS, `${relative(ROOT, f)} names a word the project keeps out`);
  }
});

test("the example places its gate scene and its ledger page, and lists by place in the order the party walks it (adventure places, P1)", () => {
  const data = JSON.parse(readFileSync(join(FOLDER, "adventure.json"), "utf8"));
  data.maps = { mill: JSON.parse(readFileSync(join(FOLDER, "maps", "mill.json"), "utf8")) };
  const list = byPlace({ data }, {});
  assert.deepEqual(list.map((p) => [p.name, p.items.map((i) => i.id)]), [
    ["Mill yard", ["gate"]],
    ["Cellar", ["n-cellar", "cellar-rats", "ledger"]],
    ["Grain loft", ["n-loft", "loft-goblins", "ending"]],
  ]);
  assert.match(data.handouts[0].found, /Search/);
  assert.doesNotMatch(adventure("lint", FOLDER).out, /no place given/);
});
