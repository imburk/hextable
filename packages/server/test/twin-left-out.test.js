// #2024 (Isaac's Cliff Keep rehearsal): the DM's call for initiative leaves out the foes staged in a room the party has not been shown, and the fight is not closed while they stand in its arena (the DM is asked,
// engine/encounter.js `checkEnd`). Played through the table server: the one foe in plain sight is struck down and two rounds go by with the fight held open. The foe left out is a hidden, module-staged creature:
// an Ogre called the Warden in one world, a goblin called the rat-catcher on another cell of the barracks in the other (the number of foes left out cannot be varied: the ids share one counter, DEBT T11).
// Players are sent the fight going on, the heroes' order and nothing else, the same bytes in both: no name, no room, no "someone". The DM's stream differs and carries the card. Fails if the question or the
// note reaches a player (tried: the note made not `partial`).
//
// What no twin can show is a world with nobody left out beside this one: there the fight closes with its rewards, here it stays on. That a fight stays on is the one thing players are sent, as of a fight with a foe
// they cannot see; who, where and how many are not.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { current } from "../../rules/src/engine.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const BARRACKS = H.range({ q: 0, r: 0 }, 7).filter((h) => h.q >= 4).map(H.col);
const putIn = (monster, at, name) => (w) => {
  w.must({ type: "spawn", monster, at, name, hidden: true });
  const e = byName(w, name);
  e.enc = "cliff/E1";
};

test("a fight held open for foes left out (twin): players are sent the same bytes whoever the foe in the barracks is", () => {
  const r = twin({
    setup(w) {
      const s = w.state, tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: "stone" }]));
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -3, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
        regions: [{ id: "barracks", name: "The barracks", level: "ground", hexes: BARRACKS, revealed: false }] }) });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -2, 0], ["cleric", -3, 0], ["rogue", -2, 1], ["wizard", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Skeleton 4" });
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => { w.must({ type: "harm", actor: byName(w, "Skeleton 4").id, amount: 500 }); },
      (w) => { for (let i = 0; i < 9; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Who is there?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("ogre", { q: 5, r: 0 }, "The Warden"), plain: putIn("goblin-warrior", { q: 6, r: -1 }, "The rat-catcher") });
  for (const world of [r.plain, r.hidden]) {
    const s = world.w.state, foe = Object.values(s.entities).find((e) => e.enc);
    assert.ok(s.encounter && s.encounter.round >= 2, "the fight is still on, two rounds in");
    assert.ok(!s.encounter.order.some((o) => o.id === foe.id), "the hidden case happened: the foe in the barracks is outside the order");
    assert.equal(s.map.regions[0].revealed, false, "and the barracks is still not shown");
    const dm = JSON.stringify(world.raw.dm);
    assert.ok(dm.includes("Foes still stand") && dm.includes("The barracks"), "the DM is asked, naming the room");
    assert.ok(dm.includes("These creatures stay") || dm.includes("One creature stays out of this fight"), "and told at the call");
  }
  for (const n of ["Pat", "Sam"]) {
    const raw = JSON.stringify(r.hidden.raw[n]);
    for (const bad of ["Warden", "Ogre", "ogre", "barracks", "Foes still stand", "stays out", "outAsked", "someone"]) assert.ok(!raw.includes(bad), `${n} was sent "${bad}"`);
    assert.ok(!r.hidden.raw[n].some((m) => (m.state ?? m.patch)?.entities?.[Object.values(r.hidden.w.state.entities).find((e) => e.enc).id]), `${n} is sent no record of it`);
  }
});
