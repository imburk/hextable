// #1688 (DEBT T389): a light a spell puts on its caster (Sunbeam, `to: "caster"`) or on its target until the end of the caster's next turn (Starry Wisp, `ends`) is light, and light
// changes what players see, so a creature the party does not know of must not be told of by it.
// What a hidden creature (`hidden: true`) can do here is nothing: a fight reveals it (`startEncounter`, a `revealed` event), a harmful cast outside one starts a fight that does, or is refused when
// no party creature is in range, and a creature in a region not yet explored does not join a fight at all. So the thing the party does not know of is a creature in an unexplored room (a vault) that
// the light the party's own spells shed reaches: the party's wizard casts Sunbeam (its light on the caster reaches into the vault) and its cleric a Starry Wisp at a foe, in a fight, and the light
// goes out with the spell and at the end of the cleric's next turn. Twin worlds through the table server, one with the creature in the vault (alive, dead, or nobody) and one without; under the
// sight rule `rooms` (the table's default) a light changes no region and no creature the party is sent.
// Each case asserts the lights really were laid and went out. What is not claimed: under the sight rules `los` and `light` a creature in open ground is seen by line of sight, and in the dark a light falls on it, as a torch would show it: light is physical.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };
const GHOST = { q: 8, r: 3 };      // inside the vault, off the line of the beam, within the 60 feet the caster's light reaches
const toTurn = (id) => (w) => { for (let i = 0; i < 40 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, `it is ${id}'s turn`); };
const fxOf = (w, spell) => w.state.effects?.find((x) => x.spell === spell);

for (const state of ["alive", "dead", "nobody"]) test(`a light the party's Sunbeam and Starry Wisp lay reaches a creature the party does not know of in an unexplored room (${state}): the players are sent what a world with no creature there is sent`, () => {
  let mark = null;
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      Object.assign(s.map, { objects: [], walls: [] });
      s.map.regions = [{ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false }];
      s.map.levels[0].light = "dark";
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -2, 0], ["rogue", -2, 1], ["cleric", 0, 1], ["wizard", 0, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { slots: { 6: 2 }, slotsMax: { 6: 2 } });
      s.entities.wizard.spells.push("sunbeam");
      s.entities.cleric.spells.push("starry-wisp");
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Mark" });
      mark = byName(w, "Mark").id;
      Object.assign(byName(w, "Mark"), { ac: 1, hp: 900, maxHp: 900 });
      byName(w, "Mark").abil.con = 1;
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
    },
    steps: [
      toTurn("wizard"),
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: 12, r: 0 } } },
      (w) => { assert.deepEqual([w.state.entities.wizard.light?.bright, w.state.entities.wizard.light?.dim], [30, 30], "the wizard carries the light"); assert.equal(byName(w, "Mark").light, undefined, "and the foe in the line does not"); },
      toTurn("cleric"),
      { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "starry-wisp", target: mark }) },
      (w) => { assert.deepEqual([byName(w, "Mark").light?.bright, byName(w, "Mark").light?.dim], [0, 10], "the foe is lit"); },
      { by: "Pat", act: { type: "endTurn", actor: "cleric" } },
      toTurn("cleric"),
      { by: "Pat", act: { type: "endTurn", actor: "cleric" } },
      (w) => { assert.equal(byName(w, "Mark").light, undefined, "its light is out at the end of the cleric's next turn"); },
      toTurn("wizard"),
      { by: "Pat", act: (w) => ({ type: "endEffect", actor: "wizard", effect: fxOf(w, "sunbeam").id }) },
      (w) => { assert.equal(w.state.entities.wizard.light, undefined, "the beam's light goes with the spell"); },
    ],
  }, {
    at: 0,
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Ghost" });
      const o = byName(w, "Ghost");
      o.pos = { ...GHOST, z: 0 };
      if (state === "dead") { o.hp = 0; o.dead = true; }
      if (state === "nobody") delete w.state.entities[o.id];
      else assert.ok(unknown(w.state, o), "the party does not know of it");
    },
    plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Ghost" }); delete w.state.entities[byName(w, "Ghost").id]; },
  });
});
