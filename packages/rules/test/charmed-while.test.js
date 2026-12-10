// #1557: what a Charmed creature has only while it is Charmed (Hypnotic Pattern's and Modify Memory's Incapacitated, Hypnotic Pattern's Speed 0, Irresistible Dance's numbers)
// is not laid when the Charmed is refused, and goes when the Charmed does. `whileCond` on a condition step; docs/specs/rules-expansion.md, "Build notes: #1557".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { modifiers } from "../src/modifiers.js";
import { speedOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { cure } from "../src/engine/rolls.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("hypnotic-pattern", "modify-memory", "irresistible-dance", "contagion");
  s.entities.wizard.abil.int = 30;
  return s;
}
// A dire wolf that fails every Wisdom save; `immune`: it cannot be Charmed.
function wolfIn(s, immune = false, at = { q: 2, r: 0 }) {
  const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at }, DM)).events[0].id, w = s.entities[id];
  w.hp = w.maxHp = 400; w.abil.wis = 1;
  if (immune) w.conditionImmune = [...(w.conditionImmune ?? []), "charmed"];
  return w;
}
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
}
// Hypnotic Pattern's save is made by a creature that can see the cube (`target.seesSource`, #1566, #1571): in these scenes the wolf stands in the open.
const hypnotic = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "hypnotic-pattern", slot: 3, hex: { q: w.pos.q, r: w.pos.r } }, DM));
const memory = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "modify-memory", slot: 5, targets: [w.id], target: w.id }, DM));
const dance = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "irresistible-dance", slot: 6, targets: [w.id], target: w.id }, DM));
// Disadvantage on its Dexterity saves and on its attack rolls; Advantage on attack rolls against it.
const dis = (s, t, kind, extra = {}) => modifiers(s, t, kind, kind === "attack.roll" ? { attacker: t, target: s.entities.rogue, ...extra } : { target: t, ...extra }, "").disadvantage.length > 0;
const advAgainst = (s, t) => modifiers(s, t, "attack.received", { attacker: s.entities.rogue, target: t }, "").advantage.length > 0;
const held = (s, id) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.whileCond === "charmed" && !p.ended);

test("the spells lint, read and say what is tied to the Charmed", () => {
  for (const id of ["hypnotic-pattern", "modify-memory", "irresistible-dance"]) {
    const d = SPELLS[id].def;
    assert.deepEqual(lintEntry("spells", d, { strict: false }), [], id);
    assert.match(JSON.stringify(readEntry("spell", d, {})), /only while the creature has the Charmed condition|only if the creature has the Charmed condition/, id);
  }
  const base = { ...SPELLS["hypnotic-pattern"].def };
  const bad = (steps) => lintEntry("spells", { ...base, effects: [{ save: "wis", onFail: steps }] }, { strict: false });
  assert.equal(bad([{ condition: "charmed" }, { condition: "incapacitated", whileCond: "charmed" }]).length, 0);
  assert.ok(bad([{ condition: "incapacitated", whileCond: "charmed" }, { condition: "charmed" }]).length, "the Charmed step comes first");
  assert.ok(bad([{ condition: "charmed", whileCond: "charmed" }]).length, "not its own condition");
  assert.ok(bad([{ condition: "charmed" }, { condition: "incapacitated", whileCond: "charmed", ends: { on: "turnEnd", of: "target" } }]).length, "no ending of its own");
});

test("Hypnotic Pattern: the ordinary case is unchanged, Charmed, Incapacitated and Speed 0", () => {
  const s = field(), w = wolfIn(s);
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.charmed && w.cond.incapacitated);
  assert.equal(speedOf(s, w), 0);
  assert.equal(held(s, w.id).length, 2);
});

test("Hypnotic Pattern: a creature immune to Charmed is not Incapacitated and keeps its Speed", () => {
  const s = field(), w = wolfIn(s, true), speed = w.speed;
  fight(s);
  const r = hypnotic(s, w);
  assert.ok(!w.cond.charmed);
  assert.ok(!w.cond.incapacitated, "Incapacitated only while Charmed");
  assert.equal(held(s, w.id).length, 0);
  assert.equal(speedOf(s, w), speed);
  assert.ok(r.events.some((x) => x.type === "note" && /Immune to Charmed/i.test(x.text)));
});

