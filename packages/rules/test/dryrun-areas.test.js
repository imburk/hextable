// #999: the dry run of a line placed at a distance and of several cylinders (shapes the engine does not aim: the DM places them).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dryRunPack } from "../src/content/dryrun.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { SPELLS } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const spell = (id, area, range) => ({
  id, name: id, source: "homebrew:areas", level: 3, school: "evocation", classes: ["druid"], time: "action", range,
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { area },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "4d8", type: "bludgeoning" }] }],
  kinds: ["damage"], roll: "save:dex", tier: "assist", checked: false, text: "A made-up test spell that hurts what stands in an area.",
});
const PACK = {
  format: "hextable-pack", v: 1, pack: { id: "areas", name: "Areas", version: 1, license: "CC0, by the author", attribution: "Made for a test." },
  spells: [
    spell("hb-areas-far-line", { shape: "line", size: 30, width: 10 }, 120),
    spell("hb-areas-pillars", { shape: "cylinder", size: 5, count: 6 }, 120),
  ],
};

test("a line placed at a distance and several cylinders dry-run without a crash, handed to the DM", () => {
  const r = dryRunPack(PACK);
  assert.ok(r.ok, (r.problems ?? []).join("; "));
  for (const x of r.results.slice(0, 2)) {
    assert.ok(x.ok, (x.problems ?? []).join("; "));
    assert.equal(x.ran, true);
    assert.ok(x.summary.handedToDM.length >= 1 || /DM/.test(x.summary.text), x.summary.text);
  }
});

test("the same two shapes cast through apply() do not throw, with or without a space named", () => {
  const loaded = loadPack(PACK);
  assert.ok(loaded.ok, (loaded.problems ?? []).join("; "));
  using(overlayOf([loaded.pack]), () => {
    for (const id of ["hb-areas-far-line", "hb-areas-pillars"]) {
      assert.equal(SPELLS[id].aim, "none");
      for (const extra of [{}, { hex: { q: 3, r: 0 } }]) {
        const s = newGame(1);
        const wiz = s.entities.wizard;
        wiz.spells.push(id); wiz.slots = { 3: 2, 6: 2 }; wiz.slotsMax = { ...wiz.slots };
        const r = apply(s, { type: "cast", actor: "wizard", spell: id, slot: SPELLS[id].level, ...extra }, { role: "dm", userId: "dm" });
        assert.equal(typeof r.ok, "boolean", id);
      }
    }
  });
});

test("the crash repro pack of #999 (when present) has no crash", { skip: !process.env.REPRO_PACK }, () => {
  const r = dryRunPack(JSON.parse(readFileSync(process.env.REPRO_PACK, "utf8")));
  assert.ok(r.ok);
  for (const x of r.results) assert.ok(x.ok, (x.problems ?? []).join("; "));
});
