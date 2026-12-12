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
import { describe, twin, twinRun } from "./twin.js";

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

// ---------- 3. #1703: the commanded turn of a foe a party caster holds, played from the caster's player's controls ----------
// Two players: Pat runs the wizard who casts, Sam the fighter. The fight, the cast and the failed save are the same in both worlds (the save's outcome is told to everyone, so a world where the foe saved would
// differ by the rules). The hidden thing is the bond the charm made and the command Pat gives with it: in the hidden world the command is given just after the cast (on the table's state, as Pat sends it, so
// that the plain world's Pat is not refused a step of its own); the plain world takes the bond off instead (the Charmed condition, which players are not sent on a foe, stays). On the foe's next turn the
// hidden world's Pat plays it (a move and a Scimitar attack, then the end of its turn); in the plain world the DM plays the very same. Its turn after that is uncommanded in both: the DM's.
//   - Sam must be sent the same bytes in both worlds, from the first message to the last.
//   - Pat must be sent the same bytes in both worlds at every step outside the commanded turn (before it, and after it, the uncommanded turn included). Inside it Pat is, by design, sent more: the prompt
//     (`commandedTurn`), the foe's own actions, Speeds and the turn's budget (view.js, thrallView), and the patches that take them away when the turn ends. The record Pat is sent at the end keeps the prompt.
// The control asserts both, so the twin is not passing by telling nobody.
const seat = (w) => { const s = w.state; s.entities.fighter.owner = w.ids.Sam; s.entities.fighter.ownerName = "Sam"; };
const playBy = (w) => (w.variant === "hidden" ? "Pat" : "dm");
const THRALL_TURN = [5, 8];      // the steps (1-based, as the harness labels them) from the start of the commanded turn to the end of it
const thrallTurn = {
  players: ["Pat", "Sam"],
  final: false,
  setup(w) {
    base(w); seat(w);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Brute" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 3 }, name: "Other" });
    Object.assign(byName(w, "Brute"), { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
    Object.assign(byName(w, "Other"), { hp: 300, maxHp: 300 });
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
    to("wizard"),
    { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "dominate-monster", target: byName(w, "Brute").id }) },
    { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
    to("Brute"),                                                                                         // step 5: the commanded turn begins
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(playBy(w), { type: "move", actor: b.id, to: { q: -3, r: 3 } }), undefined); assert.deepEqual([b.pos.q, b.pos.r], [-3, 3], "the move was made"); },
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(playBy(w), { type: "act", actor: b.id, action: "scimitar", target: byName(w, "Other").id }), undefined); assert.equal(w.state.encounter.budget.action, 0, "the attack was made"); },
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(playBy(w), { type: "endTurn", actor: b.id }), undefined); assert.notEqual(current(w.state), b.id, "its turn is over"); },   // step 8: it ends
    to("fighter"),
    { by: "Sam", act: { type: "check", actor: "fighter", skill: "athletics" } },
    to("Brute"),                                                                                         // its next turn: no command, the DM's
    (w) => assert.equal(w.state.encounter.order[w.state.encounter.turn].id, byName(w, "Brute").id),
    { by: "dm", act: (w) => ({ type: "endTurn", actor: byName(w, "Brute").id }) },
    { by: "Pat", send: { t: "sync" } },
    { by: "Sam", send: { t: "sync" } },
    { by: "Sam", send: { t: "history", limit: 200 } },
  ],
};
const unbind = (w) => { const b = byName(w, "Brute"); assert.ok(b.bond?.dominated); delete b.bond; };
const commandBrute = (w) => {
  const b = byName(w, "Brute");
  const r = apply(w.state, { type: "command", actor: "wizard", ids: [b.id], order: "cut down the other goblin" }, { role: "player", userId: w.ids.Pat });
  assert.ok(r.ok, r.error);
};
// Each player's messages, step by step: { label: [texts] }.
const bySteps = (r, who) => { const out = new Map(); for (const m of r.streams[who]) { const k = m.step?.label ?? "seating"; if (!out.has(k)) out.set(k, []); out.get(k).push(m.text); } return out; };
const inTurn = (label) => { const n = /^step (\d+) /.exec(label)?.[1]; return !!n && +n >= THRALL_TURN[0] && +n <= THRALL_TURN[1]; };
function checkThrallTurn(res) {
  const sam = res.diffs.filter((d) => d.who === "Sam");
  assert.deepEqual(sam, [], describe(sam));
  const a = bySteps(res.plain, "Pat"), b = bySteps(res.hidden, "Pat");
  assert.deepEqual([...a.keys()], [...b.keys()], "Pat was sent messages at the same steps");
  for (const [label, msgs] of a) if (!inTurn(label)) assert.deepEqual(b.get(label), msgs, `Pat was sent something different outside the commanded turn, at ${label}`);
}
test("#1703: a party caster's player plays a foe it dominates from the foe's own controls on the turn commanded: Sam is sent the same bytes as with the foe not held, and Pat is outside that turn", () => {
  const res = twinRun(thrallTurn, { hide: commandBrute, plain: unbind, at: 3 });
  checkThrallTurn(res);
  assert.ok(res.plain.streams.Sam.length > 3);
  // The hidden case happened: Pat (and Pat alone) was told the turn was theirs and sent the foe's controls for it.
  const said = (r, who) => JSON.stringify(r.raw[who]);
  assert.match(said(res.hidden, "Pat"), /"type":"commandedTurn"/, "Pat was prompted");
  assert.match(said(res.hidden, "Pat"), /Brute is yours this turn: Tavin commands it\./);
  assert.match(said(res.hidden, "Pat"), /"commanded":true/, "and sent the mark");
  assert.match(said(res.hidden, "Pat"), /"scimitar"/, "and its actions");
  for (const r of [res.hidden, res.plain]) assert.doesNotMatch(said(r, "Sam"), /commandedTurn|cut down the other goblin|"commanded":true|"scimitar"/, "Sam was not");
  assert.doesNotMatch(said(res.plain, "Pat"), /commandedTurn|"commanded":true|"scimitar"/);
  assert.ok(res.diffs.some((d) => d.who === "Pat"), "control: Pat's worlds differ inside the commanded turn");
});

