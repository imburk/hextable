// #1169: a party member Restrained by a spell cast by a creature the party does not know of, then escaping it. The same script runs in two worlds that differ only in that caster's
// state after the cast (alive and hidden, or dead: removing it ends its Concentration spell, which is no secret) through the table server; every player must be sent the same bytes. What must not reach a player: the caster's spell save DC
// (`fx.escapeDc`, and the `dc` of the `check` event) or the caster's id. Docs: docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold (#1169)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { effectsOf } from "../../rules/src/durations.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id); };
const held = (w) => effectsOf(w.state).find((fx) => fx.parts.some((p) => p.target === "cleric" && p.escape && !p.ended));

// The unseen caster Entangles the cleric (a fight is begun for it and ended again), in every world alike; what differs is what is left of it.
function entangle(w, bump = 0) {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost");
  Object.assign(g, { spells: ["entangle"], slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500 });
  g.prof = 14;                                                           // a spell save DC of 22 and over: the cleric (Strength 1) never beats it
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  turnOf(w, g.id);
  w.must({ type: "cast", actor: g.id, spell: "entangle", hex: { q: 0, r: 0 } });
  w.must({ type: "endEncounter" });
  g.hidden = true;                                                      // casting showed it; it hides again (the same in every world)
  assert.ok(w.state.entities.cleric.cond.restrained, "the cleric is Restrained by the unseen caster");
  assert.equal(held(w).source, g.id, "the restraint came from the hidden caster");
  assert.ok(held(w).escapeDc >= 22);
  held(w).escapeDc += bump;                                              // the worlds' escape DCs differ by one, so a DC that leaked would show as a difference (the cast's own save is told as it always was)
  return g;
}
const alive = (w) => { entangle(w, 0); };
const dead = (w) => { const g = entangle(w, 1); Object.assign(g, { dead: true, hp: 0 }); };

const scenario = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 0], ["wizard", -8, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    s.entities.cleric.abil.str = 1;
  },
  steps: [
    { by: "Pat", act: { type: "escape", actor: "cleric" } },                                                   // a failure: the DC is over 20 and the roll is at most 15
    (w) => { w.state.entities.cleric.abil.str = 30; held(w).escapeDc = 1; },                                 // then a success is certain (the same in both worlds)
    { by: "Pat", act: { type: "escape", actor: "cleric" } },
    { by: "Pat", act: { type: "escape", actor: "cleric" }, allowError: true },                                // nothing holds it now: refused the same
  ],
  final: true,
};

for (const [name, hide, plain] of [["alive and hidden", alive, dead], ["dead", dead, alive]]) {
  test(`spell escape: a party member Restrained by an unseen caster that is ${name} escapes (a failure, then a success): the players are sent what they would be if it were the other`, () => {
    const { hidden } = twin(scenario, { hide, plain });
    const cleric = hidden.w.state.entities.cleric;
    assert.equal(cleric.cond.restrained, undefined, "the escape worked");
    const last = hidden.raw.Pat.findLast((m) => m.state);
    assert.ok(last, "a state was sent");
    const ghost = Object.values(hidden.w.state.entities).find((e) => e.name === "Ghost");
    if (ghost) assert.equal(last.state.entities[ghost.id], undefined, "the caster is not one the party was sent");
    const sent = JSON.stringify(hidden.raw.Pat);
    assert.ok(!sent.includes("escapeDc"), "the DC is not sent");
    const checks = hidden.raw.Pat.flatMap((m) => (m.events ?? m.ev ?? [])).filter((e) => e?.type === "check");
    assert.ok(checks.length >= 2, "both escapes were rolled and told");
    for (const c of checks) assert.equal(c.dc, undefined, "no DC on a check against a monster's spell");
  });
}