test("Hypnotic Pattern: damage ends the Charmed, and the Incapacitated and Speed 0 go with it", () => {
  const s = field(), w = wolfIn(s), speed = w.speed;
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.incapacitated);
  ok(apply(s, { type: "setHp", actor: w.id, hp: w.hp - 1 }, DM));
  assert.ok(!w.cond.charmed);
  assert.ok(!w.cond.incapacitated);
  assert.equal(held(s, w.id).length, 0);
  assert.equal(speedOf(s, w), speed);
});

// #1571: "While Charmed by the spell". A creature already Charmed by another effect is given the spell as a second holder (its Charmed part, which damage ends), so the Incapacitated and Speed 0 are laid; they go when the spell's own Charmed does,
// though the other holder keeps the creature Charmed.
test("Hypnotic Pattern on a creature already Charmed by another effect: the spell's Incapacitated and Speed 0 go with the spell's own Charmed, not the other's", () => {
  const s = field(), w = wolfIn(s), speed = w.speed;
  w.cond.charmed = { effect: "other" };
  s.effects.push({ id: "other", spell: "charm-person", name: "Charm Person", source: "rogue", parts: [{ target: w.id, cond: "charmed" }] });
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.incapacitated, "the spell's Charmed is its own part, so the rest is laid");
  assert.equal(held(s, w.id).length, 2);
  assert.equal(w.cond.charmed.effect, "other", "the first holder stays the one named");
  ok(apply(s, { type: "setHp", actor: w.id, hp: w.hp - 1 }, DM));
  assert.ok(w.cond.charmed, "the other effect keeps it Charmed");
  assert.ok(!w.cond.incapacitated, "Incapacitated was only while Charmed by the spell");
  assert.equal(held(s, w.id).length, 0);
  assert.equal(speedOf(s, w), speed);
});

// #1589 (DEBT T312 (4)): a creature the DM had Charmed (no lasting effect behind it) that the spell then catches. The spell's Charmed ends on damage; the Incapacitated and Speed 0 were only "while Charmed by the spell", so they go
// with it though the DM's Charmed stays, and a creature beside it in the cube (still held, so the spell goes on) keeps its own.
test("Hypnotic Pattern on a creature the DM had Charmed: damage ends the spell's Charmed, and the Incapacitated and Speed 0 go with it while the DM's Charmed stays", () => {
  const s = field(), w = wolfIn(s), w2 = wolfIn(s, false, { q: 2, r: 3 }), speed = w.speed;
  ok(apply(s, { type: "condition", actor: w.id, condition: "charmed", on: true }, DM));
  assert.deepEqual(w.cond.charmed, {}, "the DM's, with no effect behind it");
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.incapacitated && w2.cond.incapacitated);
  assert.equal(speedOf(s, w), 0);
  assert.equal(held(s, w.id).length, 2);
  ok(apply(s, { type: "setHp", actor: w.id, hp: w.hp - 1 }, DM));
  assert.ok(w.cond.charmed, "the DM's Charmed stays");
  assert.ok(!w.cond.incapacitated, "Incapacitated was only while Charmed by the spell");
  assert.equal(held(s, w.id).length, 0);
  assert.equal(speedOf(s, w), speed);
  assert.ok(effectsOf(s).some((x) => x.spell === "hypnotic-pattern"), "the spell goes on for the other creature");
  assert.ok(w2.cond.charmed && w2.cond.incapacitated);
  assert.equal(speedOf(s, w2), 0);
});

test("Hypnotic Pattern: the DM waking the creature (taking the Charmed off) takes the rest off, and a creature beside it keeps its own", () => {
  const s = field(), w = wolfIn(s), w2 = wolfIn(s, false, { q: 2, r: 3 });
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.charmed && w2.cond.charmed, "both in the cube are caught");
  ok(apply(s, { type: "condition", actor: w.id, condition: "charmed", on: false }, DM));
  assert.ok(!w.cond.incapacitated);
  assert.equal(held(s, w.id).length, 0);
  assert.ok(w2.cond.charmed && w2.cond.incapacitated, "the other is still held");
  assert.equal(speedOf(s, w2), 0);
});

