// Invisibility's ending on its creature's own action (#1206, `ends: { on: "acts" }`, durations.js `endActs`): twin worlds for a creature the party does not know of.
// The hidden world has a hidden caster whose Invisibility is on a hidden creature (an `acts` part); the plain world has nothing there. Acting ends the part through the engine's own seam (`endActs`, which
// every attack roll, damage and cast reaches through `endWards`), and every player must be sent the same bytes in both worlds, in the patches and events the table sends after.
// A cast would reveal whom it catches, so the hidden world is made with the engine's own steps (`startEffect`, `KIT.condition` with the spell's ending), as twin-tally does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endActs, startEffect } from "../../rules/src/durations.js";
import { KIT } from "../../rules/src/engine/resolve.js";
import { SPELLS } from "../../rules/src/content/index.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); delete w.state.entities[byName(w, name).id]; };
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
    w.putIn();
  },
  steps,
});
// `self`: the hidden caster turns itself Invisible; otherwise it is on a second hidden creature.
const hidden = (self) => ({
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Hexer", hidden: true });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 }, name: "Ghost", hidden: true });
    const hexer = byName(w, "Hexer"), ghost = self ? hexer : byName(w, "Ghost");
    const fx = startEffect(w.state, { name: "Invisibility", spell: "invisibility", source: hexer.id, conc: true, duration: "1 hour" });
    KIT.condition(w.state, ghost, "invisible", [], { actor: hexer.id, src: { name: "Invisibility", spell: "invisibility", fx: fx.id } }, step);
    assert.ok(fx.parts.some((p) => p.cond === "invisible" && p.ends?.on === "acts"), "it really is on, with its ending, in the hidden world");
  },
  plain: (w) => { burn(w, { q: 5, r: 0 }, "Hexer"); burn(w, { q: 7, r: 0 }, "Ghost"); w.state.seq++; },
});
// The hidden creature acts, in the hidden world only; the plain world has no creature to act.
const acts = (who) => (w) => {
  const e = byName(w, who);
  if (!e) return;
  assert.ok(e.cond.invisible, "Invisible before it acts");
  endActs(w.state, [], e.id, `${e.name} made an attack roll`);
  assert.ok(!e.cond.invisible, "seen again once it has acted");
  assert.ok(!w.state.effects.some((x) => x.name === "Invisibility"), "and the spell is over");
};
const patMoves = (q) => ({ by: "Pat", act: { type: "move", actor: "fighter", to: { q, r: 0 } } });

test("invisibility: a hidden creature that acts and is seen again is sent the same as with no creature there", () => {
  twin(scenario([patMoves(-7), acts("Ghost"), patMoves(-6), patMoves(-5)]), hidden(false));
});

test("invisibility: a hidden caster that turns itself Invisible and then acts is sent the same as with no creature there", () => {
  twin(scenario([patMoves(-7), acts("Hexer"), patMoves(-6)]), hidden(true));
});