// ---------- 3b. #1712: the same, with a foe that has Spellcasting: its spell lines and uses go to the caster's player alone, on that turn alone ----------
// The foe is a Mage (spell lines with uses a day, a Reaction line, a save DC) in both worlds. Two hidden things, each against a plain world, so that each is witnessed on its own:
//   - the bond (as twin 3): in the hidden world Pat commands it and plays its turn from the controls, casting Invisibility on it through its line `spellcasting-3` (a use is spent); in the plain world the DM plays the same
//     cast. Sam is sent the same bytes in both from the first message to the last (the cast is something every player sees done; the spent use is told to none), and Pat outside the commanded turn.
//   - the spells (below): the bond is the same in both worlds and Pat plays the same move and attack, but in the plain world the Mage has no Spellcasting. Sam is sent the same bytes; Pat differs only inside the turn.
const CAST_ON_SELF = (b) => ({ type: "cast", actor: b.id, spell: "invisibility", target: b.id, via: "spellcasting-3" });
const mageTurn = (play, act7) => ({
  players: ["Pat", "Sam"],
  final: false,
  setup(w) {
    base(w); seat(w);
    w.must({ type: "spawn", monster: "mage", at: { q: -4, r: 3 }, name: "Brute" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 3 }, name: "Other" });
    Object.assign(byName(w, "Brute"), { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
    Object.assign(byName(w, "Other"), { hp: 300, maxHp: 300 });
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
    to("wizard"),
    { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "dominate-monster", target: byName(w, "Brute").id }) },
    { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
    to("Brute"),                                                                                         // step 5: the commanded turn begins
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(play(w), { type: "move", actor: b.id, to: { q: -3, r: 3 } }), undefined); },
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(play(w), act7(w, b)), undefined); assert.equal(w.state.encounter.budget.action, 0, "its action was taken"); },
    (w) => { const b = byName(w, "Brute"); assert.equal(w.act(play(w), { type: "endTurn", actor: b.id }), undefined); assert.notEqual(current(w.state), b.id, "its turn is over"); },   // step 8
    to("fighter"),
    { by: "Sam", act: { type: "check", actor: "fighter", skill: "athletics" } },
    to("Brute"),
    { by: "dm", act: (w) => ({ type: "endTurn", actor: byName(w, "Brute").id }) },
    { by: "Pat", send: { t: "sync" } },
    { by: "Sam", send: { t: "sync" } },
    { by: "Sam", send: { t: "history", limit: 200 } },
  ],
});
const SPELLCASTING = /spellcasting-3|castStats/;
test("#1712: a party caster's player casts a held Mage's spells from its lines on the commanded turn: Sam is sent the same bytes as with the Mage not held, and Pat is outside that turn", () => {
  const res = twinRun(mageTurn(playBy, (w, b) => CAST_ON_SELF(b)), { hide: commandBrute, plain: unbind, at: 3 });
  checkThrallTurn(res);
  assert.ok(res.plain.streams.Sam.length > 3);
  const said = (r, who) => JSON.stringify(r.raw[who]);
  assert.match(said(res.hidden, "Pat"), /"spellcasting-3"/, "Pat was sent the Mage's lines");
  assert.match(said(res.hidden, "Pat"), /"castStats":\{"dc":14,"attack":6\}/, "and the numbers its casts use");
  assert.doesNotMatch(said(res.hidden, "Pat"), /protective-magic|Protective Magic/, "but not its Reaction line");
  for (const r of [res.hidden, res.plain]) assert.doesNotMatch(said(r, "Sam"), SPELLCASTING, "Sam was sent none of it");
  assert.doesNotMatch(said(res.plain, "Pat"), SPELLCASTING);
  assert.ok(res.diffs.some((d) => d.who === "Pat"), "control: Pat's worlds differ inside the commanded turn");
});
const noSpells = (w) => { const b = byName(w, "Brute"); delete b.feats; delete b.castAbil; b.uses = {}; commandBrute(w); };
test("#1712: the Mage's Spellcasting is the hidden thing: with and without it, bonded and played alike, Sam is sent the same bytes and Pat the same outside the commanded turn", () => {
  const res = twinRun(mageTurn(() => "Pat", (w, b) => ({ type: "act", actor: b.id, action: "arcane-burst", target: byName(w, "Other").id })), { hide: commandBrute, plain: noSpells, at: 3 });
  checkThrallTurn(res);
  const said = (r, who) => JSON.stringify(r.raw[who]);
  assert.match(said(res.hidden, "Pat"), /"spellcasting-3"/);
  for (const r of [res.hidden, res.plain]) assert.doesNotMatch(said(r, "Sam"), SPELLCASTING);
  assert.doesNotMatch(said(res.plain, "Pat"), SPELLCASTING, "nothing to send in the world with none");
  assert.ok(res.diffs.some((d) => d.who === "Pat"), "control: Pat's worlds differ inside the commanded turn");
});

