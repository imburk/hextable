// Twin worlds for hung lights (#2295, Dancing Lights): a light over ground the players are not sent is not sent either, so two worlds that differ only in where a hidden foe's light hangs there send the same bytes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../../rules/src/engine.js";
import { playerView } from "../../rules/src/view.js";
import { twin } from "./twin.js";

const lamps = (w) => w.state.effects.find((f) => f.spell === "dancing-lights").lamps;

test("lamps: a hidden foe's lights in a room not explored are sent to nobody, wherever in it they hang", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state, lvl = s.map.levels[0].id;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party" && id !== "m1") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      const foe = s.entities.m1;
      foe.pos = { q: 8, r: 0, z: 0 }; foe.spells = ["dancing-lights"];
      const r = apply(s, { type: "cast", actor: "m1", spell: "dancing-lights", points: [{ q: 9, r: 0 }] }, { role: "dm" });
      assert.equal(r.ok, true, r.error);
      foe.hidden = true;
      s.map.regions.push({ id: "vault", name: "The vault", level: lvl, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 7), revealed: false });
      w.putIn();
    },
    steps: [
      (w) => {
        const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
        assert.equal(v.effects.some((f) => f.lamps), false, "no light of the vault is sent");
        const open = structuredClone(w.state);
        open.map.regions.find((r) => r.id === "vault").revealed = true;
        assert.equal(playerView(open, { role: "player", userId: w.ids.Pat }).effects.some((f) => f.lamps), true, "and with the room explored it is");
      },
      { by: "Pat", send: { type: "sync" } },
    ],
  }, (w) => { lamps(w).list[0] = { q: 10, r: 0, z: 0 }; });
});
