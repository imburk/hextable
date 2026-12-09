// Light cast on a map object (#1536; docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster"): the object sheds light, and light changes what
// players see, so a Light the party has no way to know of must send players nothing. Twin worlds through the table server, each against a world where the cast was not made:
//  - a creature the DM keeps hidden lights a crate the party sees and stands beside, under the sight rule `light`: the crate's light is left out of what the party sees (sight.js
//    `lightSources`, as Daylight's of a hidden caster is, #1273), the cast does not show the caster, and the party walking about afterwards is sent the same tiles;
//  - a hidden creature lights a crate in a region of the map the party has never made out (in the dark, beyond its light and Darkvision), under `light`: the cast, its effect and the
//    lit crate are things players are sent nothing of, and the party looking again afterwards makes out no more than without it. (Under `los` and `light` a region is shown by line of
//    sight and its tiles are made out by light; a creature that casts from inside a region not yet shown shows the region, by design: world.js `showPlace`.)
// Each asserts that the hidden cast really happened and really lit the object. What is not claimed: a creature the party merely cannot see yet (not hidden by the DM) that lights an
// object under `los` or `light` sheds light the party sees, as it would by lighting a torch: light is physical, and that is the same in both worlds only if the cast is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lightSources } from "../../rules/src/sight.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const lit = (w) => (w.state.effects ?? []).find((fx) => fx.spell === "light" && fx.terrain?.object === "crate1");
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  Object.assign(s.map, { regions: [], objects: [], walls: [] });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
};
const crate = (w, q, r) => w.state.map.objects.push({ id: "crate1", def: "crate", level: w.state.map.levels[0].id, at: { q, r }, state: "standing" });

test("a creature the DM keeps hidden lights a crate the party sees: the players are sent what a world where it did not is sent, as the party walks about after", () => {
  let lurk = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark";
      w.must({ type: "setLight", actor: "fighter", light: { bright: 20, dim: 20 } });
      crate(w, -5, 0);
      w.must({ type: "spawn", monster: "mage", at: { q: -4, r: 0 }, name: "Lurk", hidden: true });
      lurk = byName(w, "Lurk").id;
      w.must({ type: "place", actor: "fighter", to: { q: -8, r: 0 } });      // look again: the crate is in the fighter's light
    },
    steps: [
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } } },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -8, r: -1 } } },
      (w) => {
        assert.equal(byName(w, "Lurk").hidden, true, "the caster is still hidden");
        for (const m of w.raw.Pat) assert.ok(!/Lurk|sheds light/.test(JSON.stringify(m)), "Pat was told of the cast");
      },
    ],
  }, {
    at: 1,
    hide: (w) => {
      const err = w.act("dm", { type: "cast", actor: lurk, spell: "light", object: "crate1" });
      assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
      const fx = lit(w);
      assert.ok(fx, "the crate is lit");
      assert.equal(byName(w, "Lurk").hidden, true, "the cast did not show the caster");
      assert.ok(lightSources(w.state).some((x) => x.fx === fx.id), "its light is in the game");
      assert.ok(!lightSources(w.state, { party: true }).some((x) => x.fx === fx.id), "and left out of what the party sees");
      assert.ok(w.raw.dm.some((m) => m.t === "update" && (m.events ?? []).some((e) => e.type === "cast" && e.actor === lurk && e.object === "crate1")), "the DM saw it cast");
    },
    plain: (w) => { w.must({ type: "setting", key: "autoEngage", value: false }); },
  });
});

test("a hidden creature lights a crate in a part of the map the party has never made out (a region in the dark, beyond its light and Darkvision): the players are sent what a world where it did not is sent", () => {
  let lurk = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      const s = w.state;
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      w.must({ type: "setLight", actor: "fighter", light: { bright: 20, dim: 20 } });
      s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 8), revealed: false });
      crate(w, 8, 0);
      w.must({ type: "spawn", monster: "mage", at: { q: 7, r: 0 }, name: "Lurk", hidden: true });      // out of the party's light and Darkvision, beside the vault, not in it: a creature that acts inside an unexplored region shows the region, by design (world.js `showPlace`)
      lurk = byName(w, "Lurk").id;
      w.must({ type: "place", actor: "fighter", to: { q: -8, r: 0 } });
    },
    steps: [
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      // The DM sets the fighter down a step on, twice: the party looks again.
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: -7, r: 0 } } },
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: -6, r: 1 } } },
      (w) => {
        for (const m of w.raw.Pat) assert.ok(!/Lurk|sheds light|crate1/.test(JSON.stringify(m)), "Pat was told of the vault's crate or its light");
      },
    ],
  }, {
    at: 1,
    hide: (w) => {
      const err = w.act("dm", { type: "cast", actor: lurk, spell: "light", object: "crate1" });
      assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
      assert.ok(lit(w), "the crate in the vault is lit");
      assert.equal(byName(w, "Lurk").hidden, true, "the cast did not show the caster");
      assert.ok(!lightSources(w.state, { party: true }).some((x) => x.fx === lit(w).id), "its light is left out of what the party sees");
    },
    plain: (w) => { w.must({ type: "setting", key: "autoEngage", value: false }); },
  });
});
