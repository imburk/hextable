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

// A fight running (review of #2365): the move shows nobody. `inside`: the passenger rides within the arena and out of the order; else it is carried onto the arena from outside.
const fought = (grid, inside) => twin({
  players: ["Pat"],
  ...(grid === "square" ? { grid } : {}),
  setup(w) {
    const s = w.state;
    w.foe = structuredClone(Object.values(s.entities).find((e) => e.side !== "party"));
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    Object.assign(s.map, { walls: [], objects: [], regions: [] });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -2, 3], ["cleric", -2, 4], ["wizard", -3, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    s.map.objects.push({ id: "v", def: "cart", level: s.map.levels[0].id, at: { q: -9, r: 1 }, state: "standing" });
    s.entities.seen = { ...structuredClone(w.foe), id: "seen", pos: { q: 0, r: 3, z: 0 }, hidden: false };
    w.must({ type: "startEncounter", center: inside ? { q: -5, r: 2 } : { q: -2, r: 2 }, radius: inside ? 12 : 4 });
    assert.equal(!!s.encounter.arena["-8,1"], inside, "where the passenger starts");
    w.putIn();
  },
  steps: [
    { by: "dm", act: { type: "setObject", object: "v", to: { q: -3, r: 1 } } },
    (w) => {
      const g = w.state.entities[w.foe.id];
      if (!g) return;
      assert.deepEqual(g.pos, { q: -2, r: 1, z: 0 }, "carried");
      assert.ok(w.state.encounter.arena["-2,1"] && g.hidden && !w.state.encounter.order.some((o) => o.id === g.id), "still hidden and out of the order");
    },
    { by: "Pat", send: { type: "sync" } },
  ],
}, (w) => { w.state.entities[w.foe.id] = { ...w.foe, pos: { q: -8, r: 1, z: 0 }, hidden: true }; });

for (const grid of ["hex", "square"]) {
  test(`${grid}: in a fight, a hidden passenger on the arena is not told of`, () => { fought(grid, true); });
  test(`${grid}: in a fight, a hidden passenger carried onto the arena is not told of`, () => { fought(grid, false); });
}
