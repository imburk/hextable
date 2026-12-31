// A vehicle that carries creatures (travel.md, Decision 8, stage W11): a passenger the players may not know of goes along, and the move says nothing of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const run = (grid, dead) => twin({
  players: ["Pat"],
  ...(grid === "square" ? { grid } : {}),
  setup(w) {
    const s = w.state;
    w.foe = structuredClone(Object.values(s.entities).find((e) => e.side !== "party"));
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    Object.assign(s.map, { walls: [], objects: [], regions: [] });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -9, 3], ["cleric", -9, 4], ["wizard", -10, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    s.map.objects.push({ id: "v", def: "cart", level: s.map.levels[0].id, at: { q: -9, r: 1 }, state: "standing" });
    w.putIn();
  },
  steps: [
    { by: "dm", act: { type: "setObject", object: "v", to: { q: -3, r: 1 } } },
    (w) => {
      assert.deepEqual(w.state.entities.fighter.pos, { q: -3, r: 1, z: 0 }, "the hero went along");
      const g = w.state.entities[w.foe.id];
      if (g) assert.deepEqual(g.pos, { q: -2, r: 1, z: 0 }, "and so did the hidden passenger");
    },
    { by: "Pat", send: { type: "sync" } },
  ],
}, (w) => { w.state.entities[w.foe.id] = { ...w.foe, pos: { q: -8, r: 1, z: 0 }, hidden: true, ...(dead ? { dead: true, hp: 0 } : {}) }; });

for (const grid of ["hex", "square"]) {
  test(`${grid}: a hidden passenger is not told of by the vehicle's move`, () => { run(grid, false); });
  test(`${grid}: nor is a hidden dead one`, () => { run(grid, true); });
}
