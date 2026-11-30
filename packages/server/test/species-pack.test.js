// Homebrew species at a table (docs/specs/species.md, Decision 5, stage SP7): the DM adds a pack with an invented species, a player is sent the
// species without the DM's notes, a character plays with it, and (twin) nothing a player is sent differs between a world whose pack carries the DM's
// notes and one whose pack has none: every view, patch, event, pack message, hash and count is the same.
// The species is invented for this test ("Ash-born", pack "ember-folk"); no published species is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`, ASH = hb("ash-born");
const NOTE = "Zorblax remembers the fire that made them", NOTE2 = "The ford fire saw the Quillwraith ambush";
const species = (notes) => ({
  id: ASH, name: "Ash-born", source: SRC, checked: false, tier: "manual", type: "humanoid", sizes: ["medium"], speed: 25, text: "People of the cold hearths.", ...(notes ? { dmNotes: NOTE } : {}),
  features: [
    { id: hb("ash-sight"), name: "Ash Sight", level: 1, tier: "auto", checked: false, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
    { id: hb("kindle-step"), name: "Kindle Step", level: 1, tier: "auto", checked: false, text: "A Bonus Action: Dash, and gain Temporary Hit Points equal to your Proficiency Bonus.",
      uses: { max: { prof: 1 }, recharge: "short" },
      grants: { action: { time: "bonus", cost: { resource: hb("kindle-step") }, target: { self: true }, acts: ["dash"], effects: [{ tempHp: { prof: 1 } }] } } },
    { id: hb("ember-tongue"), name: "Ember Tongue", level: 1, tier: "manual", checked: false, text: "You can speak with a fire that has burned for a day; the DM says what it knows.", ...(notes ? { dmNotes: NOTE2 } : {}) },
  ],
  lineage: { name: "Hearth", options: [
    { id: hb("banked"), name: "Banked", text: "Slow-burning.", features: [{ id: hb("banked-coal"), name: "Banked Coal", level: 3, tier: "auto", checked: false, text: "From level 3, Resistance to Fire damage.", grants: { resist: ["fire"] } }] },
    { id: hb("flaring"), name: "Flaring", text: "Quick to flare.", features: [{ id: hb("flare-sight"), name: "Flare Sight", level: 3, tier: "auto", checked: false, text: "From level 3, Darkvision out to 120 feet.", grants: { senses: { darkvision: 120 } } }] }] },
});
const pack = (notes) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "The ember-folk pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, species: [species(notes)] });
const SHEET = { name: "Brann", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], species: { id: ASH, lineage: hb("flaring") } };
const brann = (w) => Object.values(w.state.entities).find((e) => e.name === "Brann");

test("a species in the DM's pack: a player is sent it and plays it; the DM's notes on it are in nothing any player is sent (twin)", () => {
  const { hidden, plain } = twin({
    setup(w) {
      w.notes = w.variant === "hidden";
      w.say("dm", { t: "pack", op: "add", pack: pack(w.notes) });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setSheet", sheet: SHEET, at: { q: 0, r: 0, z: 0 } });
      Object.assign(brann(w), { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();                                                               // both worlds send everyone a full view here, with Brann as Pat's
    },
    steps: [
      { by: "Pat", send: { t: "packData", id: P } },
      { by: "Pat", act: (w) => ({ type: "feature", actor: brann(w).id, feature: `species-${hb("kindle-step")}` }) },
      { by: "dm", act: (w) => ({ type: "refresh", actor: brann(w).id }) },
      { by: "dm", send: { t: "pack", op: "remove", id: P } },                  // refused: Brann's sheet names its species
      { by: "Sam", send: { t: "history", limit: 200 } },
    ],
  }, () => {});
  for (const { w } of [hidden, plain]) {
    const e = brann(w);
    assert.equal(e.speed, 25, "the species' Speed");
    assert.equal(e.senses.darkvision, 120, "the lineage's level 3 trait");
    assert.equal(e.uses[`species-${hb("kindle-step")}`], 2, "Pat spent a use of the species' Bonus Action");
    assert.equal(e.tempHp, 3);
    assert.ok(w.t.packs.some((p) => p.id === P), "the pack is still on the table: a sheet names its species");
    assert.match(w.raw.dm.findLast((m) => m.t === "error").error, /Brann|in use|names/i);
    // Every player holds the species: its traits and its lineage, as sent in `packData`.
    for (const who of ["Pat", "Sam"]) {
      const data = w.raw[who].findLast((m) => m.t === "packData" && m.id === P)?.data;
      assert.ok(data, `${who} was sent the pack`);
      assert.deepEqual(data.species.map((x) => x.id), [ASH]);
      assert.equal(data.species[0].features.length, 3);
      assert.equal(data.species[0].lineage.options.length, 2);
      assert.equal("monsters" in data, false);
    }
  }
  const dm = JSON.stringify(hidden.raw.dm), players = JSON.stringify(hidden.raw.Pat) + JSON.stringify(hidden.raw.Sam);
  assert.ok(dm.includes(NOTE) && dm.includes(NOTE2), "the DM has the notes");
  assert.ok(!players.includes("dmNotes") && !players.includes("Zorblax") && !players.includes("Quillwraith"), "no player has them");
});
