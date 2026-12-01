// Flesh to Stone and Contagion (#1081, docs/specs/rules-expansion.md, "Build notes: #1081"): twin worlds for a creature the party does not know of that is held by a counted repeat save.
// The hidden world has a hidden creature that a hidden caster's Flesh to Stone holds (a `restrained` part with `ends.tally` and a tally on it); the plain world has nothing there. Every player must be
// sent the same bytes in both, as the tally climbs, as the failures turn it to stone, and as the successes let it go. A cast would reveal whom it catches (a hostile cast outside a fight starts the
// fight), so the hidden world is made by the engine's own steps (`KIT.condition` with the spell's ending) and what follows is played through the engine's turn boundary (`turnEnded`), the save rolled
// by the engine against a DC the test sets on the part; then the party acts and the table sends its patches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startEffect, turnEnded } from "../../rules/src/durations.js";
import { KIT } from "../../rules/src/engine/resolve.js";
import { SPELLS } from "../../rules/src/content/index.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); delete w.state.entities[byName(w, name).id]; };
const spell = SPELLS["flesh-to-stone"].def;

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
const hideStoned = {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Hexer", hidden: true });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 }, name: "Statue", hidden: true });
    const hexer = byName(w, "Hexer"), statue = byName(w, "Statue");
    const fx = startEffect(w.state, { name: "Flesh to Stone", spell: "flesh-to-stone", source: hexer.id, conc: true, duration: "1 minute" });
    const step = spell.effects[0].onFail[0];
    KIT.condition(w.state, statue, "restrained", [], { actor: hexer.id, src: { name: "Flesh to Stone", spell: "flesh-to-stone", dc: 99, fx: fx.id } }, step);
    assert.ok(fx.parts.some((p) => p.cond === "restrained" && p.ends.tally === 3), "it really is held, with a tally, in the hidden world");
  },
  plain: (w) => { burn(w, { q: 5, r: 0 }, "Hexer"); burn(w, { q: 7, r: 0 }, "Statue"); w.state.seq++; },
};
// The creature's turn ends, as the engine runs it, with the save made certain by the part's DC; the tally is read back in the hidden world.
const saveAt = (dc, expect) => (w) => {
  const statue = byName(w, "Statue");
  if (!statue) return;                       // the plain world
  const part = w.state.effects.find((x) => x.name === "Flesh to Stone").parts.find((p) => p.cond === "restrained");
  part.dc = dc;
  const had = w.state.rng;
  turnEnded(w.state, [], statue, KIT);
  w.state.rng = had;
  if (expect) expect(statue, part);
};
const patMoves = (q) => ({ by: "Pat", act: { type: "move", actor: "fighter", to: { q, r: 0 } } });

test("flesh to stone: a hidden creature whose tally climbs by failures to stone is sent the same as with no creature there", () => {
  twin(scenario([
    patMoves(-7),
    saveAt(99, (e, p) => assert.deepEqual([p.tally.ok, p.tally.bad], [0, 1])),
    patMoves(-6),
    saveAt(-99, (e, p) => assert.deepEqual([p.tally.ok, p.tally.bad], [1, 1])),
    saveAt(99), saveAt(99, (e, p) => { assert.deepEqual([p.tally.ok, p.tally.bad, p.tally.done], [1, 3, true]); assert.ok(e.cond.petrified, "turned to stone, in the hidden world"); }),
    patMoves(-5),
    saveAt(-99, (e, p) => assert.equal(p.tally.bad, 3, "the saves stopped")),
    patMoves(-4),
  ]), hideStoned);
});

test("flesh to stone: a hidden creature that three successes let go is sent the same as with no creature there", () => {
  twin(scenario([
    patMoves(-7),
    saveAt(-99), saveAt(99), saveAt(-99, (e, p) => assert.deepEqual([p.tally.ok, p.tally.bad], [2, 1])),
    patMoves(-6),
    saveAt(-99, (e) => { assert.equal(e.cond.restrained, undefined, "let go, in the hidden world"); assert.equal(e.cond.petrified, undefined); }),
    patMoves(-5),
  ]), hideStoned);
});
