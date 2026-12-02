// #1157: Animal Friendship ends as a whole. `ends: { on: 'damaged', by: 'source', whole: true }`: damage from the caster or an ally ends the lasting effect on every Beast it
// holds (durations.js `damaged`), not only the damaged one's charm. Docs: docs/specs/rules-expansion.md, "Build notes: #1157".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { damaged, effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { DM, ok } from "./ai-casting-kit.js";

const def = SPELLS["animal-friendship"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -1, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("animal-friendship");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, q, r, monster) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.ac = 1; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// Two Beasts that cannot pass the save; the wizard casts at the given slot, then the party's side hits.
function charmed(slot, n) {
  const s = field();
  const beasts = [spawn(s, 2, 0, "wolf"), spawn(s, 2, 1, "wolf")].slice(0, n);
  for (const b of beasts) b.saveBonus = { wis: -30 };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "animal-friendship", slot, targets: beasts.map((b) => b.id) }, DM));
  return { s, beasts };
}
// The fighter swings at a target until it takes damage (every blow lands: AC 1).
function strike(s, who, target) {
  turnOf(s, who);
  const e = s.entities[who], p = s.entities[target].pos;
  ok(apply(s, { type: "place", actor: who, to: { q: p.q - 1, r: p.r } }, DM));
  for (let i = 0; i < 8; i++) {
    const a = apply(s, { type: "attack", actor: who, target, attack: e.attacks[0].id }, DM);
    s.encounter.budget.action = 1; delete s.encounter.budget.attacks;
    if (a.ok && a.events.some((x) => x.type === "damage" && x.target === target && x.amount > 0)) return a.events;
  }
  assert.fail("no blow landed");
}
const fxs = (s) => effectsOf(s).filter((f) => f.spell === "animal-friendship");

test("the entry: auto, says whole, lints and reads", () => {
  assert.deepEqual(def.effects[0].onFail[0].ends, { on: "damaged", by: "source", whole: true });
  assert.equal(def.tier, "auto");
  assert.doesNotMatch(def.text, /\bDM\b/);
  assert.deepEqual(lint(def), []);
  assert.match(JSON.stringify(readEntry("spells", def)), /whole spell ends, on every creature it holds/);
});

test("the linter: whole goes with on damaged only", () => {
  const w = (ends) => lint({ ...def, effects: [{ save: "wis", onFail: [{ condition: "charmed", ends }] }] });
  assert.deepEqual(w({ on: "damaged", whole: true }), []);
  assert.match(w({ on: "damaged", whole: false }).join(), /`ends.whole` is true/);
  assert.match(w({ on: "turnEnd", whole: true }).join(), /`ends.whole` is true/);
});

test("two Beasts at a 2nd-level slot: an ally's blow on one ends both charms and the effect", () => {
  const { s, beasts } = charmed(2, 2);
  assert.ok(beasts.every((b) => b.cond.charmed), "both charmed");
  assert.equal(fxs(s).length, 1, "one effect");
  const ev = strike(s, "fighter", beasts[0].id);
  assert.ok(beasts.every((b) => !b.cond.charmed), "both charms ended");
  assert.equal(fxs(s).length, 0, "the effect is gone");
  assert.equal(ev.filter((x) => x.type === "effectEnd" && x.name === "Animal Friendship").length, 1);
});

test("the caster's own damage ends both too", () => {
  const { s, beasts } = charmed(2, 2);
  strike(s, "wizard", beasts[1].id);
  assert.ok(beasts.every((b) => !b.cond.charmed));
  assert.equal(fxs(s).length, 0);
});

test("damage from another side, or from no creature, ends nothing", () => {
  const { s, beasts } = charmed(2, 2);
  const g = spawn(s, 3, 0, "goblin-warrior");
  ok(apply(s, { type: "harm", actor: "wizard", target: beasts[0].id, amount: 1 }, DM));
  assert.ok(beasts.every((b) => b.cond.charmed), "the DM's harm");
  const ev = [];
  damaged(s, ev, beasts[0], g.id);
  assert.ok(beasts.every((b) => b.cond.charmed), "a creature of the other side");
  assert.equal(fxs(s).length, 1);
});

test("a one-target cast ends as before: the charm and the effect", () => {
  const { s, beasts } = charmed(1, 1);
  assert.ok(beasts[0].cond.charmed);
  strike(s, "fighter", beasts[0].id);
  assert.ok(!beasts[0].cond.charmed);
  assert.equal(fxs(s).length, 0);
});

test("Charm Monster, without whole, still ends only the damaged creature's charm", () => {
  assert.equal(SPELLS["charm-monster"].def.effects[0].onFail[0].ends.whole, undefined);
});
