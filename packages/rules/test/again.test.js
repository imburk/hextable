// A spell's later action (`again`; docs/specs/rules-expansion.md, "A spell's later action (`again`)", #1009).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";

const SRC = "homebrew:again";
const spell = (over = {}) => ({
  id: "hb-again-storm", name: "Storm", source: SRC, level: 3, school: "conjuration", classes: ["druid"], time: "action", range: 120,
  components: ["v", "s"], duration: "10 minutes", concentration: true, ritual: false, target: { area: { shape: "sphere", size: 5 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d10", type: "lightning" }] }], higher: { slot: { damage: "1d10" } },
  tier: "assist", checked: false, text: "A storm bolt that can be called again.", ...over,
});
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "again" });

test("lint: `again` takes a time and an aim from their lists, on a spell that lasts", () => {
  const ok = (e) => { const r = problems(e); assert.deepEqual(r, []); };
  const bad = (e, re) => { const r = JSON.stringify(problems(e)); assert.match(r, re); };
  ok(spell({ again: { time: "action" } }));
  ok(spell({ again: { time: "bonus", aim: "new" }, }));
  ok(spell({ target: { creature: { count: 1 } }, again: { time: "bonus", aim: "same" } }));
  bad(spell({ again: { time: "reaction" } }), /again\.time/);
  bad(spell({ again: { time: "action", aim: "other" } }), /again\.aim/);
  bad(spell({ again: { time: "action", extra: 1 } }), /again\.extra/);
  bad(spell({ again: "action" }), /again/);
  bad(spell({ duration: "instant", concentration: false, again: { time: "action" } }), /duration/);
  bad(spell({ effects: [{ manual: "Only the DM." }], again: { time: "action" } }), /working step/);
  bad(spell({ again: { time: "action", aim: "same" } }), /same/);
});
