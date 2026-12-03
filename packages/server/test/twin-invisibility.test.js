// Invisibility's ending on its creature's own attack (#1206, `ends: { on: "acts" }`, durations.js `endActs`): twin worlds for a caster the party does not know of.
// The party's fighter is Invisible from a hidden caster's Invisibility (an `acts` part, put on by the engine's own steps: a cast would reveal the caster). Pat's fighter attacks a visible goblin through the table's
// `apply()`: the roll, then `condEnd` and `effectEnd` for the spell of a caster nobody at the table knows of. A hidden creature that acts is revealed first, by design, so the hidden thing worth a twin is the
// caster, not an Invisible hidden attacker. Every player must be sent the same bytes as in a world where the caster never existed. The guard it exercises is view.js `viewEvents`' `effectEnd`: `unknownCaster`
// drops the effect's number and its `source`, and keeps `why` to the creature's own words; weakening it (the `if (unknownCaster) delete e.fx` line removed, or `source` kept in the pick) fails these twins.
// Varied: the caster alive, dead, and gone from the game, against the plain world where it never existed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startEffect } from "../../rules/src/durations.js";
import { KIT } from "../../rules/src/engine/resolve.js";
import { SPELLS } from "../../rules/src/content/index.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); const id = byName(w, name).id; delete w.state.entities[id]; return id; };
const step = SPELLS.invisibility.def.effects[0];

const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -7, r: 0 }, name: "Seen" });
    Object.assign(byName(w, "Seen"), { hp: 300, maxHp: 300 });
    w.putIn();
  },
  steps,
});
const hidden = (variant) => ({
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Hexer", hidden: true });
    const hexer = byName(w, "Hexer"), fighter = w.state.entities.fighter;
    const fx = startEffect(w.state, { name: "Invisibility", spell: "invisibility", source: hexer.id, conc: true, duration: "1 hour" });
    KIT.condition(w.state, fighter, "invisible", [], { actor: hexer.id, src: { name: "Invisibility", spell: "invisibility", fx: fx.id } }, step);
    assert.ok(fx.parts.some((p) => p.cond === "invisible" && p.ends?.on === "acts"), "it really is on, with its ending, in the hidden world");
    if (variant === "dead") Object.assign(hexer, { dead: true, hp: 0 });
    if (variant === "gone") delete w.state.entities[hexer.id];
  },
  plain: (w) => {
    const gone = burn(w, { q: 5, r: 0 }, "Hexer");
    const fx = startEffect(w.state, { name: "Invisibility", spell: "invisibility", source: gone, conc: true, duration: "1 hour" });
    KIT.condition(w.state, w.state.entities.fighter, "invisible", [], { actor: gone, src: { name: "Invisibility", spell: "invisibility", fx: fx.id } }, step);
    w.state.seq++;
  },
});
const fightOn = (w) => { w.must({ type: "startEncounter", center: { q: -8, r: 1 }, radius: 3 }); for (let i = 0; i < 9 && w.state.encounter.order[w.state.encounter.turn].id !== "fighter"; i++) w.must({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id }); };
const attack = (w) => { const err = w.act("Pat", { type: "attack", actor: "fighter", target: byName(w, "Seen").id, attack: w.state.entities.fighter.attacks[0].id }); assert.equal(err, undefined, "the attack was refused"); };
const ended = (w) => {
  assert.ok(!w.state.entities.fighter.cond.invisible, "seen again after its attack");
  assert.ok(!w.state.effects.some((x) => x.name === "Invisibility"), "and the spell is over");
};

// Alive and dead fail today: view.js `effectEnd` rewrites `why` to "it ended" only when the unknown caster has no name (`namesOf`) or the words name it, so a world where the hidden caster exists sends the words
// ("Fighter made an attack roll") and one where it never existed sends "it ended": the words tell whether a hidden creature is there. The same is true of any effect's ending, a Sanctuary ward's too, so it is
// not this change's; the two are `todo` until the coordinator files it (view.js is outside this lane).
for (const variant of ["alive", "dead", "gone"]) {
  test(`invisibility: a hidden caster's Invisibility ending on the party's own attack (${variant}) is sent the same as with no caster`, { todo: variant === "gone" ? false : "view.js effectEnd `why` tells a hidden caster that exists from one that never did (to be filed)" }, () => {
    twin(scenario([fightOn, attack, ended]), hidden(variant));
  });
}
