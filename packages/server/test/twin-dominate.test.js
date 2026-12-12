// #1697: Dominate Beast, Person and Monster bond the charmed creature to its caster (docs/specs/companions.md, "Amendment: Dominate ..."). Twin worlds through the table server; every player must be sent the same bytes
// whether or not the hidden thing is there.
//   1. A DM-side caster the party does not know of dominates a creature the party does not know of (alive, or dead by the end), commands it with an order, has it take a Reaction with its own (`command { reaction: true }`: both
//      Reactions are spent and the DM alone is told), and the charm ends by a save on damage and, in the second run, by the caster's spell being ended: the bond, the order, the commands and the freeing are told to the DM alone.
//   2. A party caster dominates a foe the party sees and commands it; a creature the party does not know of (alive, dead, or nobody) stands outside the fight. The foe is the caster's player's to play on the turn commanded.
// Each body asserts its hidden case happened (the bond was made, was commanded, and was freed) and fails with a player sent a word of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };
const NEAR = { q: -6, r: 5 };      // near the party, for a caster whose cast starts a fight (the fight needs a party creature in range)      // outside the arena: a creature spawned here and put in by hand does not join the fight
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -8, 3], ["cleric", 0, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 } });
  s.entities.wizard.spells.push("dominate-monster");
};
const to = (id) => (w) => { for (let i = 0; i < 40 && current(w.state) !== (byName(w, id)?.id ?? id); i++) w.must({ type: "endTurn", actor: current(w.state) }); };

