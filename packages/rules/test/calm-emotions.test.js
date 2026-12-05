// Calm Emotions (#1340): a cast-wide choice of Immunity (the engine's: Charmed and Frightened, suppressing what a creature already has) or Indifference (the DM's, with a note naming each creature that failed).
// Real casts through apply(). docs/specs/rules-expansion.md, "Build notes: Calm Emotions".
import assert from "node:assert/strict";
import { test } from "node:test";
import { breakConcentration } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { immuneTo } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { CHOICES } from "../src/content/schema.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// The cleric, a bandit (Humanoid) at the point and a goblin (a Fey) beside it; the cleric's Wisdom is high and the bandit's Charisma is 1.
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  const c = s.entities.cleric;
  Object.assign(c, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } }); c.abil.wis = 30; c.spells.push("calm-emotions");
  const spawn = (monster, at) => { const id = ok(apply(s, { type: "spawn", monster, at }, DM)).events.find((e) => e.type === "spawned").id; Object.assign(s.entities[id], { hp: 900, maxHp: 900 }); s.entities[id].abil.cha = 1; return id; };
  s.gob = spawn("bandit", { q: 6, r: 0 }); s.wolf = spawn("goblin-warrior", { q: 6, r: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  return s;
}
const cast = (s, choice) => { turnOf(s, "cleric"); return ok(apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex: { q: 6, r: 0 }, choice }, DM)); };

test("Immunity: a Humanoid that fails is immune to Charmed and Frightened; a Fey is untouched", () => {
  const s = field();
  cast(s, "immunity");
  assert.ok(immuneTo(s, s.entities[s.gob], "frightened") && immuneTo(s, s.entities[s.gob], "charmed"));
  assert.ok(!immuneTo(s, s.entities[s.wolf], "frightened"), "the goblin is a Fey");
  const r = apply(s, { type: "condition", actor: s.gob, condition: "frightened", on: true }, DM);
  assert.ok(!r.ok || !s.entities[s.gob].cond.frightened, "no Frightened lands");
  ok(apply(s, { type: "condition", actor: s.wolf, condition: "frightened", on: true }, DM));
  assert.ok(s.entities[s.wolf].cond.frightened);
});

test("an existing Frightened is suppressed and comes back when Concentration ends", () => {
  const s = field();
  ok(apply(s, { type: "condition", actor: s.gob, condition: "frightened", on: true }, DM));
  cast(s, "immunity");
  assert.ok(immuneTo(s, s.entities[s.gob], "frightened"));
  breakConcentration(s, [], "cleric", "test");
  assert.ok(!immuneTo(s, s.entities[s.gob], "frightened"), "the immunity ends with the spell");
  assert.ok(s.entities[s.gob].cond.frightened, "its own condition is still there");
});

test("a success changes nothing", () => {
  const s = field();
  s.entities[s.gob].abil.cha = 30; s.entities[s.gob].saveBonus = { cha: 50 };
  cast(s, "immunity");
  assert.ok(!immuneTo(s, s.entities[s.gob], "frightened"));
});

test("Indifference: no immunity, and the DM is told each creature that failed", () => {
  const s = field();
  const r = cast(s, "indifference");
  assert.ok(!immuneTo(s, s.entities[s.gob], "frightened"));
  const notes = r.events.filter((e) => e.type === "manual");
  const told = notes.filter((e) => /Indifferent/.test(e.text));
  assert.equal(told.length, 1, "one note for the one creature that failed");
  assert.ok(told[0].text.includes(`Creature: ${s.entities[s.gob].name}.`) && told[0].partial === true, "it names the creature, to the DM alone");
});

test("the choice is required and must be one of the two", () => {
  const s = field();
  turnOf(s, "cleric");
  const a = { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex: { q: 6, r: 0 } };
  assert.ok(!apply(s, a, DM).ok); assert.ok(!apply(s, { ...a, choice: "joy" }, DM).ok);
  assert.deepEqual(CHOICES.calm, ["immunity", "indifference"]);
});
