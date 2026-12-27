// Stances and the line '*' of a table's figures (#2212; docs/specs/model-packs.md, "Stances and hands"): a model's `stances` and its own `attacks["*"]` are linted, reach each viewer's sheet,
// and the checker says which stance clips a figure lacks. The packs here are invented; the files are the shipped ones.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lintManifest, sheetOf, strikeOf, withHashes } from "../src/modelpack.js";
import { KNIGHT, RIG } from "../../server/test/modelpack-fixtures.js";

const H = (c) => c.repeat(64);
const STANCES = {
  long: { idle: "StandLong", walk: "WalkLong", run: "RunLong", except: ["greatsword", "hb-secret-glass-sword"] },
  one: { idle: "StandOne" }, two: {},
};
const MANIFEST = (hero = {}, more = {}) => ({
  format: "hextable-models", v: 1, id: "invented", name: "Invented", version: 1,
  models: { hero: { file: "hero.glb", stances: STANCES, attacks: { "*": "Slash" }, ...hero } }, byId: { "test-hero": "hero" }, ...more,
});
const hashed = (m) => withHashes(m, () => H("a"));
const creature = (weapons) => ({ id: "a", side: "party", kind: "pc", tpl: "test-hero", hands: [], attacks: weapons.map((w) => ({ id: w, weapon: w })) });

test("the stances table and the model's own '*' are linted", () => {
  assert.deepEqual(lintManifest(MANIFEST()).problems, []);
  assert.deepEqual(lintManifest(MANIFEST({ attacks: { "*": { one: "Slash" } } })).problems, []);
  for (const [hero, re] of [
    [{ stances: [] }, /"stances" must be an object/], [{ stances: { both: {} } }, /not one of: long, longShield, one, two/], [{ stances: { long: "StandLong" } }, /line "long" must be an object/],
    [{ stances: { one: { fly: "x" } } }, /only idle, walk, run and except/], [{ stances: { one: { idle: "" } } }, /"idle" must be a clip name/], [{ stances: { one: { idle: "x".repeat(65) } } }, /must be a clip name/],
    [{ stances: { one: { except: "maul" } } }, /"except" must be a list/], [{ stances: { one: { except: ["No Good"] } } }, /"except" must be a list/],
    [{ stances: { one: { except: Array.from({ length: 201 }, (_, i) => `w-${i}`) } } }, /at most 200/], [{ attacks: { "**": "Slash" } }, /not a weapon's id/],
  ]) assert.match(lintManifest(MANIFEST(hero)).problems.join(" "), re, JSON.stringify(hero).slice(0, 60));
  assert.match(lintManifest(MANIFEST({}, { attacks: { "*": "Slash" } })).problems.join(" "), /not a weapon's id/, "'*' is a model's own line only");
});

test("the sheet gives a viewer the stances, with no homebrew weapon it does not hold in `except`, and the '*' line", () => {
  const sheet = (weapons, opts) => sheetOf(hashed(MANIFEST()), { entities: { a: creature(weapons) } }, () => null, opts).models[0];
  const m = sheet(["longsword"]);
  assert.deepEqual(m.stances, { long: { idle: "StandLong", walk: "WalkLong", run: "RunLong", except: ["greatsword"] }, one: { idle: "StandOne" }, two: {} });
  assert.deepEqual(m.attacks, { "*": "Slash" });
  assert.deepEqual(sheet(["hb-secret-glass-sword"]).stances.long.except, ["greatsword", "hb-secret-glass-sword"], "the party's own weapon is named");
  assert.deepEqual(sheet(["longsword"], { foes: true }).stances.long.except.length, 2, "the DM's own screen has every line");
  const plain = MANIFEST(); delete plain.models.hero.stances; delete plain.models.hero.attacks;
  assert.deepEqual(Object.keys(sheetOf(hashed(plain), { entities: { a: creature([]) } }).models[0]), ["ref", "scale", "turn", "height", "clips", "speeds", "rig"], "a pack without them makes the sheet it always made");
});

test("an attack that names no weapon plays the '*' line; one that names a weapon never does", () => {
  const def = { attacks: { "*": "Slash", longsword: "BigSlash" } }, has = () => true;
  assert.deepEqual(strikeOf(def, { name: "Slam" }, { has }), { clip: "Slash" });
  assert.deepEqual(strikeOf(def, { name: "Slam" }, { has, far: true }), { clip: "Slash" });
  assert.deepEqual(strikeOf(def, { name: "Longsword" }, { has }), { clip: "BigSlash" });
  assert.deepEqual(strikeOf(def, { name: "Shortbow" }, { has, far: true }), { beat: "shoot" }, "a named weapon with no line plays as it did");
  assert.deepEqual(strikeOf(def, { weapon: "whip", use: "one", name: "Whip" }, { has }), { beat: "attack" });
  assert.deepEqual(strikeOf(def, { name: "Slam" }, { has: () => false }), { beat: "attack" });
  assert.deepEqual(strikeOf(def, { name: "Slam" }, { has, phone: true }), { beat: "attack" }, "a phone keeps its one attack");
});

test("the checker says which stance clips a figure lacks", () => {
  const dir = mkdtempSync(join(tmpdir(), "stances-"));
  try {
    writeFileSync(join(dir, "hero.glb"), KNIGHT);
    writeFileSync(join(dir, "extra.glb"), RIG);
    const hero = { rig: undefined, moves: "extra", clips: { idle: "Idle_A" }, stances: { one: { idle: "StandOne", walk: "Walking_A" } }, attacks: undefined };
    const write = (h) => writeFileSync(join(dir, "models.json"), JSON.stringify(MANIFEST(h, { rigs: { extra: "extra.glb" } })));
    const run = () => { try { return execFileSync(process.execPath, [fileURLToPath(new URL("../../../scripts/modelpack.mjs", import.meta.url)), "check", dir], { encoding: "utf8" }); } catch (e) { return e.stdout; } };
    write(hero);
    assert.match(run(), /note: hero lacks 1 stance clip: StandOne \(plays Idle_A\)\./);
    write({ ...hero, stances: { one: { walk: "Walking_A" } } });
    assert.match(run(), /hero: has every clip its stances name \(1\)\./);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