test("Hypnotic Pattern: the spell ending takes everything off", () => {
  const s = field(), w = wolfIn(s);
  fight(s);
  hypnotic(s, w);
  const fx = effectsOf(s).find((x) => x.spell === "hypnotic-pattern");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  assert.equal(held(s, w.id).length, 0);
});

test("Modify Memory: the ordinary case, then an immune creature, then damage ending the spell", () => {
  let s = field(), w = wolfIn(s);
  fight(s);
  memory(s, w);
  assert.ok(w.cond.charmed && w.cond.incapacitated);
  ok(apply(s, { type: "setHp", actor: w.id, hp: w.hp - 1 }, DM));
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  assert.ok(!effectsOf(s).some((x) => x.spell === "modify-memory"), "the spell ends on damage");
  s = field(); w = wolfIn(s, true);
  fight(s);
  memory(s, w);
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
});

test("Irresistible Dance: the Disadvantage and Advantage hold only while Charmed", () => {
  let s = field(), w = wolfIn(s);
  fight(s);
  dance(s, w);
  assert.ok(w.cond.charmed);
  assert.ok(dis(s, w, "save.dex") && dis(s, w, "attack.roll") && advAgainst(s, w));
  assert.equal(held(s, w.id).length, 3);
  ok(apply(s, { type: "condition", actor: w.id, condition: "charmed", on: false }, DM));
  assert.ok(!dis(s, w, "save.dex") && !dis(s, w, "attack.roll") && !advAgainst(s, w));
  s = field(); w = wolfIn(s, true);
  fight(s);
  dance(s, w);
  assert.equal(held(s, w.id).length, 0);
  assert.ok(!dis(s, w, "save.dex") && !dis(s, w, "attack.roll") && !advAgainst(s, w), "an immune creature gets none of it");
});

test("a cure of the Charmed (Break Enchantment's way, `cure`) takes the Incapacitated and Speed 0 off with it", () => {
  const s = field(), w = wolfIn(s), speed = w.speed;
  fight(s);
  hypnotic(s, w);
  assert.ok(w.cond.incapacitated && speedOf(s, w) === 0);
  const ev = [];
  cure(s, w, ["charmed"], ev);
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  assert.equal(held(s, w.id).length, 0);
  assert.equal(speedOf(s, w), speed);
  assert.ok(ev.some((x) => x.type === "condEnd" && x.cond === "charmed"));
});

// Contagion (#1197) already has `whileCond: "poisoned"` on its Disadvantage: the same gate and the same end.
const sickened = (s, w) => ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", slot: 5, targets: [w.id], target: w.id, choice: "wis" }, DM));
const disWis = (s, t) => modifiers(s, t, "save", { target: t, ability: "wis" }, "").disadvantage.length > 0;

test("Contagion on a creature immune to Poisoned gives it no Disadvantage", () => {
  const s = field(), w = wolfIn(s, false, { q: 1, r: 0 });
  w.hp = w.maxHp = 400; w.abil.con = 1; w.conditionImmune = ["poisoned"];
  fight(s);
  sickened(s, w);
  assert.ok(!w.cond.poisoned);
  assert.ok(!disWis(s, w), "no Disadvantage without the Poisoned");
  assert.equal(effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === w.id && p.whileCond === "poisoned").length, 0);
});

test("Contagion's tally ending the Poisoned takes the Disadvantage off", () => {
  const s = field(), w = wolfIn(s, false, { q: 1, r: 0 });
  w.hp = w.maxHp = 400; w.abil.con = 1;
  fight(s);
  sickened(s, w);
  assert.ok(w.cond.poisoned && disWis(s, w));
  effectsOf(s).find((x) => x.name === "Contagion").parts.find((p) => p.cond === "poisoned").dc = -99;
  for (let i = 0; i < 80 && w.cond.poisoned; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.ok(!w.cond.poisoned);
  assert.ok(!disWis(s, w));
});