// ---------- 4. #1703: a Reaction command to a foe whose Reaction is spent (DEBT T405 (8)) ----------
// The hidden thing is the foe's Reaction: spent in the hidden world, there in the plain one (a foe's `reactionUsed` is never sent to players). Pat commands it to take a Reaction; both worlds take the command
// and spend the wizard's Reaction, and the DM alone is told which it was. Pat and Sam are sent the same bytes in both. (Before #1703 Pat was refused, "Brute has no Reaction left to take", in one world only.)
const reactionScene = {
  players: ["Pat", "Sam"],
  setup(w) {
    base(w); seat(w);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Brute" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 3 }, name: "Other" });
    Object.assign(byName(w, "Brute"), { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
    to("wizard"),
    { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "dominate-monster", target: byName(w, "Brute").id }) },
    { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [byName(w, "Brute").id], reaction: true }) },
    (w) => { assert.ok(w.state.entities.wizard.reactionUsed && byName(w, "Brute").reactionUsed, "the command was taken"); assert.ok(w.state.timeline.some((e) => e.type === "manual" && (w.variant === "hidden" ? /had already spent its Reaction/ : /the DM plays Brute's Reaction/).test(e.text)), "the DM was told which"); },
    { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
  ],
};
test("#1703: a player's Reaction command to a foe it dominates is taken whether or not the foe has its Reaction: Pat and Sam are sent the same bytes", () => {
  twin(reactionScene, { hide: (w) => { byName(w, "Brute").reactionUsed = true; }, plain: () => {}, at: 3 });
});

// ---------- 5. #1703: a foe a party caster holds that the party does not know of at its commanded turn ----------
// Pat commands the foe; the DM then hides it before its turn (alive), or it is dead by then. The hidden thing is the bond and the command: the plain world has the same foe, charmed by the same cast, but not held.
// Its turn comes (or, dead, is passed over): Pat is prompted of nothing, and neither player is sent a word of it, in either world.
const lostThrall = (who) => ({
  players: ["Pat", "Sam"],
  setup(w) {
    base(w); seat(w);
    w.state.map.regions.push({ id: "vault", name: "The vault", level: w.state.map.levels[0].id, hexes: ["-12,10", "-11,10", "-12,11", "-13,11"], revealed: false });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Brute" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 3 }, name: "Other" });
    Object.assign(byName(w, "Brute"), { hp: 300, maxHp: 300, saveBonus: { wis: -30 } });
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 } },
    to("wizard"),
    { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "dominate-monster", target: byName(w, "Brute").id }) },
    (w) => { if (who === "dead") w.must({ type: "harm", actor: byName(w, "Brute").id, amount: 5000 }); else w.must({ type: "place", actor: byName(w, "Brute").id, to: { q: -12, r: 10 } }); },
    (w) => assert.ok(who === "dead" ? byName(w, "Brute").dead : unknown(w.state, byName(w, "Brute")), "the party does not know of it now, or it is dead"),
    to("Other"),
    to("fighter"),
    { by: "Sam", act: { type: "check", actor: "fighter", skill: "athletics" } },
  ],
});
// In the hidden world the wizard's command is given at the cast's turn (as Pat would, through apply on the table's state, so the plain world's Pat is not refused a step of its own): the bond stays, the command waits.
const commandNow = (w) => {
  const b = byName(w, "Brute");
  const r = apply(w.state, { type: "command", actor: "wizard", ids: [b.id], order: "hold the ford" }, { role: "player", userId: w.ids.Pat });
  assert.ok(r.ok, r.error);
  assert.ok(b.bond.commanded, "the command waits for its turn");
};
const checkLost = (who) => (w) => {
  if (w.variant !== "hidden") return;
  const b = byName(w, "Brute");
  if (who === "dead") assert.equal(b.bond.commanded, null, "a dead thrall's command goes (T405 (9))");
  else assert.ok(w.state.timeline.some((e) => e.type === "commandedTurn" && e.id === b.id), "its commanded turn came, and the engine raised the prompt");
};
for (const who of ["alive", "dead"]) {
  test(`#1703: a foe a party caster holds, ${who === "dead" ? "dead" : "hidden from the party"} by its commanded turn: Pat and Sam are sent the same bytes as with the foe not held`, () => {
    const sc = lostThrall(who);
    sc.steps = [...sc.steps, checkLost(who)];
    twin(sc, { hide: commandNow, plain: unbind, at: 3 });
  });
}
