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

// ---- T173 (1) and (2), T174 (3) ----

import { existsSync, readdirSync } from "node:fs";

const filesUnder = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1)])).sort();

test("lint and read refuse a zip whose adventure.json is not the file module.json names (T173 (1))", async () => {
  const read = await readModuleZip(new Uint8Array(readFileSync(join(root, "full.zip"))));
  const pictures = read.pictures;
  const bad = async (name, manifest, data) => {
    const f = join(root, name);
    writeFileSync(f, await writeModuleZip({ manifest, data, pictures }));
    return f;
  };
  // Same size, other bytes: the fingerprint differs.
  const data = structuredClone(read.data);
  data.scenes[0].title = data.scenes[0].title.replace(/.$/, (c) => (c === "x" ? "y" : "x"));
  const f1 = await bad("changed.zip", read.manifest, data);
  for (const cmd of ["lint", "read"]) {
    const r = adventure(cmd, f1);
    assert.equal(r.code, 1);
    assert.match(r.err, /adventure\.json: The file in the zip is not the one module\.json names \(its fingerprint differs\)/);
  }
  // Other size.
  const f2 = await bad("longer.zip", read.manifest, { ...read.data, notes: [] });
  assert.match(adventure("lint", f2).err, /The file in the zip is \d+ bytes, not the \d+ that module\.json names/);
  assert.equal(adventure("lint", join(root, "full.zip")).code, 0);
});

test("unpack makes a folder that builds the same zip, and refuses a folder in use (T173 (2))", async () => {
  const dest = join(root, "unpacked");
  const r = adventure("unpack", join(root, "full.zip"), dest);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes("Hash: sha256:" + sha(canonical(FIXTURE))), r.out);
  assert.deepEqual(filesUnder(dest), ["adventure.json", "maps/mill.json", "pictures/gate.webp", "pictures/ledger.png", "pictures/oswin.jpg"]);
  const again = join(root, "again.zip");
  assert.equal(adventure("build", dest, "-o", again).code, 0);
  assert.deepEqual(new Uint8Array(readFileSync(again)), new Uint8Array(readFileSync(join(root, "full.zip"))));
  // folder -> zip -> folder -> zip, from the author's own folder too (text inlined, so the hash of the data is the same).
  const dest2 = join(root, "unpacked2");
  assert.equal(adventure("unpack", again, dest2).code, 0);
  assert.deepEqual(readFileSync(join(dest2, "adventure.json")), readFileSync(join(dest, "adventure.json")));
  // The JSON form unpacks too.
  assert.equal(adventure("unpack", join(root, "m.json"), join(root, "unpacked3")).code, 0);
  // Non-empty: refused, and untouched.
  const r2 = adventure("unpack", join(root, "full.zip"), dest);
  assert.equal(r2.code, 1);
  assert.match(r2.err, /The folder exists and is not empty/);
  const empty = join(root, "empty-dir");
  mkdirSync(empty);
  assert.equal(adventure("unpack", join(root, "full.zip"), empty).code, 0);
  // A lean copy would build a different module: refused with a sentence.
  const r3 = adventure("unpack", join(root, "lean.zip"), join(root, "from-lean"));
  assert.equal(r3.code, 1);
  assert.match(r3.err, /left out of this copy/);
  assert.equal(existsSync(join(root, "from-lean")), false);
  assert.equal(adventure("unpack", join(root, "full.zip")).code, 2);
});

test("the example folder round-trips: build, unpack, build gives the same bytes (T174 (3))", () => {
  const ex = fileURLToPath(new URL("../../../examples/adventures/flooded-mill/", import.meta.url));
  const a = join(root, "ex1.zip"), b = join(root, "ex2.zip"), dir = join(root, "ex-folder");
  assert.equal(adventure("build", ex, "-o", a).code, 0);
  assert.equal(adventure("unpack", a, dir).code, 0);
  assert.equal(adventure("build", dir, "-o", b).code, 0);
  assert.deepEqual(new Uint8Array(readFileSync(a)), new Uint8Array(readFileSync(b)));
});

