// #2427: the card for an opened chest is the DM's. A loot package lying at the chest that the players have not been shown is the DM's too: they are sent the same bytes with it and without.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

test("opening a chest: a loot package not shown changes nothing a player is sent, and the DM's card is made either way", () => {
  const cards = [];
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      s.map.objects.push({ id: "chest1", def: "chest", level: s.map.levels[0].id, at: { q: 1, r: 0 }, state: "closed" });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -9, 2], ["cleric", -8, 0], ["wizard", -9, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "use", actor: "fighter", object: "chest1", verb: "open" } },
      (w) => { cards.push((w.state.todo?.cards ?? []).filter((c) => /give what is inside/.test(c.text)).length); },
    ],
  }, {
    hide: (w) => { w.state.shops = [{ id: "sh1", kind: "loot", name: "SECRET-HOARD", from: null, lists: [], lines: [{ id: "l1", name: "Rope", qty: 1 }], coins: {}, at: { object: "chest1" }, overrides: {}, shown: "none", quotes: [], joint: [], waits: {}, seq: 0 }]; },
    plain: () => {},
  });
  assert.deepEqual(cards, [1, 1]);
});
