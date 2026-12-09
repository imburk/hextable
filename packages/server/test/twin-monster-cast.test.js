// The monster AI casts from a stat block (DEBT M6, stage 3; issue #1534; docs/specs/ai-casting.md, "Build notes: M6 stage 3"). A Warden (the SRD
// Archmage) the party does not know of, played by the AI as the DM's auto-play plays it, casts Cone of Cold from its Spellcasting at a band of
// creatures hostile to it, out of the party's sight in the dark (sight rule `light`). Twin worlds through the table server: the same fight with the
// Warden in it and, in the plain world, a goblin the party does not know of in its place in the order whose turns the DM ends (players are told that
// someone they do not know of has a turn there, whoever it is: the order's `someone`). Every player must be sent the same bytes: the Warden's choice,
// its cast, the use it spends and what it does to the band are told to the DM alone. A dead Warden is twinned against no Warden at all (its id burnt, DEBT T11).
// The band is held still (Paralyzed by the DM's hand, before the fight), so that in the plain world, with nobody to fight, it does not walk toward the party
// where the hidden one fights the Warden: what the band does is not the Warden's AI. Nothing is rolled that players see after the cast: the table has one
// stream of dice (DEBT T11), and a later roll players are sent would differ by the Warden's dice, which is not what this asks.
// Three hidden cases: the Warden with its uses (it casts Cone of Cold: asserted), with every use of the day spent (it plays from its actions), and dead.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const BAND = [[6, 0], [7, 0], [8, 0], [9, 0]];
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
  // The band: four goblins on a side of their own (hostile to the Warden and to the party), held still.
  BAND.forEach(([q, r], i) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: `Guard ${i + 1}` });
    Object.assign(byName(w, `Guard ${i + 1}`), { side: "keep", hp: 200, maxHp: 200, cond: { paralyzed: { by: [] } } });
  });
};
// The Warden at 4,0, in the dark: the band in a line before it (a Cone of Cold catches all four; a Lightning Bolt would too, worth less). Put in once the fight is on, and
// given its place in the order by hand, after the turn in play and right after the last of the band still to come (else last), at its count: where it rolls Initiative would change whose turn players are told comes
// first, which is the order's (a creature the party does not know of in a fight), not the AI's.
const warden = (how, monster = "archmage", name = "Warden") => (w) => {
  const now = current(w.state);
  w.must({ type: "spawn", monster, at: { q: 4, r: 0 }, name });
  const e = byName(w, name), enc = w.state.encounter;
  enc.order = enc.order.filter((x) => x.id !== e.id);
  enc.turn = enc.order.findIndex((x) => x.id === now);
  // After the creature whose turn it is (the index of the turn is sent), so nothing before it moves.
  const keep = enc.order.findLastIndex((x, i) => i >= enc.turn && w.state.entities[x.id].side === "keep"), at = keep >= 0 ? keep : enc.order.length - 1;
  enc.order.splice(at + 1, 0, { id: e.id, init: enc.order[at].init, dex: enc.order[at].dex });
  e.hp = e.maxHp = 500;
  if (how === "spent") for (const f of e.feats) if (f.uses) e.uses[f.id] = 0;
  if (how === "dead") { e.hp = 0; e.dead = true; }
  assert.ok(unknown(w.state, e), `the party does not know of the ${name}`);
};
// The plain world's stand-in: a creature the party does not know of in the Warden's place in the order, whose turns the DM ends. Players are told that someone
// they do not know of takes a turn there (the order's `someone`, view.js), whoever it is; what the Warden does with that turn is what must not be sent.
const standIn = warden("stand-in", "goblin-warrior", "Stand-in");
const burn = (w) => { w.must({ type: "spawn", monster: "archmage", at: { q: 4, r: 0 }, name: "Warden" }); delete w.state.entities[byName(w, "Warden").id]; };
// The DM's auto-play for every creature but the party's, through two rounds (the DM ends each party creature's turn: eight of them). A refusal (or no step) ends the turn,
// as the auto-play does. Returns what was sent for the Warden.
function rounds(w, partyTurns = 8) {
  const s = w.state, sent = [];
  for (let i = 0, ended = 0; i < 200 && s.encounter && ended < partyTurns; i++) {
    const id = current(s), e = s.entities[id];
    if (e.side === "party" || e.name === "Stand-in") { w.must({ type: "endTurn", actor: id }); ended += e.side === "party" ? 1 : 0; continue; }
    const a = aiStep(s, id) ?? { type: "endTurn", actor: id };
    if (e.name === "Warden") sent.push(a);
    if (w.act("dm", a) !== undefined) w.must({ type: "endTurn", actor: id });
  }
  return sent;
}

for (const how of ["alive", "spent", "dead"]) {
  test(`a Warden the party does not know of (${how}), played by the AI in a fight out of the party's sight: players are sent what they are sent when nobody acts in its place`, () => {
    const cast = [];
    twin({
      players: ["Pat"],
      setup: base,
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 } },
        (w) => { const sent = rounds(w); if (w.variant === "hidden") cast.push(...sent); },
        (w) => assert.ok(!byName(w, "Warden") || unknown(w.state, byName(w, "Warden")), "the party still does not know of the Warden"),
      ],
    }, { at: 1, hide: warden(how), plain: how === "dead" ? burn : standIn });
    // The hidden case happened: with its uses it cast Cone of Cold through its Spellcasting line; spent, no spell; dead, nothing.
    const spells = cast.filter((a) => a.type === "cast");
    if (how === "alive") assert.deepEqual(spells.map((a) => [a.spell, a.via]), [["cone-of-cold", "spellcasting-4"]]);
    else assert.deepEqual(spells, []);
    if (how === "spent") assert.ok(cast.some((a) => a.type === "act" || a.type === "move"), "it played from its actions");
  });
}
