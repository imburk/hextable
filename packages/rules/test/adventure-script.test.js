// Stage A7 (docs/specs/adventure-module.md, Decision 10 route 2): `npm run adventure` builds, lints and reads a module folder.
// The folder is made here from the A1 fixture, so the script is held to the same module the linter tests use.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonical, readAdventureJson, SRD_ATTRIBUTION } from "../src/adventure.js";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { PICTURES } from "./fixtures/adventure-pictures.js";

const SCRIPT = fileURLToPath(new URL("../../../scripts/adventure.mjs", import.meta.url));
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const adventure = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

let root, folder;
const GATE_TEXT = FIXTURE.data.scenes[0].readAloud;
before(() => {
  root = mkdtempSync(join(tmpdir(), "adventure-script-"));
  folder = join(root, "flooded-mill");
  mkdirSync(join(folder, "maps"), { recursive: true });
  mkdirSync(join(folder, "text"));
  mkdirSync(join(folder, "pictures"));
  const { manifest, data } = FIXTURE;
  const { maps, ...sections } = data;
  const scenes = structuredClone(sections.scenes);
  scenes[0].readAloud = "@text/gate.txt";                                   // the text lives in a file, as an author writes it
  // `maps: {}` holds the place the folder's maps go in the data (the data file's bytes follow the key order).
  const doc = { module: manifest.module, needs: manifest.needs, ...Object.fromEntries(Object.keys(data).map((k) => [k, k === "maps" ? {} : sections[k]])), scenes };
  doc.module = { ...doc.module, licence: { ...doc.module.licence, srd: "(the script writes this)" } };
  writeFileSync(join(folder, "adventure.json"), JSON.stringify(doc, null, 2));
  writeFileSync(join(folder, "text", "gate.txt"), GATE_TEXT + "\n");
  for (const [id, m] of Object.entries(maps)) writeFileSync(join(folder, "maps", `${id}.json`), JSON.stringify(m, null, 2));
  for (const p of Object.values(PICTURES)) writeFileSync(join(folder, p.file), p.bytes);
});
after(() => rmSync(root, { recursive: true, force: true }));

// What the folder must give: the fixture, its data file's own size and fingerprint filled in, its pictures in file-name order.
function expected() {
  const { manifest, data } = FIXTURE;
  const dataBytes = Buffer.from(JSON.stringify(data, null, 2) + "\n");
  const lines = Object.entries(manifest.pictures).sort((a, b) => a[1].file.localeCompare(b[1].file));
  return {
    manifest: { ...structuredClone(manifest), data: { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) }, pictures: Object.fromEntries(lines) },
    data,
    pictures: Object.fromEntries(Object.entries(PICTURES).map(([id, p]) => [id, p.bytes])),
  };
}

test("the fixture's own licence statement is the one the script writes", () => {
  assert.equal(FIXTURE.manifest.module.licence.srd, SRD_ATTRIBUTION);
});

test("build makes a zip that unpacks to the fixture byte for byte, with the fixture's hash", async () => {
  const zip = join(root, "full.zip");
  const r = adventure("build", folder, "-o", zip);
  assert.equal(r.code, 0, r.err);
  const bytes = new Uint8Array(readFileSync(zip));
  const want = expected();
  // The writer is deterministic, so the same module in the same order is the same bytes.
  assert.deepEqual(bytes, await writeModuleZip(want));
  const read = await readModuleZip(bytes);
  assert.ok(read.ok, read.problems?.join("; "));
  assert.deepEqual(read.manifest, want.manifest);
  assert.deepEqual(read.data, want.data);
  assert.deepEqual(read.missing, []);
  for (const [id, b] of Object.entries(want.pictures)) assert.deepEqual(read.pictures[id], b);
  assert.ok(r.out.includes("Hash: sha256:" + sha(canonical(FIXTURE))), r.out);
});

test("--lean leaves the pictures out and keeps the hash", async () => {
  const full = adventure("build", folder, "-o", join(root, "a.zip"));
  const lean = join(root, "lean.zip");
  const r = adventure("build", folder, "--lean", "-o", lean);
  assert.equal(r.code, 0, r.err);
  const read = await readModuleZip(new Uint8Array(readFileSync(lean)));
  assert.ok(read.ok, read.problems?.join("; "));
  assert.deepEqual(read.found, []);
  assert.deepEqual(read.missing.sort(), ["a-gate", "a-ledger", "a-oswin"]);
  assert.ok(readFileSync(lean).length < readFileSync(join(root, "a.zip")).length);
  const hash = (o) => o.match(/^Hash: (sha256:[0-9a-f]{64})$/m)[1];
  assert.equal(hash(r.out), hash(full.out));
  assert.equal(hash(r.out), "sha256:" + sha(canonical({ manifest: read.manifest, data: read.data })));
});

