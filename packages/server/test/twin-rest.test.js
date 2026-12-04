// An open Short Rest (#1238): a creature the party does not know of is not told of, and a player's `spendHitDie` naming it is refused in the words an id that is nothing gets.
import { test } from "node:test";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

test("rest: an open Short Rest is sent the same with and without a hidden creature in the world", () => {
  let ghost = null;
  const spawn = (w, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name, hidden: true }); ghost = byName(w, name).id; };
  twin({
    players: ["Pat"],
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hd: 3, hp: 3 });
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "shortRest", open: true } },
      { by: "Pat", act: { type: "spendHitDie", id: "fighter" } },
      { by: "Pat", act: () => ({ type: "spendHitDie", id: ghost }), allowError: true },      // refused, the same words
      { by: "Pat", act: { type: "spendHitDie", id: "rogue" }, allowError: true },
      { by: "dm", act: { type: "closeRest" } },
      { by: "Pat", act: { type: "spendHitDie", id: "fighter" }, allowError: true },
    ],
  }, { hide: (w) => spawn(w, "Ghost"), plain: (w) => { spawn(w, "Burnt"); delete w.state.entities[ghost]; } });
});
