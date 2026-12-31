// What a player is told of another player's homebrew hero under Encumbrance (#2378): its gear and purse are not sent to them, so neither is
// anything of its load. The same script in two worlds that differ only in what that hero carries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { speedOf } from "../../rules/src/modifiers.js";
import { twin } from "./twin.js";

test("twin: a homebrew hero laden or not is sent to the other players the same", () => {
  let laden = 0;
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const e = w.state.entities.cleric;
      e.tpl = "hb-twin-hero";                                   // a homebrew block, and nobody at the table plays it: its record is not sent to a player
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(w.state.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam" });
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "setting", key: "encumbrance", value: "strict" } },
      (w) => { if (speedOf(w.state, w.state.entities.cleric) === 0) laden += 1; },
      { by: "dm", act: { type: "give", actor: "cleric", coins: { cp: 1 } } },
      { by: "Sam", send: { type: "sync" } },
    ],
  }, (w) => { w.state.entities.cleric.coins = { cp: 1_000_000 }; });
  assert.equal(laden, 1, "the hidden case happened: the hero is stopped by its load in one world");
});