test("--json writes the JSON form, which reads back to the same module and pictures", () => {
  const file = join(root, "m.json");
  const r = adventure("build", folder, "--json", "-o", file);
  assert.equal(r.code, 0, r.err);
  const back = readAdventureJson(readFileSync(file, "utf8"), { sha256: (b) => sha(b) });
  assert.ok(back.ok, back.problems.join("; "));
  const want = expected();
  assert.deepEqual(back.unpacked.manifest, want.manifest);
  assert.deepEqual(back.unpacked.data, want.data);
  assert.deepEqual(back.unpacked.found.sort(), ["a-gate", "a-ledger", "a-oswin"]);
  const lean = join(root, "lean.json");
  assert.equal(adventure("build", folder, "--json", "--lean", "-o", lean).code, 0);
  assert.equal("pictures" in JSON.parse(readFileSync(lean, "utf8")), false);
});

test("lint exits 0 on a clean folder, zip and JSON file, and 1 with sentences on a broken folder", () => {
  for (const target of [folder, join(root, "full.zip"), join(root, "m.json")]) {
    const r = adventure("lint", target);
    assert.equal(r.code, 0, `${target}: ${r.err}`);
  }
  const bad = join(root, "broken");
  mkdirSync(bad);
  const doc = JSON.parse(readFileSync(join(folder, "adventure.json"), "utf8"));
  doc.scenes[0].readAloud = GATE_TEXT;
  doc.encounters[0].creatures[0].monster = "no-such-monster";
  writeFileSync(join(bad, "adventure.json"), JSON.stringify(doc));
  const r = adventure("lint", bad);
  assert.equal(r.code, 1);
  const lines = r.err.trim().split("\n");
  assert.ok(lines.length >= 1 && lines.every((l) => /^[A-Za-z"].*[.)]$/.test(l)), r.err);
  assert.match(r.err, /no-such-monster/);
  assert.equal(adventure("build", bad, "-o", join(root, "never.zip")).code, 1);
  assert.throws(() => readFileSync(join(root, "never.zip")), /ENOENT/);
});

test("lint refuses a broken zip and a missing text file with a sentence", async () => {
  const zip = new Uint8Array(readFileSync(join(root, "full.zip")));
  const cut = join(root, "cut.zip");
  writeFileSync(cut, zip.subarray(0, zip.length - 40));
  const r = adventure("lint", cut);
  assert.equal(r.code, 1);
  assert.match(r.err, /^zip: /m);
  const noText = join(root, "no-text");
  mkdirSync(noText);
  writeFileSync(join(noText, "adventure.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(folder, "adventure.json"), "utf8")), notes: [{ id: "n", title: "x", dm: "@text/missing.txt" }] }));
  const r2 = adventure("lint", noText);
  assert.equal(r2.code, 1);
  assert.match(r2.err, /text\/missing\.txt is not in the folder\./);
});

test("read prints the summary, and a bad command line is exit 2", () => {
  for (const target of [folder, join(root, "full.zip")]) {
    const r = adventure("read", target);
    assert.equal(r.code, 0, r.err);
    for (const line of [
      "The Flooded Mill (flooded-mill), edition 1", "Licence: CC-BY-4.0", "Maps: 1", "Encounters: 2", "NPCs: 1", "Scenes: 1",
      "Handouts: 1", "Pictures: 3 (3 in the file)", "cellar-rats: Rats in the cellar, 6 creatures, 150 XP", "loft-goblins: Goblins in the loft, 4 creatures, 200 XP",
      "Hash: sha256:" + sha(canonical(FIXTURE)),
    ]) assert.ok(r.out.includes(line), `${line}\n${r.out}`);
  }
  assert.match(adventure("read", join(root, "lean.zip")).out, /Pictures: 3 \(0 in the file, 3 left out\)/);
  assert.equal(adventure("nothing").code, 2);
  assert.equal(adventure("lint", folder, "--lean").code, 2);
});

test("the text file's read-aloud lands in the data without its trailing line break", async () => {
  const read = await readModuleZip(new Uint8Array(readFileSync(join(root, "full.zip"))));
  assert.equal(read.data.scenes[0].readAloud, GATE_TEXT);
});

test("a folder with no pictures builds and lints clean: the manifest lists none (#1333, DEBT T174 (1))", () => {
  const dir = mkdtempSync(join(tmpdir(), "adv-nopic-"));
  try {
    const ex = fileURLToPath(new URL("../../../examples/adventures/flooded-mill/", import.meta.url));
    const doc = JSON.parse(readFileSync(join(ex, "adventure.json"), "utf8"));
    for (const h of doc.handouts ?? []) delete h.asset;
    writeFileSync(join(dir, "adventure.json"), JSON.stringify(doc, null, 2));
    mkdirSync(join(dir, "maps")); mkdirSync(join(dir, "text"));
    writeFileSync(join(dir, "maps", "mill.json"), readFileSync(join(ex, "maps", "mill.json")));
    writeFileSync(join(dir, "text", "gate.txt"), readFileSync(join(ex, "text", "gate.txt")));
    const r = adventure("lint", dir);
    assert.equal(r.code, 0, r.err);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
