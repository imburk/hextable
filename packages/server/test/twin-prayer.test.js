// Prayer of Healing (#2295) cast by a creature the party does not know of, on itself: the Short Rest it gives is the DM's business. The two worlds differ only in whether it works
// on that creature (it has had the spell since its last Long Rest in one of them), and every player is sent the same bytes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

test("a Short Rest given to a creature the party does not know of opens nothing for the players", () => {
  let ghost = null;
  const rested = [];
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" });
      s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -6, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost" });
      ghost = Object.values(s.entities).find((e) => e.name === "Ghost").id;
      Object.assign(s.entities[ghost], { spells: ["prayer-of-healing"], slots: { 2: 2 }, slotsMax: { 2: 2 }, level: 5, hp: 1, maxHp: 30, hd: 2, hitDie: 6 });
    },
    steps: [
      (w) => { w.act("dm", { type: "cast", actor: ghost, spell: "prayer-of-healing", targets: [ghost], slot: 2 }); },
      (w) => { rested.push(w.state.entities[ghost].hp > 1); },
    ],
  }, { at: 0, hide: () => {}, plain: (w) => { w.state.entities[ghost].prayed = true; } });
  assert.deepEqual([...rested].sort(), [false, true], "it worked in one world and not the other");
});
