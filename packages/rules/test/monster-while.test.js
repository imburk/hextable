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
// Paralyzing Tentacles works only on a creature the Chuul holds (#1620, DEBT T359): the Pincer's hold is set on the target as a hit would leave it (the hit itself is chuul-target.test.js's).
const hold = (m, w) => { w.cond.grappled = { source: m.id, holds: [{ by: m.id, with: "pincer", escape: 14, range: 10 }] }; };
const tentacles = (s, m, w) => { turnOf(s, m.id); if (!w.cond.grappled) hold(m, w); return ok(apply(s, { type: "act", actor: m.id, action: "paralyzing-tentacles", target: w.id }, DM)); };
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

test("a condition held while a timed one lasts: the Sting's Unconscious (ends on damage itself) and, since #1617, the Chuul's Paralyzed (whose Poisoned the clock holds apart from the action's effect)", () => {
  const timed = { condition: "poisoned", ends: { after: "1 hour" } };
  assert.deepEqual(lint([{ ...SAVE, onFail: [timed, { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged" } }] }]), []);
  assert.deepEqual(lint([{ ...SAVE, onFail: [timed, { condition: "paralyzed", whileCond: "poisoned" }] }]), [], "a follower with no ending of its own may follow a timed condition");
  assert.deepEqual(lint([{ ...SAVE, onFail: [{ condition: "poisoned", ends: { after: "1 minute", on: "save", save: "con", at: "turnEnd" } }, { condition: "paralyzed", whileCond: "poisoned" }] }]), [], "a timed condition with a repeated save");
  const bad = (effects) => lint(effects).filter((m) => /whileCond/.test(m));
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "paralyzed", whileCond: "poisoned" }, timed] }]).length, "still after the step that puts it on");
  assert.ok(bad([{ ...SAVE, onFail: [timed, { condition: "paralyzed", whileCond: "poisoned", ends: { after: "1 minute" } }] }]).length, "and no length of its own");
  assert.ok(bad([{ ...SAVE, onFail: [{ condition: "poisoned" }, { condition: "paralyzed", whileCond: "poisoned" }] }]).length, "a condition with no ending at all is still no ending");
});

// ---------- the Chuul's minute (#1617, DEBT T348) ----------
// "The target has the Poisoned condition and repeats the save at the end of each of its turns, ending the effect on itself on a success. After 1 minute, it succeeds automatically. While Poisoned, the target has the Paralyzed condition."

const kidOf = (s, id) => effectsOf(s).filter((x) => x.kid && x.parts.some((p) => p.target === id && !p.ended));
const rounds = (s, n) => { const to = s.encounter.round + n; for (let i = 0; i < 6000 && s.encounter && s.encounter.round < to; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(s.encounter.round, to); };

test("Chuul: the Poisoned lasts 1 minute with its repeated save, the Paralyzed is held by the same effect, and nothing is left to the DM", () => {
  const def = CONTENT.monsters.chuul, onFail = def.actions.find((x) => x.id === "paralyzing-tentacles").effects[0].onFail;
  assert.deepEqual(lintEntry("monsters", def, { strict: false }), []);
  assert.deepEqual(onFail[0].ends, { on: "save", save: "con", at: "turnEnd", after: "1 minute" });
  assert.ok(!JSON.stringify(def.actions).includes('"manual"'), "no manual line");
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  const r = tentacles(s, m, w);
  const [k, ...more] = kidOf(s, w.id);
  assert.equal(more.length, 0, "one effect holds all of it");
  assert.equal(k.lasts, "1 minute");
  assert.equal(w.cond.poisoned.effect, k.id);
  assert.equal(w.cond.paralyzed.effect, k.id);
  assert.deepEqual(k.parts.filter((p) => !p.ended).map((p) => [p.cond, p.whileCond ?? null]).sort(), [["paralyzed", "poisoned"], ["poisoned", null]]);
  assert.ok(!r.events.some((e) => e.type === "manual" && /Chuul|minute|Poisoned|Paralyzed/i.test(e.text) && !/Sense Magic/.test(e.text)), "no word to the DM");
});

test("Chuul: after 1 minute of rounds the Poisoned and the Paralyzed are gone together; before it they are not", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  tentacles(s, m, w);
  rounds(s, 9);
  assert.ok(w.cond.poisoned && w.cond.paralyzed, "still held after 9 rounds");
  rounds(s, 1);
  assert.ok(w.cond.poisoned && w.cond.paralyzed, "and until the Chuul's own turn comes round again, 10 rounds on");
  turnOf(s, m.id);
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed, "a minute is up: both are gone");
  assert.equal(kidOf(s, w.id).length, 0);
  assert.equal(held(s, w.id, "poisoned").length, 0);
});

test("Chuul: out of a fight the minute is world time, and both go with it", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  tentacles(s, m, w);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(w.cond.poisoned && w.cond.paralyzed, "the fight ending leaves them");
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed, "the minute is up");
});

test("Chuul: a second poisoning by another action while the first holds is a second effect, and the Paralyzed of each goes with its own Poisoned", () => {
  const { s, m, w } = field("chuul");
  w.saveBonus = { con: -100 };
  tentacles(s, m, w);
  endOwnTurn(s, w);
  assert.ok(w.cond.poisoned, "a failed repeat keeps them");
  tentacles(s, m, w);
  const ks = kidOf(s, w.id);
  assert.equal(ks.length, 2, "one effect for each run of the action");
  assert.deepEqual(ks.map((k) => k.parts.filter((p) => p.whileCond).length), [1, 1], "each holds its own Paralyzed");
  w.saveBonus = { con: 100 };
  endOwnTurn(s, w);
  assert.ok(!w.cond.poisoned && !w.cond.paralyzed, "a made save ends them all");
  assert.equal(kidOf(s, w.id).length, 0);
});
