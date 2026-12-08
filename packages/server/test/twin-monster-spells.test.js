// Monster spellcasting (DEBT M6, stage 1; issue #1519): a monster's spell list, its uses left and its spell save DC are numbers no player is sent.
// Twin worlds through the table server, each against a plain world:
//  - a Warden (the SRD Archmage) the party can see, with every use of its spells left in the plain world and every one spent in the hidden one:
//    what the players are sent of it (its record, its at-will cast, its turn in a fight) is the same;
//  - a Warden the party does not know of (out of its sight, in the dark under the sight rule `light`; one the DM hid is revealed when it acts, by
//    design) that casts from its stat block (at will, a use a day), against a world where the DM does something that tells the players nothing:
//    the same bytes, and the cast really happened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
};

test("a Warden the party sees: its uses left are never sent (all left against all spent)", () => {
  let warden = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      w.must({ type: "spawn", monster: "archmage", at: { q: -4, r: 0 }, name: "Warden" });
      warden = byName(w, "Warden").id;
      assert.ok(!unknown(w.state, byName(w, "Warden")), "the party knows of the Warden");
    },
    steps: [
      { by: "dm", act: () => ({ type: "cast", actor: warden, spell: "light" }) },
      { by: "dm", act: { type: "startEncounter", center: { q: -6, r: 0 }, radius: 6 } },
      (w) => { for (let i = 0; i < 6 && w.state.encounter.order[w.state.encounter.turn].id !== warden; i++) w.must({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id }); },
      { by: "dm", act: () => ({ type: "endTurn", actor: warden }) },
      (w) => {
        // No player was ever sent the Warden's features, uses, spellcasting ability or spell list.
        for (const m of w.raw.Pat) {
          const text = JSON.stringify(m);
          assert.ok(!/spellcasting-2|protective-magic/.test(text), `Pat was sent the Warden's spellcasting: ${text.slice(0, 300)}`);
        }
      },
    ],
  }, (w) => {
    const e = byName(w, "Warden");
    for (const f of e.feats) if (f.uses) e.uses[f.id] = 0;
    assert.equal(e.uses["protective-magic"], 0, "every use is spent in the hidden world");
  });
});

// A Warden hidden by the DM casts from its stat block. `what`: the cast it makes.
const CASTS = {
  "at will (Invisibility on itself)": { spell: "invisibility", aim: (id) => ({ target: id }), spent: null },
  "a use a day (Fly on itself)": { spell: "fly", aim: (id) => ({ target: id }), spent: ["spellcasting-2", 1] },
  "Mind Blank on itself (one a day)": { spell: "mind-blank", aim: (id) => ({ target: id }), spent: ["spellcasting-5", 0] },
};
for (const [label, c] of Object.entries(CASTS)) {
  test(`a Warden the party does not know of casts ${label}: the players are sent what a world where it did not is sent`, () => {
    let warden = null;
    twin({
      players: ["Pat"],
      setup(w) {
        base(w);
        w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark";
        w.must({ type: "spawn", monster: "archmage", at: { q: 8, r: 0 }, name: "Warden" });
        warden = byName(w, "Warden").id;
      },
      steps: [
        { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
        (w) => assert.ok(unknown(w.state, byName(w, "Warden")), "the party still does not know of the Warden"),
      ],
    }, {
      at: 1,
      hide: (w) => {
        assert.ok(unknown(w.state, byName(w, "Warden")), "the party does not know of the Warden");
        const err = w.act("dm", { type: "cast", actor: warden, spell: c.spell, ...c.aim(warden) });
        assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
        assert.ok(w.raw.dm.some((m) => m.t === "update" && (m.events ?? []).some((e) => e.type === "cast" && e.actor === warden && e.spell === c.spell)), "the DM saw it cast");
        if (c.spent) assert.equal(byName(w, "Warden").uses[c.spent[0]], c.spent[1], "a use of the day was spent");
      },
      plain: (w) => { w.must({ type: "setting", key: "autoEngage", value: false }); },
    });
  });
}
