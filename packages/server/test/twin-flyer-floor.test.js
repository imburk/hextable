// DEBT T252 (found by the review of #1481): a floor players are not sent in a flyer's column changes whether, and where, a flyer they see can land. `moveOptions` reads the real surfaces of the column
// for its way straight down (world.js: the landing a flyer off the 5-foot steps makes, `column`), as `airspace` reads the real surfaces for a place in the air, so a flyer 8 feet up over a loft (a floor
// 3 feet up in a room not revealed) lands on the loft where over the bare ground it comes down to the ground, and the way it takes to a place differs; the players are sent the path of the move.
// A `todo` twin until T252 is settled: the one hidden thing is the loft; the DM flies the sword to the ground under it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

test("a seen flyer comes down the same way over a floor players are not sent as over none", { todo: "T252" }, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      w.must({ type: "spawn", monster: "animated-flying-sword", at: { q: 7, r: -1 }, name: "Wing" });
      byName(w, "Wing").pos = { q: 7, r: -1, z: 8 };
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Wing").id, to: { q: 7, r: -1, z: 0 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      w.state.map.levels.push({ id: "loft", name: "Loft", z: 3, tiles: { "7,-1": { t: "stone" } } });
      w.state.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: ["7,-1"], revealed: false });
    },
    plain: () => {},
  });
  assert.ok(res);
});
