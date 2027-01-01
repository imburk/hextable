// #2432: a fight that has never had a foe stays open. A foe a module staged, hidden on ground not shown, stays outside the order: players are sent the same bytes with it and with none.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { current } from "../../rules/src/engine.js";
import { twin } from "./twin.js";

test("a fight with no foe (twin): a staged foe outside the order changes nothing players are sent", () => {
  const LEDGE = H.range({ q: 0, r: 0 }, 7).filter((h) => h.q >= 4).map(H.col);
  const r = twin({
    setup(w) {
      const s = w.state, tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: "stone" }]));
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -3, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
        regions: [{ id: "ledge", name: "The altar ledge", level: "ground", hexes: LEDGE, revealed: false }] }) });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, k] of [["fighter", -2, 0], ["cleric", -3, 0], ["rogue", -2, 1], ["wizard", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r: k } });
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => { for (let i = 0; i < 10; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anyone?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "ogre", at: { q: 5, r: 0 }, name: "The Warden", hidden: true });
      Object.values(w.state.entities).find((e) => e.name === "The Warden").enc = "m/e1";
    },
    plain: (w) => { w.state.seq++; },
  });
  for (const world of [r.plain, r.hidden]) {
    assert.ok(world.w.state.encounter?.round >= 2, "the fight is still on, two rounds in");
    assert.ok(JSON.stringify(world.raw.dm).includes("No foe is in this fight"), "the DM is told");
  }
  const s = r.hidden.w.state, foe = Object.values(s.entities).find((e) => e.name === "The Warden");
  assert.ok(foe && !s.encounter.order.some((o) => o.id === foe.id), "the hidden case happened: a foe stands outside the order");
  assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Outside the initiative order: The Warden"), "and the DM is told of it");
  for (const n of ["Pat", "Sam"]) for (const bad of ["Warden", "No foe is in this fight", "foeless"]) assert.ok(!JSON.stringify(r.hidden.raw[n]).includes(bad), `${n} was sent "${bad}"`);
});
