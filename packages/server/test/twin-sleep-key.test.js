// #1628 (DEBT T362, T366): the `sleep` key a save step leaves on the part that repeats the save is the engine's own reading and is never sent (view-zones.js deletes it).
// A creature the party does not know of (hidden by the DM) breathes a sleep on a party creature, whose save fails, and the repeat runs at the end of the creature's turn. The two worlds differ in one thing only:
// in the hidden one the creature's save step says `sleep: "magic"` (as a homebrew monster's may), in the plain one it does not. Every player must be sent the same bytes, and the part the party creature is sent has no `sleep`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { playerView } from "../../rules/src/view.js";
import { twin } from "./twin.js";

const partsOf = (effects, id) => effects.flatMap((x) => x.parts).filter((p) => p.target === id && p.cond === "incapacitated");
test("a hidden creature's sleep action: the key on the part it lays is not sent, and the repeated save reads the same to the players", () => {
  let ghost = null, keyed = false, sawRepeat = false;
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -1, 0], ["rogue", -8, 1], ["cleric", -8, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 900, maxHp: 900, saveBonus: { con: -100 } });
      w.must({ type: "spawn", monster: "brass-dragon-wyrmling", at: { q: 1, r: 0 }, name: "Ghost", hidden: true });
      ghost = Object.values(s.entities).find((e) => e.name === "Ghost").id;
      Object.assign(s.entities[ghost], { hp: 900, maxHp: 900 });
      s.entities[ghost].actions = structuredClone(s.entities[ghost].actions);      // the action is this creature's own
      assert.ok(unknown(s, s.entities[ghost]), "the party does not know of the Ghost");
    },
    steps: [
      (w) => {
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
        for (let i = 0; i < 20 && current(w.state) !== ghost; i++) w.must({ type: "endTurn", actor: current(w.state) });
        assert.equal(current(w.state), ghost);
      },
      (w) => {
        w.must({ type: "act", actor: ghost, action: "sleep-breath", hex: { q: -2, r: 0 } });
        const f = w.state.entities.fighter, own = partsOf(w.state.effects, "fighter");
        assert.ok(f.cond.incapacitated && own.length === 1, "the first save failed: Incapacitated, by a repeating part");
        assert.equal(own[0].sleep, keyed ? "magic" : undefined, "the engine keeps the key (hidden world) or none (plain world)");
        const sent = partsOf(playerView(w.state, { role: "player", userId: w.ids.Pat }).effects, "fighter");
        assert.equal(sent.length, 1, "the party is sent the part");
        assert.ok(!("sleep" in sent[0]), "the part a player is sent has no `sleep` key");
      },
      (w) => {
        for (let i = 0; i < 20 && current(w.state) !== "fighter"; i++) w.must({ type: "endTurn", actor: current(w.state) });
        w.must({ type: "endTurn", actor: "fighter" });
        sawRepeat = true;
        assert.ok(w.state.entities.fighter.cond.unconscious, "the repeat ran and failed: asleep");
      },
    ],
  }, {
    hide: (w) => {
      keyed = true;
      w.state.entities[ghost].actions.find((a) => a.id === "sleep-breath").effects[0].sleep = "magic";
    },
    plain: () => { keyed = false; },
  });
  assert.ok(sawRepeat);
});
