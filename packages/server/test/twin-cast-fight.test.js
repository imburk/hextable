// #2057: a cast out of a fight starts one that holds what it caught, however far, so its arena is widened. What else stands in the widened part (a creature the DM hid behind the caster, say) is
// left out of the fight and as it was: every player is sent the same bytes with it there or not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);

test("Fireball at a foe 110 ft away, with a hidden ambusher 90 ft behind the caster or none: the same bytes to every player", () => {
  let cast = 0;
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      lv.tiles = {};
      for (let q = -20; q <= 26; q++) for (let r = -6; r <= 6; r++) lv.tiles[`${q},${r}`] = { t: "grass" };
      s.map.walls = []; s.map.objects = []; s.map.regions = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -1, 1], ["rogue", -2, 0], ["cleric", -3, 1]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      w.must({ type: "spawn", monster: "animated-armor", at: { q: 22, r: 0 }, name: "Armor" });
      const wiz = s.entities.wizard;
      wiz.spells.push("fireball"); wiz.slots = { ...wiz.slots, 3: 1 };
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q: 22, r: 0 } } },
      (w) => {
        const s = w.state;
        assert.ok(s.encounter?.order.some((o) => o.id === named(s, "Armor").id), "the fight holds the foe aimed at");
        assert.ok(s.encounter.radius >= 22, "its arena is widened past the ambusher's place");
        cast++;
      },
    ],
  }, (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -18, r: 0 }, name: "Ambusher", hidden: true }));
  assert.equal(cast, 2, "both worlds reached the fight");
});
