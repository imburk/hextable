// #2024 (Isaac's Cliff Keep rehearsal): the DM's call for initiative leaves out the foes staged in a room the party has not been shown. Such a foe is not known to the party, so it changes nothing players are sent: the
// fight closes as it always did when the one in plain sight falls, and the DM alone is told, at the call and at the close, who stands in which room (engine/resolve.js `startEncounter`, encounter.js `checkEnd`).
// Played through the table server in two worlds: a hidden, module-staged Ogre in the barracks, or nobody there (the plain world burns the id, DEBT T11). Players are sent the same bytes in both, to the die;
// the DM's stream differs and carries the notes. Fails if either note reaches a player (tried: the note made not `partial`).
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

test("a foe staged in a room not shown (twin): the fight closes as with nobody there, players are sent the same bytes", () => {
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
      (w) => { for (let i = 0; i < 4 && w.state.encounter; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Who is there?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("ogre", { q: 5, r: 0 }, "The Warden"), plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "burn" }); delete w.state.entities[byName(w, "burn").id]; } });
  for (const world of [r.plain, r.hidden]) assert.equal(world.w.state.encounter, null, "the fight closed as won in both worlds");
  const dm = JSON.stringify(r.hidden.raw.dm);
  assert.ok(dm.includes("One creature stays out of this fight") && dm.includes("The barracks"), "the DM is told at the call");
  assert.ok(dm.includes("The fight is won, but one foe still stands") && dm.includes("not shown to the party: The barracks"), "and at the close, naming the room");
  assert.ok(!JSON.stringify(r.plain.raw.dm).includes("still stands"), "with nobody there, nothing");
  for (const n of ["Pat", "Sam"]) {
    const raw = JSON.stringify(r.hidden.raw[n]);
    for (const bad of ["Warden", "Ogre", "ogre", "barracks", "Foes still stand", "stays out", "still stands", "knew"]) assert.ok(!raw.includes(bad), `${n} was sent "${bad}"`);
  }
});
