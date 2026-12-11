// #1685: Compulsion walks each charmed creature the way its caster directed, at the start of the creature's turn, and the engine's walk of a foe the party knows of is laid out as if a creature the party
// does not know of were not there (engine/world.js `moveOptions`, #1456), as every forced walk is. The hidden thing is a creature (alive, dead, or nobody) standing where the charmed foe's walk ends, in the
// open ground outside the fight; the plain world burns its id (DEBT T11). Every player must be sent the same bytes in each state.
// Each body asserts its hidden case happened (the foe's walk ends in the creature's space) and fails with `moveOptions` counting every creature again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const END = { q: 8, r: 0 };         // six steps east of the charmed foe
const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    // A room the party has not seen at the end of the walk: what stands in it is unknown to the party (the table's sight rule is by rooms), and a foe walking in does not show it.
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: ["8,0", "9,0", "8,1", "9,-1"], revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -8, 3], ["cleric", 0, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
    Object.assign(s.entities.cleric, { slots: { 1: 4, 2: 3, 3: 3, 4: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 3 } });
    s.entities.cleric.spells.push("compulsion");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Thrall" });
    Object.assign(byName(w, "Thrall"), { hp: 300, maxHp: 300 }); byName(w, "Thrall").abil.wis = -20;
    w.putIn();
  },
  steps,
});
const to = (id) => (w) => { for (let i = 0; i < 40 && current(w.state) !== (byName(w, id)?.id ?? id); i++) w.must({ type: "endTurn", actor: current(w.state) }); };
const fxOf = (w) => w.state.effects.find((x) => x.spell === "compulsion");
const steps = (mid = []) => [
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
  to("cleric"),
  ...mid,
  { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "compulsion", targets: [byName(w, "Thrall").id], slot: 4 }) },
  { by: "Pat", act: (w) => ({ type: "again", actor: "cleric", effect: fxOf(w).id, hex: { q: 5, r: 0 } }) },
  to("Thrall"),
  (w) => { (w.ended ??= []).push(`${byName(w, "Thrall").pos.q},${byName(w, "Thrall").pos.r}`); },
  to("cleric"),
  { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } },
];
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...END, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};

for (const who of ["alive", "dead", "nobody"]) {
  test(`compulsion: a charmed foe walked to where a creature the party does not know of is (${who}) is sent as with no creature there`, () => {
    twin(scenario([...steps(), (w) => {
      const ended = w.ended.at(-1), o = byName(w, "Lurker");
      assert.equal(ended, `${END.q},${END.r}`, "the walk was the full six steps east");
      assert.ok(!o || !w.state.encounter.order.some((x) => x.id === o.id), "it is not in the fight");
      if (o) assert.ok(who === "alive" ? !o.dead && o.pos.q === END.q && o.pos.r === END.r : o.dead, who);
    }]), { hide: lurker(who), plain: burn, at: 1 });
  });
}
