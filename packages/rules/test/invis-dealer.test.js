// #1243 (docs/specs/rules-expansion.md, "Build notes: #1243"): damage a creature's own lasting spell deals ends its Invisibility and Sanctuary.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { startEffect } from "../src/durations.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["cleric", -1, 0], ["fighter", 0, 1], ["rogue", -3, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { 1: 4, 2: 3, 4: 3 }, slotsMax: { 1: 4, 2: 3, 4: 3 } });
  s.entities.cleric.spells.push("guardian-of-faith", "sanctuary");
  s.entities.wizard.spells.push("invisibility");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The foe walks into the guardian's area on its own turn (a zone's damage, no attack roll or cast of the caster's).
function guarded(setup) {
  const s = field();
  const foe = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM)).events[0].id];
  foe.hp = foe.maxHp = 300;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "guardian-of-faith", slot: 4, hex: { q: 4, r: 0 } }, DM));
  setup(s);
  return { s, foe };
}
const hurtBy = (ev, id) => ev.some((e) => e.type === "damage" && e.target === id && e.amount > 0);
function runTurns(s, foe) {
  let ev = [];
  for (let i = 0; i < 12 && !hurtBy(ev, foe.id); i++) ev = ev.concat(ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
  return ev;
}

test("a Sanctuary ward ends when the warded creature's own earlier zone hurts someone", () => {
  const { s, foe } = guarded((s) => { ok(apply(s, { type: "endTurn", actor: "cleric" }, DM)); turnOf(s, "cleric"); ok(apply(s, { type: "cast", actor: "cleric", spell: "sanctuary", slot: 1, target: "cleric" }, DM)); });
  const fx = () => s.effects.find((x) => x.spell === "sanctuary");
  assert.ok(fx(), "the ward is up");
  const ev = runTurns(s, foe);
  assert.ok(hurtBy(ev, foe.id), "the guardian hurt the foe");
  console.log(JSON.stringify(ev.filter((e) => /End|damage/.test(e.type))));
  assert.equal(fx(), undefined, "the ward ended");
  assert.ok(ev.some((e) => e.type === "effectEnd" && e.name === "Sanctuary"));
});

test("Invisibility on the caster of a zone ends when the zone hurts someone on a later turn", () => {
  const { s, foe } = guarded((s) => { turnOf(s, "wizard"); ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", slot: 2, target: "cleric" }, DM)); });
  assert.ok(s.entities.cleric.cond.invisible, "invisible");
  const ev = runTurns(s, foe);
  assert.ok(hurtBy(ev, foe.id));
  assert.ok(!s.entities.cleric.cond.invisible, "no longer invisible");
  assert.ok(s.entities.wizard.cond.invisible !== true);
});

test("a zone's damage does not end the Invisibility of a creature that did not cast it", () => {
  const { s, foe } = guarded((s) => { turnOf(s, "wizard"); ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", slot: 2, target: "fighter" }, DM)); });
  const ev = runTurns(s, foe);
  assert.ok(hurtBy(ev, foe.id));
  assert.ok(s.entities.fighter.cond.invisible, "still invisible");
});

test("an eachTurn part of the warded creature's own spell ends its Sanctuary when it hurts", () => {
  const s = field();
  const foe = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM)).events[0].id];
  foe.hp = foe.maxHp = 300;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "sanctuary", slot: 1, target: "cleric" }, DM));
  const fx = startEffect(s, { name: "Smite", spell: "searing-smite", source: "cleric", conc: false, duration: "1 minute" });
  fx.parts.push({ target: foe.id, turn: { steps: [{ damage: "1d6", type: "piercing" }], src: { name: "Smite" } } });
  assert.ok(s.effects.some((x) => x.spell === "sanctuary"));
  const ev = runTurns(s, foe);
  assert.ok(hurtBy(ev, foe.id));
  assert.ok(!s.effects.some((x) => x.spell === "sanctuary"), "the ward ended");
});
