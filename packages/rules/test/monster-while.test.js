// #1589 (DEBT T312 (3)): a creature's action may hold one condition only while another lasts (`whileCond`): the Chuul's Paralyzed while Poisoned, the Harpy's Incapacitated while Charmed.
// docs/specs/rules-expansion.md, "Build notes: a monster's condition held while another lasts". The numbers are those of reference/srd52/srd52-flow.txt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Open ground; the wizard at the centre, the monster beside it (the Chuul) or a few hexes off (the Harpy's song fills 300 feet), the fighter far away.
function field(monster, at = { q: 1, r: 0 }) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900 });
  const m = s.entities[ok(apply(s, { type: "spawn", monster, at }, DM)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  return { s, m, w: s.entities.wizard };
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const held = (s, id, c) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.whileCond === c && !p.ended);
const tentacles = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "paralyzing-tentacles", target: w.id }, DM)); };
const song = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "luring-song", hex: w.pos }, DM)); };
const endOwnTurn = (s, w) => { turnOf(s, w.id); return ok(apply(s, { type: "endTurn", actor: w.id }, DM)).events; };

// ---------- the linter and the reader ----------

const action = (effects) => ({ id: "x", name: "X", target: { creature: { reach: 5 } }, effects, text: "A test action." });
const lint = (effects, more = {}) => lintEntry("monsters", { ...structuredClone(CONTENT.monsters.chuul), actions: [action(effects)], ...more }, { strict: false });
const SAVE = { save: "con", dc: 13 };
const POISON = { condition: "poisoned", ends: { on: "save", save: "con", at: "turnEnd" } };

test("whileCond in a creature's action: after the step that puts its condition on, with an ending of its own, in the same list or one that holds it", () => {
  assert.deepEqual(lint([{ ...SAVE, onFail: [POISON, { condition: "paralyzed", whileCond: "poisoned" }] }]), []);
  assert.deepEqual(lint([{ ...SAVE, onFail: [POISON, { save: "wis", dc: 12, onFail: [{ condition: "paralyzed", whileCond: "poisoned" }] }] }]), [], "a list inside the list that put it on");
  const bad = (effects) => lint(effects).filter((m) => /whileCond/.test(m));
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "paralyzed", whileCond: "poisoned" }, POISON] }]).length, "the condition it follows comes first");
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "paralyzed", whileCond: "poisoned" }] }]).length, "and is put on by the action");
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "poisoned" }, { condition: "paralyzed", whileCond: "poisoned" }] }]).length, "an ending the engine keeps: a condition with none has no part to end the held one with");
  assert.ok(bad([{ ...SAVE, onFail: [POISON], onSuccess: [{ condition: "paralyzed", whileCond: "poisoned" }] }]).length, "not in a branch beside the one that puts it on");
  assert.ok(bad([{ ...SAVE, onFail: [POISON, { condition: "poisoned", whileCond: "poisoned" }] }]).length, "no other condition than its own");
  assert.ok(bad([{ ...SAVE, onFail: [POISON, { condition: "paralyzed", whileCond: "poisoned", ends: { on: "turnEnd" } }] }]).length, "no ending of its own");
  assert.ok(bad([{ ...SAVE, onFail: [POISON, { modifier: { on: "speed", op: "set", value: 0 }, whileCond: "poisoned" }] }]).length, "a condition step only, in a creature's action");
  assert.ok(bad([{ ...SAVE, onFail: [POISON, { condition: "paralyzed", whileCond: "grappled" }] }]).length, "not Grappled");
});

test("the Chuul and the Harpy carry it, lint clean, and the reader says it", () => {
  for (const id of ["chuul", "harpy"]) {
    const d = CONTENT.monsters[id];
    assert.deepEqual(lintEntry("monsters", d, { strict: false }), [], id);
    assert.match(JSON.stringify(readEntry("monster", d, {})), /only if the creature has the (Poisoned|Charmed) condition/, id);
  }
  const steps = (id, a) => CONTENT.monsters[id].actions.find((x) => x.id === a).effects[0].onFail;
  assert.deepEqual(steps("chuul", "paralyzing-tentacles").filter((x) => x.whileCond), [{ condition: "paralyzed", whileCond: "poisoned" }]);
  assert.deepEqual(steps("harpy", "luring-song").filter((x) => x.whileCond), [{ condition: "incapacitated", whileCond: "charmed" }]);
});

// ---------- the Chuul: Paralyzed while Poisoned ----------