test("lint, read and build name the handouts and scenes with no place, and still exit clean (adventure places, P1)", () => {
  // This folder is the fixture, which places everything: nothing is named.
  assert.doesNotMatch(adventure("lint", folder).out, /no place given/);
  const bare = join(root, "bare");
  assert.equal(adventure("unpack", join(root, "full.zip"), bare).code, 0);
  const doc = JSON.parse(readFileSync(join(bare, "adventure.json"), "utf8"));
  delete doc.handouts[0].at;
  delete doc.scenes[0].at;
  writeFileSync(join(bare, "adventure.json"), JSON.stringify(doc, null, 2));
  for (const args of [["lint", bare], ["read", bare], ["build", bare, "-o", join(root, "bare.zip")]]) {
    const r = adventure(...args);
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.includes("scenes/gate: no place given.\nhandouts/ledger: no place given."), `${args[0]}\n${r.out}`);
  }
});

// Review of #2068 (docs/specs/buildings-look.md, B2): `straighten` rewrites a folder's maps, says what changed, works out a backdrop's land outline from the whole map,
// leaves a straight map as it is, and writes a zip or JSON form only to a new file named with -o.
test("straighten makes a zigzag of walls straight in a folder's map file, outlines its backdrop, and writes a zip only to -o", async () => {
  const { cpSync, existsSync: has } = await import("node:fs");
  const { edgeSegment } = await import("../src/walls.js");
  const { DIRS } = await import("../src/hex.js");
  const { landOutline } = await import("../src/map.js");
  const dir = join(root, "straighten-me");
  cpSync(folder, dir, { recursive: true });
  const file = join(dir, "maps", "mill.json"), mill = JSON.parse(readFileSync(file, "utf8"));
  // The sides between rows 1 and 2, west to east: a zigzag of eight hex sides along the row.
  for (let i = 0; i < 8; i++) {
    const at = { q: 1 + Math.ceil(i / 2), r: 1 }, to = { q: at.q + (i % 2 ? -1 : 0), r: 2 }, [a, b] = edgeSegment(at, DIRS.findIndex(([dq, dr]) => at.q + dq === to.q && at.r + dr === to.r));
    mill.walls.push({ id: `z${i}`, level: "ground", kind: "wall", a, b });
  }
  mill.backdrop = { land: { z: 0, kind: "grass" }, drop: { to: -60, face: "cliff" }, water: { z: -55, kind: "sea" } };
  writeFileSync(file, JSON.stringify(mill, null, 2) + "\n");
  assert.equal(adventure("lint", dir).code, 0);
  const r = adventure("straighten", dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^maps\/mill: 8 walls are 1 now \(8 went into straight runs\)\. Every step between neighbouring cells is blocked as before\. Cover: \d+ of \d+ pairs/m);
  assert.match(r.out, /maps\/mill: the backdrop's land outline is worked out from the ground level and the levels above it \(144 spokes\)\./);
  assert.ok(r.out.includes(`Wrote ${file}`));
  const now = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(now.walls.length, 1);
  assert.deepEqual(now.backdrop.outline, landOutline(mill), "the outline as landOutline works it out");
  assert.equal(adventure("lint", dir).code, 0, "the folder still lints");
  // Once more: nothing left to do, nothing written.
  const again = adventure("straighten", dir);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /maps\/mill: no zigzag run of walls along a hex axis; nothing changed\./);
  assert.ok(!again.out.includes("Wrote"));
  // A zip is written to a new file only.
  const zip = join(root, "to-straighten.zip");
  writeFileSync(file, JSON.stringify(mill, null, 2) + "\n");
  assert.equal(adventure("build", dir, "-o", zip).code, 0);
  assert.equal(adventure("straighten", zip).code, 2, "a zip with no -o is refused");
  assert.equal(adventure("straighten", dir, "-o", join(root, "x.zip")).code, 2, "a folder with -o is refused");
  const outZip = join(root, "straightened.zip"), z = adventure("straighten", zip, "-o", outZip);
  assert.equal(z.code, 0, z.err);
  const back = await readModuleZip(new Uint8Array(readFileSync(outZip)));
  assert.equal(back.data.maps.mill.walls.length, 1);
  assert.ok(back.data.maps.mill.backdrop.outline);
  const over = adventure("straighten", zip, "-o", outZip);
  assert.equal(over.code, 1);
  assert.match(over.err, /The file exists; straighten writes a new one\./);
  assert.ok(has(outZip));
});
