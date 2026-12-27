// #2231: the line a push writes. Both worlds have a creature the party does not know of standing in a Thunderwave (another kind, another name), which is pushed; the party must be sent the same bytes in both.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../../rules/src/engine.js";
import { twin } from "./twin.js";

const DM = { role: "dm", userId: "dm" };
const creature = (w, name, monster) => {
  const r = apply(w.state, { type: "spawn", monster, at: { q: 2, r: 0 }, name }, DM); assert.ok(r.ok, r.error);
  const g = Object.values(w.state.entities).find((e) => e.name === name);
  Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { con: -40 } });
  const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error);
};
const wave = (w) => {
  for (let i = 0; i < 30 && current(w.state) !== "wizard"; i++) w.must({ type: "endTurn", actor: current(w.state) });
  w.must({ type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } });
  const g = Object.values(w.state.entities).find((e) => e.name === "Ghost" || e.name === "Other");
  assert.deepEqual([g.pos.q, g.pos.r], [4, 0], "it was pushed");
};
const scenario = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.walls = []; s.map.objects = [];
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 }, owner: w.ids.Pat, ownerName: "Pat" });
    s.entities.wizard.spells.push("thunderwave");
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  },
  steps: [wave],
};

test("a push of a creature the party does not know of: no line, and the same bytes whichever creature it is", () => {
  const r = twin(scenario, { hide: (w) => creature(w, "Ghost", "goblin-warrior"), plain: (w) => creature(w, "Other", "wolf") });
  const sent = JSON.stringify(r.hidden.raw.Pat) + JSON.stringify(r.plain.raw.Pat);
  for (const k of ["Ghost", "Other"]) assert.ok(!sent.includes(k), `nothing of what it is: ${k}`);
});