test("Chuul: a failed save puts on Poisoned and Paralyzed, both held by the action's effect, and the DM is not told to end the Paralyzed", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  const r = tentacles(s, m, w);
  assert.ok(w.cond.poisoned && w.cond.paralyzed);
  assert.equal(w.cond.paralyzed.effect, w.cond.poisoned.effect, "one effect holds both");
  assert.equal(held(s, w.id, "poisoned").length, 1);
  assert.ok(!r.events.some((e) => e.type === "manual" && /Nothing ends it yet/.test(e.text) && /Paralyzed/.test(e.text)), "the engine ends it: no word to the DM");
});

test("Chuul: a made save puts on neither", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: 100 };
  tentacles(s, m, w);
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed);
  assert.equal(held(s, w.id, "poisoned").length, 0);
});

test("Chuul: a repeated save that fails keeps both; the one that succeeds ends the Poisoned and the Paralyzed goes with it", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  tentacles(s, m, w);
  endOwnTurn(s, w);
  assert.ok(w.cond.poisoned && w.cond.paralyzed, "a failed repeat keeps both");
  w.saveBonus = { con: 100 };
  const out = endOwnTurn(s, w);
  assert.equal(out.find((x) => x.type === "save" && x.id === w.id && x.against).dc, 13);
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed);
  assert.equal(held(s, w.id, "poisoned").length, 0);
  assert.ok(!effectsOf(s).some((x) => x.parts.some((p) => p.target === w.id && !p.ended)), "nothing of the action is left on it");
});

test("Chuul: the DM taking the Poisoned off takes the Paralyzed off, and a cure of the Poisoned does too", () => {
  for (const how of ["dm", "cure"]) {
    const { s, m, w } = field("chuul");
    w.saveBonus = { con: -100 };
    tentacles(s, m, w);
    assert.ok(w.cond.paralyzed);
    if (how === "dm") ok(apply(s, { type: "condition", actor: w.id, condition: "poisoned", on: false }, DM));
    else { const fx = effectsOf(s).find((x) => x.parts.some((p) => p.target === w.id && p.cond === "poisoned")); ok(apply(s, { type: "endEffect", effect: fx.id }, DM)); }
    assert.ok(!w.cond.poisoned && !w.cond.paralyzed, how);
    assert.equal(held(s, w.id, "poisoned").length, 0, how);
  }
});

test("Chuul: a creature immune to Poisoned is not Paralyzed", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  w.conditionImmune = ["poisoned"];
  const r = tentacles(s, m, w);
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed, "Paralyzed only while Poisoned");
  assert.ok(r.events.some((e) => e.type === "note" && /Immune to Poisoned/i.test(e.text)));
});

test("Chuul: a creature immune to Paralyzed is Poisoned and nothing more", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  w.conditionImmune = ["paralyzed"];
  tentacles(s, m, w);
  assert.ok(w.cond.poisoned && !w.cond.paralyzed);
});

// What the DM set stays the DM's (the same shape as #1571's Hypnotic Pattern on a creature already Charmed).
test("Chuul: a creature the DM had Poisoned is given the action as a second holder; the Paralyzed goes with the action's own Poisoned, not the DM's", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  ok(apply(s, { type: "condition", actor: w.id, condition: "poisoned", on: true }, DM));
  tentacles(s, m, w);
  assert.ok(w.cond.paralyzed, "the action's Poisoned is its own part, so the Paralyzed is laid");
  assert.equal(held(s, w.id, "poisoned").length, 1);
  w.saveBonus = { con: 100 };
  endOwnTurn(s, w);
  assert.ok(w.cond.poisoned, "the DM's Poisoned stays");
  assert.ok(!w.cond.paralyzed, "the Paralyzed was only while Poisoned by the action");
  assert.equal(held(s, w.id, "poisoned").length, 0);
});

// ---------- the Harpy: Incapacitated while Charmed ----------

test("Harpy: a failed save puts on Charmed and Incapacitated; a repeated save that succeeds ends the Charmed and the Incapacitated goes with it", () => {
  const { s, m, w } = field("harpy", { q: 4, r: 0 });
  w.saveBonus = { wis: -100 };
  song(s, m, w);
  assert.ok(w.cond.charmed && w.cond.incapacitated);
  assert.equal(held(s, w.id, "charmed").length, 1);
  endOwnTurn(s, w);
  assert.ok(w.cond.charmed && w.cond.incapacitated, "a failed repeat keeps both");
  w.saveBonus = { wis: 100 };
  const out = endOwnTurn(s, w);
  assert.equal(out.find((x) => x.type === "save" && x.id === w.id && x.against).dc, 11);
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  assert.equal(held(s, w.id, "charmed").length, 0);
});

