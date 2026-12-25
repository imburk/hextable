// The rename of a creature (#2138) in two worlds that differ only in the creature's old name: every player is sent the same bytes, whether it was hidden, in plain sight or dead when it was renamed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const foe = (w) => Object.values(w.state.entities).find((e) => e.tpl === "wight");
const run = (kind) => {
  const seen = [];
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "claim", entity: "fighter", user: w.ids.Pat, userName: "Pat" });
      w.putIn();
      if (kind === "dead") w.must({ type: "setHp", actor: foe(w).id, hp: 0 });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "rename", actor: foe(w).id, name: "The Ferryman" }) },
      (w) => { seen.push(foe(w).name); },
      { by: "Pat", send: { type: "sync" } },
      { by: "dm", act: (w) => ({ type: "reveal", actor: foe(w).id, hidden: false }), allowError: true },
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, allowError: true },
      { by: "Pat", send: { type: "history" } },
      { by: "dm", act: { type: "endEncounter" }, allowError: true },
      { by: "dm", act: (w) => ({ type: "remove", actor: foe(w).id }) },
    ],
  }, {
    hide: (w) => w.must({ type: "spawn", monster: "wight", at: { q: 2, r: 2 }, hidden: true }),
    plain: (w) => w.must({ type: "spawn", monster: "wight", at: { q: 2, r: 2 }, hidden: true, name: "Grey Tom" }),
  });
  assert.deepEqual(seen, ["The Ferryman", "The Ferryman"], "both worlds renamed it");
};
for (const kind of ["hidden", "dead"]) test(`rename: the old name of a ${kind} creature is never told`, () => run(kind));

test("rename: a creature in plain sight is renamed with no word of it to the players", () => {
  let id = null;
  const lines = [];
  twin({
    players: ["Pat"],
    setup(w) { w.must({ type: "setting", key: "autoEngage", value: false }); w.must({ type: "spawn", monster: "wight", at: { q: 2, r: 2 } }); id = foe(w).id; w.putIn(); },
    steps: [(w) => { lines.push(w.state.timeline.filter((e) => e.type === "renamed").length); assert.equal(foe(w).name, "The Ferryman"); }, { by: "Pat", send: { type: "history" } }],
  }, {      // renamed once, or twice by way of its kind's name: the record differs, the players' messages after it do not
    hide: (w) => { w.state.entities[id].name = "Wight of the Mere"; w.must({ type: "rename", actor: id, name: "The Ferryman" }); },
    plain: (w) => { w.state.entities[id].name = "Grey Tom"; w.must({ type: "rename", actor: id, name: "The Ferryman" }); },
  });
  assert.deepEqual(lines, [1, 1]);
});
