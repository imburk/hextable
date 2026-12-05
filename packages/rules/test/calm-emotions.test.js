// #1340: Calm Emotions, from `manual` to `assist`. Each Humanoid in a 20-foot-radius Sphere makes a Charisma save; the caster's one choice for the cast
// (`choice: { of: "calm" }`) is Immunity to Charmed and Frightened (the engine's, a lasting effect) or Indifference (a DM-only `manual` line naming each creature
// that failed). Built to docs/specs/rules-expansion.md, "Build notes: Calm Emotions".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry, CHOICES } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { condition } from "../src/engine/rolls.js";
import { immuneTo } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("calm-emotions");
  return s;
}
const spawn = (s, monster, q, r, cha) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 400; e.saveBonus = { cha }; return e; };
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "wizard"); };
const cast = (s, choice) => ok(apply(s, { type: "cast", actor: "wizard", spell: "calm-emotions", hex: { q: 6, r: 0 }, ...(choice ? { choice } : {}) }, DM));
const saves = (r) => r.events.filter((x) => x.type === "save");

test("the entry lints, is assist, and the reader says the choice", () => {
  const def = SPELLS["calm-emotions"].def;
  assert.deepEqual(lintEntry("spells", def, { strict: false }), []);
  assert.equal(def.tier, "assist");
  assert.deepEqual(CHOICES.calm, ["immune", "indifferent"]);
  const text = JSON.stringify(readEntry("spells", def));
  assert.match(text, /what a creature that fails the save gets/);
  assert.match(text, /Indifferent/);
  // `ifChoice` with a calm value needs a calm choice.
  const bad = { ...def, choice: { of: "resize" } };
  assert.ok(lintEntry("spells", bad, { strict: false }).length);
});

test("a cast with no choice, or another kind's value, is refused and changes nothing", () => {
  const s = field();
  spawn(s, "bandit", 6, 0, -40);
  fight(s);
  const before = JSON.stringify(s);
  for (const choice of [undefined, "enlarge"]) {
    const r = apply(s, { type: "cast", actor: "wizard", spell: "calm-emotions", hex: { q: 6, r: 0 }, ...(choice ? { choice } : {}) }, DM);
    assert.ok(!r.ok);
    assert.match(r.error, /immune or indifferent/);
  }
  assert.equal(JSON.stringify(s), before);
});

test("immune: a Humanoid that fails is immune to Charmed and Frightened; a non-Humanoid and a Humanoid that succeeds are untouched", () => {
  const s = field();
  const bad = spawn(s, "bandit", 6, 0, -40), good = spawn(s, "guard", 6, 1, 40), wolf = spawn(s, "dire-wolf", 7, 0, -40);
  fight(s);
  const r = cast(s, "immune");
  const sv = saves(r);
  assert.deepEqual(sv.map((x) => x.id).sort(), [bad.id, good.id].sort(), "only the Humanoids save");
  assert.ok(!r.events.some((x) => x.type === "manual" && !x.partial), "nothing of option (a) is handed to the DM");
  assert.ok(immuneTo(s, bad, "frightened") && immuneTo(s, bad, "charmed"));
  for (const e of [good, wolf]) assert.ok(!immuneTo(s, e, "frightened") && !immuneTo(s, e, "charmed"));
  // A later Frightened is refused (the DM) or not put on (the engine).
  const d = apply(s, { type: "condition", actor: bad.id, condition: "frightened" }, DM);
  assert.ok(!d.ok);
  const ev = [];
  condition(s, bad, "charmed", ev);
  assert.ok(!bad.cond?.charmed);
  // The wolf can still be frightened.
  ok(apply(s, { type: "condition", actor: wolf.id, condition: "frightened" }, DM));
  // Ending Concentration ends it all.
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: s.effects.find((fx) => fx.spell === "calm-emotions").id }, DM));
  assert.ok(!immuneTo(s, bad, "frightened") && !immuneTo(s, bad, "charmed"));
  ok(apply(s, { type: "condition", actor: bad.id, condition: "frightened" }, DM));
});

test("immune: a Frightened the creature already has is suppressed, not removed, and holds again when the spell ends", () => {
  const s = field();
  const bad = spawn(s, "bandit", 6, 0, -40);
  ok(apply(s, { type: "condition", actor: bad.id, condition: "frightened" }, DM));
  const held = structuredClone(bad.cond.frightened);
  fight(s);
  cast(s, "immune");
  assert.ok(bad.cond.frightened, "the condition stays on the record while it is suppressed");
  assert.ok(immuneTo(s, bad, "frightened"));
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: s.effects.find((fx) => fx.spell === "calm-emotions").id }, DM));
  assert.deepEqual(bad.cond.frightened, held, "its own source still holds it");
  assert.ok(!immuneTo(s, bad, "frightened"));
});

test("indifferent: no immunity; the DM alone is told, by name, of each Humanoid that failed", () => {
  const s = field();
  const bad = spawn(s, "bandit", 6, 0, -40), good = spawn(s, "guard", 6, 1, 40), wolf = spawn(s, "dire-wolf", 7, 0, -40);
  fight(s);
  const r = cast(s, "indifferent");
  assert.ok(!immuneTo(s, bad, "frightened") && !immuneTo(s, bad, "charmed"));
  const lines = r.events.filter((x) => x.type === "manual" && /Indifferent/.test(x.text));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].partial, true, "for the DM only");
  assert.ok(lines[0].text.endsWith(`(${bad.name})`));
  assert.ok(!lines.some((x) => x.text.includes(`(${good.name})`) && good.name !== bad.name) && !lines.some((x) => x.text.includes(wolf.name)));
});