test("Harpy: a creature immune to Charmed is not Incapacitated; the DM waking one takes the Incapacitated off", () => {
  let { s, m, w } = field("harpy", { q: 4, r: 0 });
  w.saveBonus = { wis: -100 };
  w.conditionImmune = ["charmed"];
  song(s, m, w);
  assert.ok(!w.cond.charmed && !w.cond.incapacitated);
  ({ s, m, w } = field("harpy", { q: 4, r: 0 }));
  w.saveBonus = { wis: -100 };
  song(s, m, w);
  assert.ok(w.cond.incapacitated);
  ok(apply(s, { type: "condition", actor: w.id, condition: "charmed", on: false }, DM));
  assert.ok(!w.cond.incapacitated);
  assert.equal(held(s, w.id, "charmed").length, 0);
});

// ---------- the two that need a margin (#1605, DEBT T328) ----------

test("Pseudodragon and Homunculus: their Unconscious is `whileCond: \"poisoned\"` on a save failed by 5 or more (#1605: it was a manual line while the vocabulary had no margin); the hour and the minute are the engine's (#1610)", () => {
  for (const [id, a, after, manual] of [["pseudodragon", "sting", "1 hour", 0], ["homunculus", "bite", "1 minute", 0]]) {
    const def = CONTENT.monsters[id].actions.find((x) => x.id === a), text = JSON.stringify(def.effects);
    assert.match(text, /"whileCond":"poisoned"/, id);
    assert.match(text, /"failedBy":5/, id);
    assert.match(text, new RegExp(`"ends":\\{"after":"${after}"\\}`), `${id}: the Poisoned is timed`);
    assert.equal((text.match(/"manual"/g) ?? []).length, manual, `${id}: nothing is left to the DM (the Pseudodragon's shake to wake is the engine's since #1612)`);
  }
});

// ---------- `ends.after` in a creature's action (#1610, DEBT T345 (1)) ----------

test("ends.after is allowed on a condition step of a creature's action, alone or with a repeated save, and refused elsewhere than a condition step", () => {
  const after = (extra) => ({ condition: "poisoned", ends: { after: "1 hour", ...extra } });
  assert.deepEqual(lint([{ ...SAVE, onFail: [after({})] }]), []);
  assert.deepEqual(lint([{ ...SAVE, onFail: [after({ on: "save", save: "con", at: "turnEnd" })] }]), [], "with a repeated save: whichever comes first");
  const bad = (effects) => lint(effects).filter((m) => /ends\.after|ends: \{ on/.test(m));
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "poisoned", ends: { after: "soon" } }] }]).length, "a timed duration");
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "poisoned", ends: { after: "until dispelled" } }] }]).length, "a timed duration");
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "poisoned", ends: { after: "1 hour", on: "turnEnd" } }] }]).length, "alone or with a save");
  assert.ok(bad([{ ...SAVE, onFail: [{ modifier: { on: "speed", op: "set", value: 0 }, ends: { after: "1 hour" } }] }]).length, "a condition step only");
  // A spell that lasts still times its conditions out already.
  const spell = structuredClone(CONTENT.spells["hypnotic-pattern"]);
  spell.effects[0].onFail[0].ends = { after: "1 minute" };
  assert.ok(lintEntry("spells", spell, { strict: false }).some((m) => /ends\.after/.test(m)), "not in a spell that lasts");
});

test("a condition held while a timed one lasts: only a follower that ends on damage itself (the Sting), not the Chuul's Paralyzed, whose Poisoned the clock holds apart from the action's effect", () => {
  const timed = { condition: "poisoned", ends: { after: "1 hour" } };
  assert.deepEqual(lint([{ ...SAVE, onFail: [timed, { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged" } }] }]), []);
  const chuul = structuredClone(CONTENT.monsters.chuul), a = chuul.actions.find((x) => x.id === "paralyzing-tentacles");
  a.effects[0].onFail[0].ends.after = "1 minute";
  assert.ok(lintEntry("monsters", chuul, { strict: false }).some((m) => /whileCond/.test(m)), "the Chuul's Paralyzed cannot follow it yet (DEBT T348)");
  assert.ok(CONTENT.monsters.chuul.actions.find((x) => x.id === "paralyzing-tentacles").effects[0].onFail.some((x) => x.manual), "so the Chuul's minute is still the DM's");
});
