// A guided game's cues to the DM (docs/specs/guided-scenario.md, G7) are the DM's alone: a table whose game keeps cues, which come up as
// cards on the DM's to-do tray as the turns pass, sends every player the same bytes as one that keeps none (twin.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const ENC = "guided/foes";
const end = (w) => ({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id });

test("guide cards: a game that keeps cues for the DM is sent to players the same as one that keeps none", () => {
  let cards = 0;
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      const foes = Object.values(s.entities).filter((e) => e.side !== "party");
      assert.ok(foes.length >= 1, "the starter valley has foes");
      for (const e of foes) e.enc = ENC;
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => { const at = w.state.entities.fighter.pos; return { type: "startEncounter", center: { q: at.q, r: at.r }, radius: 40 }; } },
      ...Array.from({ length: 12 }, () => ({ by: "dm", act: end, allowError: true })),
      { by: "Pat", send: { type: "sync" } },
      (w) => { if (w.state.guide) cards = (w.state.todo?.cards ?? []).filter((c) => c.kind === "guide").length; },
    ],
  }, {
    hide: (w) => {
      w.state.guide = { module: "guided", scripted: 2, cues: [{ id: "c1", round: 1, enc: ENC, text: "The foes hold back this round." }, { id: "c2", round: 2, enc: ENC, text: "Now they charge." }], shown: [] };
    },
    plain: () => {},
  });
  assert.ok(cards >= 1, `the hidden world's DM got guide cards (${cards})`);
});
