// #1556 (DEBT T306): Mind Blank bars the spells that read, sense, find or watch its target, or control its mind (a spell's `pry` key, the hook `{ on: 'pry', op: 'immune' }`).
// A spell aimed at its caster that the DM runs (Detect Thoughts, Locate Creature) tells the DM alone, by a partial `manual`, which creatures on the map are shielded from it. The hidden thing is a creature
// the DM keeps hidden near the party's wizard (alive, dead, or nobody) that carries Mind Blank: the players must be sent the same bytes whether it is there or not, so the note must never reach them, and
// the cast must say and roll nothing else for its sake. A player naming that creature for Command (a `pry` spell aimed at creatures) is refused as "No such creature." before a handler runs, as for an id
// that names nothing; Command at a creature the party knows of is cast in every world. Each body asserts its hidden case happened (the DM was told of the alive lurker, and of nobody else), and the
// alive case fails with the note sent as a plain `manual`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startEffect } from "../../rules/src/durations.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };      // outside the arena: a creature spawned here is put in by hand
const SHIELD_NOTE = /Lurker \(Mind Blank\) is shielded from spells/;
const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", 0, 1]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
    const full = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
    for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...full }, slotsMax: { ...full } });
    s.entities.wizard.spells.push("detect-thoughts", "locate-creature");
    s.entities.cleric.spells.push("command");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: -2 }, name: "Thrall" });
    w.putIn();
  },
  steps,
});
const steps = (extra = []) => [
  { by: "Pat", act: { type: "cast", actor: "wizard", spell: "detect-thoughts" } },
  { by: "Pat", act: { type: "cast", actor: "wizard", spell: "locate-creature" } },
  // The lurker's id (a guess a player could make): refused before any handler, whether it names a hidden creature, a body or nothing.
  (w) => { (w.told ??= []).push(w.act("Pat", { type: "cast", actor: "cleric", spell: "command", target: w.lurkerId, choice: "halt" })); },
  ...extra,
];
// The plain world burns what the hidden one spends of the shared counter (`s.seq`): the spawn and the effect.
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); const o = byName(w, "Lurker"); w.lurkerId = o.id; delete w.state.entities[o.id]; w.state.seq++; };
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  w.lurkerId = o.id;
  o.pos = { q: 2, r: 0, z: 0 };      // 10 feet from the wizard: within any reach the DM gives these spells
  // Mind Blank, as the lurker's own cast would leave it (a cast would give a DM-hidden caster away by its Verbal component).
  const fx = startEffect(s, { name: "Mind Blank", spell: "mind-blank", source: o.id, conc: false, duration: "24 hours", level: 8 });
  fx.parts.push({ target: o.id, modifier: { on: "pry", op: "immune" } });
  fx.aimed = [o.id];
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") { delete s.entities[o.id]; s.effects = s.effects.filter((x) => x !== fx); }
  else assert.ok(unknown(s, o), "the party does not know of it");
};

for (const who of ["alive", "dead", "nobody"]) {
  test(`Mind Blank: a DM-run spell that reads or finds creatures tells the players nothing of a shielded creature they do not know of (${who})`, () => {
    twin(scenario(steps([(w) => {
      const o = byName(w, "Lurker");
      const notes = w.raw.dm.flatMap((m) => (m.t === "update" ? m.events ?? [] : [])).filter((e) => e.type === "manual" && SHIELD_NOTE.test(e.text ?? ""));
      assert.deepEqual(w.told, ["No such creature."], `the lurker's id is refused as nothing: ${w.told.join(" | ")}`);
      if (o && !o.dead) {
        assert.ok(unknown(w.state, o), "still unknown to the party");
        assert.equal(notes.length, 2, "the hidden case happened: the DM was told, once for each spell");
      } else assert.equal(notes.length, 0, "no shielded living creature, no note");
    }])), { hide: lurker(who), plain: burn, at: 0 });
  });
}
