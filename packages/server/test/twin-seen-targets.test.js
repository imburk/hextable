// DEBT T396: a spell aimed at "a creature you can see" (`target.creature.see`: Compulsion, Mass Suggestion) refuses a target the caster cannot see (engine/world.js `creatures`). The refusal is told to the
// player, so it must not turn on anything the party does not know of. The hidden thing is a creature the DM keeps hidden (alive, dead, or nobody) that carries a light, in a room the party has not seen; the
// party stands in the dark, and the creature it knows of is lit only by that light. Were the light counted, the target would be seen in the hidden world and the cast accepted, while in the plain world it is
// refused: the players would be told something is there. The party's sight is read by the light the party knows of alone (`seenTarget`, `lightSources` with `party`), so both worlds refuse in the same words.
// The twin does not vary a hidden caster's Darkness or fog: #1095 ruled that a Darkness is observable even when its caster is hidden (twin-worlds.test.js, "darkness of a hidden creature in the party's sight ... worlds differ", on purpose),
// and V096 judged #1653's aura the same way (plain-state terrain plus the party's own lights, which `seenTarget` reads), so a refusal for a creature in one tells the players nothing they are not shown.
// Beside it, an Invisible creature the party knows of is refused in both. Every player must be sent the same bytes in each state. Each body asserts its hidden case happened (the lurker's light would
// have lit the target, were it counted) and fails with `seenTarget` reading every light.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canSee } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };      // outside the arena: a creature spawned here is put in by hand
const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.levels[0].light = "dark";      // nothing lights the party's side but what is carried or laid
    // A room the party has not seen, a few steps from the cleric: what stands in it is unknown to the party (the table's sight rule is by rooms).
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: ["6,2", "7,2", "6,3", "7,3"], revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -8, 3], ["cleric", 0, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", senses: {} }); }
    Object.assign(s.entities.cleric, { slots: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 } });
    s.entities.cleric.spells.push("compulsion", "mass-suggestion");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Thrall" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: -2 }, name: "Ghost" });
    byName(w, "Ghost").cond.invisible = true;
    w.putIn();
  },
  steps,
});
const refuse = (spell, name) => (w) => ({ type: "cast", actor: "cleric", spell, targets: [byName(w, name).id], slot: 6 });
const steps = (extra = []) => [
  { by: "Pat", act: refuse("compulsion", "Thrall") },
  { by: "Pat", act: refuse("mass-suggestion", "Thrall") },
  { by: "Pat", act: refuse("compulsion", "Ghost") },
  (w) => { (w.told ??= []).push(w.act("Pat", { type: "cast", actor: "cleric", spell: "compulsion", targets: [byName(w, "Thrall").id], slot: 4 })); },
  (w) => { (w.told ??= []).push(w.act("Pat", { type: "cast", actor: "cleric", spell: "compulsion", targets: [byName(w, "Ghost").id], slot: 4 })); },
  ...extra,
];
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 6, r: 2, z: 0 };
  o.light = { bright: 30, dim: 30 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};

for (const who of ["alive", "dead", "nobody"]) {
  test(`seen targets: a refusal to cast at a creature the party cannot see is the same words with a lit creature the party does not know of (${who})`, () => {
    twin(scenario(steps([(w) => {
      const thrall = byName(w, "Thrall"), cleric = w.state.entities.cleric, o = byName(w, "Lurker");
      assert.ok(w.told.every((x) => /can't see (Thrall|Ghost)/.test(x)), `refused as unseen: ${w.told.join(" | ")}`);
      assert.equal(w.told.length, 2);
      if (o) {
        assert.ok(unknown(w.state, o) && o.light, "the light is the party's not to know of");
        assert.notEqual(canSee(w.state, cleric, thrall), "no", "counting that light, the target would be seen: the hidden case happened");
      } else assert.equal(canSee(w.state, cleric, thrall), "no", "nobody lights it");
    }])), { hide: lurker(who), plain: burn, at: 0 });
  });
}
