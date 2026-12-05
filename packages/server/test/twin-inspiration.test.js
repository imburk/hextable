// Heroic Inspiration for a check with a secret DC (#1315): the DM's DC is 5 in one world and 30 in the other, so the same roll passes in one and fails in the other.
// The player is asked whether to reroll on every roll, and is sent the same bytes (the question, the check event, the patches) in both worlds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { INSPIRATION } from "../../rules/src/reactions.js";
import { twin } from "./twin.js";

for (const answer of [null, INSPIRATION]) {
  test(`a secret check's DC is not told by the question or what follows it (the player ${answer ? "rerolls" : "keeps the roll"})`, () => {
    twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", inspired: true });
        w.putIn();
      },
      steps: [
        { by: "dm", act: (w) => ({ type: "check", actor: "cleric", skill: "athletics", dc: w.variant === "hidden" ? 30 : 5 }) },
        (w) => { assert.ok(w.state.pending, "the player is asked in both worlds"); assert.equal(w.state.pending.ask.roll, "check"); },
        { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: answer }) },
        (w) => assert.equal(w.state.pending, undefined),
      ],
    }, { hide: () => {}, plain: () => {} });
  });
}
