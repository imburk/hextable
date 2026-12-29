// #2295, Chromatic Orb's leap: the question offers only what the party knows of. Twin: a creature the party does not know of stands within 30 feet of the target in one world and far off in the other.
// Pat casts at a level 9 slot (11d8, so two always match) and is asked where it leaps; Sam watches. Without the guard (engine/hitspells.js `leap`) Pat is offered the lurker in one world only, and this fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };

const scenario = {
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "setting", key: "autoEngage", value: false });
    ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: { q: -13, r: i } }); });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 9: 1 }, slotsMax: { 9: 1 } });
    s.entities.wizard.spells.push("chromatic-orb");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Target" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 0 }, name: "Near" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 }, name: "Lurk" });
    for (const n of ["Target", "Near", "Lurk"]) Object.assign(byName(w, n), { hp: 900, maxHp: 900, ac: 1 });
    w.must({ type: "startEncounter", center: { q: -5, r: 0 }, radius: 14 });
    turnOf(w, "wizard");
    byName(w, "Lurk").hidden = true;
  },
  steps: [{ by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "chromatic-orb", target: byName(w, "Target").id, choice: "fire", slot: 9 }) }],
};

test("a creature the party does not know of, within reach of the orb's leap, changes nothing a player is sent", () => {
  const { plain, hidden } = twin(scenario, (w) => { byName(w, "Lurk").pos = { q: -4, r: 2, z: 0 }; });
  for (const w of [plain.w, hidden.w]) assert.equal(w.state.pending?.ask.trigger, "leap", "the question is up in both worlds");
  assert.ok(!hidden.w.state.pending.ask.options.some((o) => o.reaction === byName(hidden.w, "Lurk").id));
});
