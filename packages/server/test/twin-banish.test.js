// Banishment (#1078, docs/specs/rules-expansion.md, "Build notes: #1078"): twin worlds for a creature the party does not know of that is sent to a demiplane.
// The hidden world has a hidden creature held by Banishment (`melded` with `banish`, a `banish` part on a lasting effect of a hidden caster); the plain world has nothing there. Every player must be
// sent the same bytes in both, in each state of the hidden thing: away, back, and gone for good. A cast would reveal whom it catches (a hostile cast outside a fight starts the fight and needs a
// party creature in range; one inside it is made by a creature in the fight's order, which the fight reveals), so the hidden world is made by the engine's own step (`KIT.banishFrom`) on the creature,
// and what follows (the clock, the DM ending the effect, the effect timing out, the removal after the action) is played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { startEffect } from "../../rules/src/durations.js";
import { KIT } from "../../rules/src/engine/resolve.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); delete w.state.entities[byName(w, name).id]; };

const scenario = (steps, { vault = false } = {}) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    // The party does not know of what stands in an unexplored region: the creature there needs no switch of the DM's to be unknown.
    if (vault) s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    w.putIn();
  },
  steps,
});
// The hidden world: a hidden caster and the hidden creature it banished, for the minute the spell lasts. `type` is the creature template (a Fey, `goblin-warrior`, or a Humanoid, `bandit`).
const hideBanished = (monster, { dmHidden = true, at = { q: 7, r: 0 } } = {}) => ({
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Hexer", hidden: true });
    w.must({ type: "spawn", monster, at, name: "Ghost", ...(dmHidden ? { hidden: true } : {}) });
    const hexer = byName(w, "Hexer"), ghost = byName(w, "Ghost");
    const fx = startEffect(w.state, { name: "Banishment", spell: "banishment", source: hexer.id, conc: true, duration: "1 minute" });
    assert.ok(KIT.banishFrom(w.state, ghost, { banish: true, home: ["aberration", "celestial", "elemental", "fey", "fiend"] }, { actor: hexer.id, src: { fx: fx.id, name: "Banishment" } }, []));
    assert.ok(byName(w, "Ghost").melded?.banish, "it really is banished in the hidden world");
  },
  plain: (w) => { burn(w, { q: 5, r: 0 }, "Hexer"); burn(w, at, "Ghost"); w.state.seq++; },
});
const patMoves = { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } } };

test("banishment: a hidden creature away in the demiplane, while the party acts and half the minute goes by, is sent the same as with no creature there", () => {
  twin(scenario([patMoves, (w) => { w.must({ type: "advanceTime", minutes: 0.5 }); assert.ok(byName(w, "Ghost") === undefined || byName(w, "Ghost").melded?.banish, "still away"); }, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } }]), hideBanished("goblin-warrior"));
});

test("banishment: a hidden creature that comes back when the DM ends the spell (Concentration broken) is sent the same as with no creature there", () => {
  twin(scenario([
    patMoves,
    (w) => {
      const hexer = byName(w, "Hexer");
      if (!hexer) return;                       // the plain world
      const fx = w.state.effects.find((x) => x.parts.some((p) => p.banish));
      w.must({ type: "endEffect", actor: hexer.id, effect: fx.id });
      assert.equal(byName(w, "Ghost").melded, undefined, "back");
      assert.deepEqual({ q: byName(w, "Ghost").pos.q, r: byName(w, "Ghost").pos.r }, { q: 7, r: 0 });
    },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
  ]), hideBanished("goblin-warrior"));
});

test("banishment: a hidden Fey that is gone for good when the minute is out (removed after the action, no word of it) is sent the same as with no creature there", () => {
  twin(scenario([
    patMoves,
    (w) => { w.must({ type: "advanceTime", minutes: 2 }); const g = byName(w, "Ghost"); if (byName(w, "Hexer")) { assert.ok(g, "the hidden world has its husk"); assert.ok(g.vanished, "gone: a husk the players are never sent"); } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
  ]), hideBanished("goblin-warrior"));
});

test("banishment: a hidden Humanoid that comes back when the minute is out is sent the same as with no creature there", () => {
  twin(scenario([
    patMoves,
    (w) => { w.must({ type: "advanceTime", minutes: 2 }); const g = byName(w, "Ghost"); if (g) { assert.equal(g.melded, undefined); assert.ok(!g.vanished); } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
  ]), hideBanished("bandit"));
});

// Not switched hidden by the DM: a creature in a region the party has not explored, away, back and gone. The mark and the ending do not tell what the region already keeps from them.
test("banishment: a creature the DM did not hide, in an unexplored region, away, back and gone for good, is sent the same as with no creature there", () => {
  const back = (w) => { const h = byName(w, "Hexer"); if (h) w.must({ type: "endEffect", actor: h.id, effect: w.state.effects.find((x) => x.parts.some((p) => p.banish)).id }); };
  for (const mid of [(w) => { w.must({ type: "advanceTime", minutes: 0.5 }); }, back, (w) => { w.must({ type: "advanceTime", minutes: 2 }); }])
    twin(scenario([patMoves, mid, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } }], { vault: true }), hideBanished("goblin-warrior", { dmHidden: false, at: { q: 8, r: 0 } }));
});

// The leak the review found: the region is explored while the creature is away, so at the end of the minute the party could see where it stood; it must still go as the unseen creature it was.
test("banishment: a Fey banished unseen, with its region revealed before the minute is out, is gone for good and sent the same as with no creature there", () => {
  twin(scenario([
    patMoves,
    (w) => { w.must({ type: "advanceTime", minutes: 0.5 }); const g = byName(w, "Ghost"); if (g) assert.ok(g.melded?.banish, "still away"); },
    (w) => { const v = w.state.map.regions.find((x) => x.id === "vault"); v.revealed = true; },
    (w) => { w.must({ type: "advanceTime", minutes: 2 }); if (byName(w, "Hexer")) { const g = byName(w, "Ghost"); assert.ok(g?.vanished, "gone, as an unseen creature goes"); assert.equal(g.melded, undefined); } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
  ], { vault: true }), hideBanished("goblin-warrior", { dmHidden: false, at: { q: 8, r: 0 } }));
});
