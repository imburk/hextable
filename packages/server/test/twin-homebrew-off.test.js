// A pack that is switched off, or added while the table's Homebrew is off, is the DM's alone (docs/specs/homebrew.md, Decision 3 and 5,
// B15): a table that holds one and a table that does not send every player the same bytes, through sitting down, the setting going on,
// another pack's switches, the DM updating and removing the hidden pack, and asking for its data. The homebrew here is invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../../rules/src/content/index.js";
import { twin } from "./twin.js";

const spell = (pack, name) => ({
  id: `hb-${pack}-${name}`, name: `The ${name}`, source: `homebrew:${pack}`, level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60,
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers.",
});
const monster = (pack, name) => ({ ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: `hb-${pack}-${name}`, name: "Zorblax Quillwraith", source: `homebrew:${pack}`, checked: false, text: "A thing of quills." });
const doc = (id, lists, version = 1) => ({ format: "hextable-pack", v: 1, pack: { id, name: `The ${id} pack`, version, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
const EMBER = (version) => doc("ember-folk", { spells: [spell("ember-folk", "cinder-lash")], monsters: [monster("ember-folk", "quillwraith")] }, version);
const FROST = doc("frost-kin", { spells: [spell("frost-kin", "rime-bolt")] });
const pack = (w, msg) => {
  const n = w.raw.dm.length;
  w.say("dm", { t: "pack", ...msg });
  const err = w.raw.dm.slice(n).find((m) => m.t === "error");
  assert.equal(err, undefined, `${msg.op}: ${err?.error}`);
};
// A step only the world that holds the hidden pack can take.
const inHidden = (fn) => (w) => { if (w.variant === "hidden") fn(w); };

const scenario = {
  setup(w) { pack(w, { op: "add", pack: FROST }); pack(w, { op: "homebrew", on: false }); },
  steps: [
    (w) => pack(w, { op: "homebrew", on: true }),
    { by: "Pat", send: { t: "sync" } },
    { by: "Pat", send: { t: "packData", id: "ember-folk" } },
    inHidden((w) => pack(w, { op: "update", pack: EMBER(2) })),
    (w) => pack(w, { op: "switch", id: "frost-kin", on: false }),
    (w) => pack(w, { op: "switch", id: "frost-kin", on: true }),
    (w) => pack(w, { op: "homebrew", on: false }),
    { by: "Sam", send: { t: "packData", id: "ember-folk" } },
    (w) => pack(w, { op: "homebrew", on: true }),
    { by: "dm", act: { type: "advanceTime", minutes: 10 } },
    { by: "dm", send: { t: "undo" } },
    inHidden((w) => pack(w, { op: "remove", id: "ember-folk" })),
  ],
};

test("a pack that is off is told to no player", () => {
  const { hidden } = twin(scenario, {
    hide(w) { pack(w, { op: "add", pack: EMBER(1) }); pack(w, { op: "switch", id: "ember-folk", on: false }); },
  });
  assert.ok(hidden.raw.dm.some((m) => m.t === "packs" && m.packs.some((p) => p.id === "ember-folk" && p.enabled === false)), "the hidden pack was there, and off");
  for (const who of ["Pat", "Sam"]) assert.equal(JSON.stringify(hidden.raw[who]).includes("ember-folk"), false);
});
