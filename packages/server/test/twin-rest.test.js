// An open Short Rest (#1238): a creature the party does not know of is named in the DM's `restOpen.ids` but never in what players are sent, whether it is alive, dead or gone,
// and a player's `spendHitDie` naming it is refused in the words an id that is nothing gets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

for (const fate of ["alive", "dead", "gone"]) {
  test(`rest: an open Short Rest is sent the same with and without a hidden creature in it (${fate})`, () => {
    let ghost = null, hiddenWorld = false;
    const spawn = (w, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name, hidden: true }); ghost = byName(w, name).id; };
    twin({
      players: ["Pat"],
      setup(w) {
        Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hd: 3, hp: 3 });
        w.putIn();
      },
      steps: [
        // The DM names the hidden creature too where there is one (in the plain world there is nothing to name).
        { by: "dm", act: (w) => ({ type: "shortRest", open: true, ids: byName(w, "Ghost") ? ["fighter", "rogue", ghost] : ["fighter", "rogue"] }) },
        (w) => { hiddenWorld = !!byName(w, "Ghost"); if (hiddenWorld) assert.ok(w.state.restOpen.ids.includes(ghost), "the hidden creature is in the DM's restOpen.ids"); },
        { by: "Pat", act: { type: "spendHitDie", id: "fighter" } },
        { by: "Pat", act: () => ({ type: "spendHitDie", id: ghost }), allowError: true },      // refused, the same words
        (w) => { const g = byName(w, "Ghost"); if (!g) return; if (fate === "dead") Object.assign(g, { hp: 0, dead: true }); else if (fate === "gone") delete w.state.entities[g.id]; },
        { by: "Pat", act: { type: "spendHitDie", id: "rogue" }, allowError: true },
        { by: "Pat", act: () => ({ type: "spendHitDie", id: ghost }), allowError: true },
        { by: "dm", act: { type: "closeRest" } },
        { by: "Pat", act: { type: "spendHitDie", id: "fighter" }, allowError: true },
      ],
    }, { hide: (w) => spawn(w, "Ghost"), plain: (w) => { spawn(w, "Burnt"); delete w.state.entities[ghost]; } });
  });
}