// ---------- 1. a caster and a thrall the party does not know of ----------
// The Hexer (a mage) is in the fight, in a place of its own in the order after the creature whose turn it is, a creature the party does not know of; players are told that someone they do not know of takes a turn there (the order's
// `someone`), whoever it is. In the plain world a goblin stands in its place (as twin-monster-cast.test.js does it). The Thrall stands outside the fight, in a room the party has not seen.
const into = (monster, name, at = NEAR) => (w) => {
  const now = current(w.state);
  w.must({ type: "spawn", monster, at, name });
  const e = byName(w, name), enc = w.state.encounter;
  enc.order = enc.order.filter((x) => x.id !== e.id);
  enc.turn = enc.order.findIndex((x) => x.id === now);
  const last = enc.order.length - 1;
  enc.order.splice(last + 1, 0, { id: e.id, init: enc.order[last].init, dex: enc.order[last].dex });
  return e;
};
const hexer = () => (w) => {
  const s = w.state, h = into("mage", "Hexer")(w), th = into("goblin-warrior", "Thrall", { q: NEAR.q + 1, r: NEAR.r })(w);
  Object.assign(h, { spells: ["dominate-monster"], slots: { 8: 1 }, slotsMax: { 8: 1 }, hp: 300, maxHp: 300 });
  Object.assign(th, { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
  // The cast is made on the state, not through the table: a creature that casts is seen to (its cast reveals it, and the room it stands in), and what is asked here is what the commands, the turns and the freeing tell players of a pair they do not
  // know of. It is made on the Hexer's turn, and the turn and the room are put back as they were.
  const enc = s.encounter, was = enc.turn, map = structuredClone(s.map), budget = structuredClone(enc.budget), flags = structuredClone(enc.flags), logged = s.timeline.length;
  enc.turn = enc.order.findIndex((o) => o.id === h.id);
  const r = apply(s, { type: "cast", actor: h.id, spell: "dominate-monster", target: th.id }, { role: "dm", userId: "dm" });
  assert.ok(r.ok, r.error);
  assert.ok(th.bond?.dominated, "the bond was made");
  enc.turn = was; s.map = map; enc.budget = budget; enc.flags = flags; s.timeline.length = logged;
  assert.ok(unknown(s, h) && unknown(s, th), "the party knows of neither");
};
const standIn = (w) => { into("goblin-warrior", "Hexer")(w); into("goblin-warrior", "Thrall", { q: NEAR.q + 1, r: NEAR.r })(w); };
const dm = (f) => (w) => { if (w.variant === "hidden") f(w); };
const A = (who, end) => [
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
  to("Hexer"),
  dm((w) => { const t = byName(w, "Thrall"); assert.ok(t.bond?.dominated, "the bond was made"); w.must({ type: "command", actor: byName(w, "Hexer").id, ids: [t.id], order: "ambush the party at the ford" }); assert.equal(t.bond.standing, "ambush the party at the ford"); }),
  dm((w) => { const t = byName(w, "Thrall"), h = byName(w, "Hexer"); w.must({ type: "command", actor: h.id, ids: [t.id], reaction: true }); assert.ok(h.reactionUsed && t.reactionUsed, "both Reactions were spent"); }),
  dm((w) => { if (who === "dead") { w.must({ type: "harm", actor: byName(w, "Thrall").id, amount: 5000 }); assert.ok(byName(w, "Thrall").dead); } }),
  dm(end),
  to("cleric"),
  to("rogue"),
];
const harmThrall = (w) => { const t = byName(w, "Thrall"); if (t.dead) return; t.saveBonus = { wis: 40 }; w.must({ type: "harm", actor: t.id, amount: 3 }); assert.equal(t.bond, undefined, "freed by its save"); };
const endHexer = (w) => { const t = byName(w, "Thrall"), fx = w.state.effects.find((x) => x.spell === "dominate-monster"); if (fx) w.must({ type: "endEffect", actor: byName(w, "Hexer").id, effect: fx.id }); assert.equal(t.bond, undefined, "freed with the spell"); };
for (const [name, end] of [["a save on damage", harmThrall], ["the spell ended", endHexer]]) {
  for (const who of ["alive", "dead"]) {
    test(`a caster and a creature the party does not know of, the creature ${who}, freed by ${name}: players are sent what they are sent with two stand-ins`, () => {
      twin({
        players: ["Pat"],
        setup(w) { base(w); w.state.map.regions.push({ id: "vault", name: "The vault", level: w.state.map.levels[0].id, hexes: ["-6,5", "-5,5", "-6,6", "-7,6", "-4,5", "-5,6"], revealed: false }); },
        steps: A(who, end),
      }, { hide: hexer(), plain: standIn, at: 1 });
    });
  }
}

// ---------- 2. a party caster dominates a foe ----------
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker" });
  const o = byName(w, "Lurker");
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
const burnLurker = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker" }); delete w.state.entities[byName(w, "Lurker").id]; };
for (const who of ["alive", "dead", "nobody"]) {
  test(`a party caster dominates a foe it sees and commands it, a creature the party does not know of ${who}: players are sent what they are sent with none`, () => {
    twin({
      players: ["Pat"],
      setup(w) {
        base(w);
        // A room the party has not seen: what stands in it is unknown to the party (the table's sight rule is by rooms).
        w.state.map.regions.push({ id: "vault", name: "The vault", level: w.state.map.levels[0].id, hexes: ["-12,10", "-11,10", "-12,11", "-13,11"], revealed: false });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Brute" });
        Object.assign(byName(w, "Brute"), { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
        to("wizard"),
        { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "dominate-monster", target: byName(w, "Brute").id }) },
        (w) => assert.ok(byName(w, "Brute").bond?.dominated, "the bond was made"),
        { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [byName(w, "Brute").id], order: "attack the cleric" }) },
        to("Brute"),
        (w) => assert.equal(w.state.encounter.order[w.state.encounter.turn].id, byName(w, "Brute").id),
        { by: "Pat", act: (w) => ({ type: "move", actor: byName(w, "Brute").id, to: { q: -5, r: 3 } }), },
        { by: "Pat", act: (w) => ({ type: "endTurn", actor: byName(w, "Brute").id }) },
        (w) => { const b = byName(w, "Brute"); b.saveBonus = { wis: 40 }; w.must({ type: "harm", actor: b.id, amount: 2 }); assert.equal(b.bond, undefined, "freed by its save"); },
        { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } },
      ],
    }, { hide: lurker(who), plain: burnLurker, at: 1 });
  });
}
