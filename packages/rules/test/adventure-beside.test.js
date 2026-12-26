// A module that brings packs, checked and begun while other homebrew is installed (#2185): the page of a game that has a pack keeps it in the
// content lookups, and the module's own packs are lent beside it. Small made-up packs, on the example module.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lintAdventure, modulePacks, readAdventureJson, startAdventure } from "../src/adventure.js";
import { CONTENT, PREGEN_SHEETS } from "../src/content/index.js";
import { hashOf } from "../src/content/packs.js";
import { install, installed, overlayOf, uninstall, using } from "../src/content/registry.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const pack = (id = "gatehouse", { version = 1, spell = "cinder-lash" } = {}) => ({ format: "hextable-pack", v: 1,
  pack: { id, name: `The ${id} pack`, version, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [{ id: `hb-${id}-${spell}`, name: `Lash of ${id} ${spell}`, source: `homebrew:${id}`, level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"], duration: "instant",
    concentration: false, ritual: false, target: { creature: { count: 1 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers." }] });
const SPELL = "hb-gatehouse-cinder-lash";
function module(packs = [pack()]) {
  const { manifest, data } = readAdventureJson(FIXTURE).unpacked;
  Object.assign(manifest.module, { content: "private", licence: { name: "CC0-1.0", attribution: "Written for a test." } });
  manifest.needs.homebrew = packs.map((p) => ({ id: p.pack.id, version: p.pack.version, hash: hashOf(p) }));
  data.homebrew = packs;
  data.pregens = [{ id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt", spells: [...PREGEN_SHEETS.wizard.spells, SPELL] } }];
  return { manifest, data, found: ["a-gate", "a-oswin"] };
}
// Runs `fn` with `packs` installed as a page has them (`install`) and as a table server lends them (`using`), and says the lookups came back.
function beside(packs, fn) {
  for (const how of ["install", "using"]) {
    const overlay = overlayOf(packs), keys = () => Object.keys(CONTENT.spells).join();
    const run = () => { const before = keys(); fn(how); assert.equal(keys(), before, `${how}: the lookups are as they were`); assert.equal(installed(), overlay, `${how}: the same overlay is installed after`); };
    if (how === "using") using(overlay, run);
    else { install(overlay); try { run(); } finally { uninstall(overlay); } }
  }
}
const begins = (u, how) => {
  const s = startAdventure(u, 3, { hash: hashOf(u), party: "pregens" });
  const isolt = Object.values(s.entities).find((e) => e.name === "Isolt");
  assert.ok(isolt?.spells.includes(SPELL), `${how}: Isolt knows the module's spell`);
  assert.deepEqual(modulePacks(u).map((p) => p.id), ["gatehouse"]);
};

test("a module that brings a pack is read and begun beside an unrelated pack", () => {
  beside([pack("ember")], (how) => {
    const u = module(), r = lintAdventure(u);
    assert.deepEqual(r.problems, [], how);
    begins(u, how);
  });
});

test("beside the same pack: the two are one pack", () => {
  beside([pack("ember"), pack()], (how) => {
    const u = module();
    assert.deepEqual(lintAdventure(u).problems, [], how);
    begins(u, how);
  });
});

test("beside another version or other contents of the same pack: one sentence that names both", () => {
  for (const [theirs, words] of [[pack("gatehouse", { version: 2, spell: "ash-lash" }), /^The module carries the pack "gatehouse" \(version 1\), and version 2 of it is loaded here\./],
    [pack("gatehouse", { spell: "ash-lash" }), /^The module carries the pack "gatehouse" \(version 1\), and a pack of that id with other contents \(version 1\) is loaded here\./]]) {
    beside([theirs], (how) => {
      const r = lintAdventure(module());
      assert.equal(r.ok, false);
      assert.equal(r.problems.length, 1, `${how}: ${r.problems.join(" | ")}`);
      assert.match(r.problems[0], words);
      assert.throws(() => startAdventure(module(), 3, { party: "pregens" }), { message: words });
    });
  }
});

test("a pack loaded here whose ids could be the module's is said in one plain sentence, not as unknown names", () => {
  for (const id of ["gatehouse-extra", "gate"]) {
    const mine = id === "gate" ? [pack("gate-house")] : [pack()], theirs = id === "gate" ? pack("gate") : pack(id);
    beside([theirs], () => {
      const r = lintAdventure({ ...module(mine), data: { ...module(mine).data, pregens: [] } });
      assert.equal(r.ok, false);
      assert.equal(r.problems.length, 1, r.problems.join(" | "));
      assert.match(r.problems[0], /^The module's homebrew cannot be used beside the packs loaded here: "gate(house)?" and "gate(house)?-(extra|house)" cannot be on one table/);
    });
  }
});

test("two packs of the module that clash are said plainly too, and nothing else", () => {
  const r = lintAdventure(module([pack(), pack("gatehouse-extra")]));
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems.length, 1, r.problems.join(" | "));
  assert.match(r.problems[0], /^homebrew: .*"gatehouse" and "gatehouse-extra" cannot be on one table/);
});
