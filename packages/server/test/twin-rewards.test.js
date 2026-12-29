// #2305: what the DM has typed into unsettled rewards (coins, a thing of the game, a line kept as words or picked) is the DM's
// alone. The hidden thing is the lines themselves: in one world they are coins and a scroll, in the other plain rope.
import { test } from "node:test";
import { twin } from "./twin.js";

const add = (w, lines) => w.must({ type: "conclusion", edit: { loot: { add: lines } } });
const set = (w, how) => w.must({ type: "conclusion", edit: { loot: { set: Object.fromEntries([[w.state.conclusion.loot[how.at].id, how.to]]) } } });

test("rewards: typed coins, a scroll, a line kept as words and a pick are sent to no player before the rewards are shown", () => {
  twin({
    setup(w) {
      w.must({ type: "startEncounter", center: w.state.entities.m1.pos, radius: 30 });
      for (const o of [...w.state.encounter.order]) {
        const e = w.state.entities[o.id];
        if (e.side === "foe" && w.state.encounter) w.must({ type: "harm", actor: e.id, amount: e.hp });
      }
    },
    steps: [{ by: "Pat", send: { type: "sync" } }],
  }, {
    hide(w) {
      const to = w.state.conclusion.party[0];
      add(w, [{ name: "20 gp", to }, { name: "Spell Scroll of Shield", to }, { name: "+1 crossbow" }]);
      set(w, { at: 0, to: { words: true } });
      set(w, { at: 2, to: { item: "weapon-plus-1", base: "heavy-crossbow" } });
    },
    plain(w) {
      add(w, [{ name: "Rope" }, { name: "Rope" }, { name: "Rope" }]);
      set(w, { at: 0, to: { words: true } });
      set(w, { at: 2, to: { words: true } });
    },
  });
});
