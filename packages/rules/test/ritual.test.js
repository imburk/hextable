// Ritual casting (#980; docs/specs/rules-expansion.md, "Ritual casting (as built, #980)"): `cast { ritual: true }`.
// Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, ctx = DM) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.cleric, { level: 5, slots: { 1: 4, 2: 3, 3: 2 }, slotsMax: { 1: 4, 2: 3, 3: 2 } });
  s.entities.cleric.spells.push("detect-magic", "identify");
  s.entities.wizard.spells.push("detect-magic", "tiny-hut");
  return s;
}
const ritual = (s, extra = {}, who = "cleric", spell = "detect-magic") => apply(s, { type: "cast", actor: who, spell, ritual: true, ...extra }, DM);

test("a cleric casts Detect Magic as a Ritual: no slot, ten minutes, the event and the history line say so", () => {
  const s = field();
  const slots = { ...s.entities.cleric.slots }, was = s.clock;
  const r = ok(ritual(s));
  assert.deepEqual(s.entities.cleric.slots, slots);
  assert.equal(s.clock, was + 10);
  assert.deepEqual(r.events.filter((e) => e.type === "time"), [{ type: "time", minutes: 10 }]);
  assert.equal(r.events.find((e) => e.type === "cast").ritual, true);
  const step = describeStep({ type: "cast", actor: "cleric", spell: "detect-magic", ritual: true }, r.events, mark(field()), s);
  assert.match(typeof step === "string" ? step : step.label, /Detect Magic as a Ritual/);
});

test("the ordinary cast of it moves no clock and carries no ritual flag; `ritual: false` is the ordinary cast", () => {
  const s = field(), was = s.clock;
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "detect-magic", slot: 1 }, DM));
  assert.equal(s.clock, was);
  assert.equal(s.entities.cleric.slots[1], 3);
  assert.ok(!("ritual" in r.events.find((e) => e.type === "cast")));
  ok(ritual(s, { slot: undefined }, "wizard"));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "detect-magic", ritual: false, slot: 1 }, DM));
});

test("a spell with a casting time adds the ten minutes to it; naming the spell's own level as the slot is allowed and spends nothing", () => {
  const s = field(), was = s.clock;
  ok(ritual(s, { slot: 1 }, "cleric", "identify"));
  assert.equal(s.clock, was + 11);
  assert.equal(s.entities.cleric.slots[1], 4);
});

test("a ritual cast with no slots left at all still works", () => {
  const s = field();
  s.entities.cleric.slots = { 1: 0, 2: 0, 3: 0 };
  ok(ritual(s));
});

test("refused, and nothing changes: not a Ritual spell, not prepared, not the spell's level, Metamagic, a fight, a feature's free cast, a bad flag", () => {
  const s = field();
  s.entities.cleric.spells.push("bless");
  bad(s, { type: "cast", actor: "cleric", spell: "bless", ritual: true, target: "fighter", slot: 1 }, /not a Ritual spell/);
  bad(s, { type: "cast", actor: "cleric", spell: "tiny-hut", ritual: true }, /know that spell|prepared/);
  s.entities.cleric.spells = s.entities.cleric.spells.filter((x) => x !== "identify");
  bad(s, { type: "cast", actor: "cleric", spell: "identify", ritual: true }, /know that spell|prepared/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, slot: 2 }, /own level/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, slot: 0 }, /own level/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, metamagic: ["twinned"] }, /Metamagic/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, empower: true }, /not for a Ritual/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: "yes" }, /true or false/);
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, via: "nonesuch" }, /no feature/);
  ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos, radius: 10 }, DM));
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true }, /fight.*10 minutes/);
  bad(s, { type: "cast", actor: "wizard", spell: "detect-magic", ritual: true }, /fight/);
});

test("a feature's free cast is not a Ritual", () => {
  const s = field();
  s.entities.cleric.feats.push({ id: "free", name: "Free Cast", freeCast: { atWill: true, spells: ["detect-magic"] } });
  bad(s, { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true, via: "free" }, /ordinary way/);
});

test("a Wizard casts a prepared Ritual spell; one outside its prepared spells (the engine holds no spellbook) is refused", () => {
  const s = field(), was = s.clock;
  ok(ritual(s, {}, "wizard", "tiny-hut"));
  assert.equal(s.clock, was + 11);
  s.entities.wizard.spells = s.entities.wizard.spells.filter((x) => x !== "tiny-hut");
  bad(s, { type: "cast", actor: "wizard", spell: "tiny-hut", ritual: true }, /know that spell|prepared/);
});

test("a ritual can be undone: the clock and what the cast did go back", () => {
  const s = field(), h = createHistory(), before = mark(s), clock = s.clock, slots = structuredClone(s.entities.cleric.slots);
  const act = { type: "cast", actor: "cleric", spell: "detect-magic", ritual: true };
  const r = ok(apply(s, act, DM));
  const step = describeStep(act, r.events, before, s);
  assert.match(typeof step === "string" ? step : step.label, /as a Ritual/);
  h.record(before, s, step);
  assert.ok(s.effects.some((x) => x.spell === "detect-magic"));
  assert.ok(h.undo(s));
  assert.equal(s.clock, clock);
  assert.deepEqual(s.entities.cleric.slots, slots);
  assert.ok(!s.effects.some((x) => x.spell === "detect-magic"));
});

test("a ritual of a hidden caster moves the clock its ten minutes and tells the DM alone", () => {
  const s = field();
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Caster" }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { spells: ["detect-magic"], slots: { 1: 2 }, slotsMax: { 1: 2 }, level: 5 });
  ok(apply(s, { type: "reveal", actor: g, hidden: true }, DM));
  const was = s.clock, r = ok(apply(s, { type: "cast", actor: g, spell: "detect-magic", ritual: true }, DM));
  assert.equal(s.clock, was + 10);
  assert.equal(s.entities[g].slots[1], 2);
  const m = r.events.find((e) => e.type === "manual" && e.partial);
  assert.ok(m && /as a Ritual/.test(m.text) && /10 minutes/.test(m.text));
});
