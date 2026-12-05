// #1340: Calm Emotions, from `manual` to `assist`. SRD 5.2.1: each Humanoid in a 20-foot-radius Sphere makes a Charisma save, and on a failure
// the caster picks one effect: Immunity to Charmed and Frightened (suppressing what it has), or Indifference. Built to docs/specs/rules-expansion.md,
// "Build notes: Calm Emotions". The choice is one for the whole cast (CHOICES.calm); Indifference is the DM's, told for each creature that failed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { immuneTo } from "../src/modifiers.js";
import { condition } from "../src/engine/rolls.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The valley's cleric at the middle of open grass; a bandit and a goblin-less crowd come from the tests.
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["cleric", "wizard"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  Object.assign(s.entities.cleric, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.cleric.spells.push("calm-emotions");
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("fear");
  return s;
}
const spawn = (s, monster, q, r, extra = {}) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; Object.assign(e, { hp: 400, maxHp: 400 }, extra); return e; };
const fails = { saveBonus: { cha: -100 } }, holds = { saveBonus: { cha: 100 } };
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); for (let i = 0; i < 40 && current(s) !== "cleric"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "cleric"); };
const calm = (s, choice, hex = { q: 5, r: 0 }) => ok(apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex, choice }, DM));
const saves = (r) => r.events.filter((x) => x.type === "save");
const live = (s) => s.effects.find((fx) => fx.spell === "calm-emotions");
const heldBy = (s, e) => (live(s)?.parts ?? []).filter((p) => p.target === e.id && !p.ended && p.modifier?.on === "condition").map((p) => p.modifier.scope.condition).sort();

test("the entry: assist, an area of Humanoids, a choice of the effect; the linter and the reader take it", () => {
  const d = SPELLS["calm-emotions"].def;
  assert.equal(d.tier, "assist");
  assert.deepEqual(d.target, { area: { shape: "sphere", size: 20, types: ["humanoid"] } });
  assert.deepEqual(d.choice, { of: "calm" });
  assert.deepEqual(lintEntry("spells", d, { strict: false }), []);
  const read = JSON.stringify(readEntry("spells", d));
  assert.match(read, /Immunity to Charmed and Frightened/);
  assert.match(read, /Indifference/);
  assert.ok(lintEntry("spells", { ...d, choice: undefined }, { strict: false }).length, "the steps need the choice they name");
  assert.ok(lintEntry("spells", { ...d, choice: { of: "resize" } }, { strict: false }).length, "and a choice of that kind");
});

test("Immunity: a Humanoid that fails is immune to Charmed and Frightened; a non-Humanoid in the area is untouched, a success changes nothing", () => {
  const s = field();
  const lose = spawn(s, "bandit", 5, 0, fails), win = spawn(s, "bandit", 6, 0, holds), wolf = spawn(s, "dire-wolf", 5, 1, fails);
  fight(s);
  const r = calm(s, "immunity");
  assert.deepEqual(saves(r).map((x) => x.id).sort(), [lose.id, win.id].sort(), "the wolf makes no save");
  assert.equal(saves(r).find((x) => x.id === lose.id).success, false);
  assert.equal(saves(r).find((x) => x.id === win.id).success, true);
  assert.deepEqual(heldBy(s, lose), ["charmed", "frightened"]);
  assert.deepEqual(heldBy(s, win), []);
  assert.deepEqual(heldBy(s, wolf), []);
  assert.ok(immuneTo(s, lose, "frightened") && immuneTo(s, lose, "charmed"));
  assert.ok(!immuneTo(s, win, "frightened") && !immuneTo(s, wolf, "frightened"));
  assert.ok(!r.events.some((x) => x.type === "manual" && !x.partial), "nothing is handed to the DM for the immunity");
  // A later Frightened is refused, by the DM's tool and by the engine's own way of giving it; a creature that saved can still be frightened.
  const bad = apply(s, { type: "condition", actor: lose.id, condition: "frightened" }, DM);
  assert.ok(!bad.ok); assert.match(bad.error, /immune to Frightened/);
  const ev = []; condition(s, lose, "charmed", ev);
  assert.ok(!lose.cond.charmed); assert.deepEqual(ev, [{ type: "note", id: lose.id, text: "Immune to Charmed" }]);
  ok(apply(s, { type: "condition", actor: win.id, condition: "frightened" }, DM));
  assert.ok(win.cond.frightened);
});

test("Immunity: a Frightened it already has is suppressed, kept, and counts again when the spell ends", () => {
  const s = field();
  const b = spawn(s, "bandit", 5, 0, fails);
  ok(apply(s, { type: "condition", actor: b.id, condition: "frightened" }, DM));
  ok(apply(s, { type: "condition", actor: b.id, condition: "charmed" }, DM));
  fight(s);
  calm(s, "immunity");
  assert.ok(b.cond.frightened && b.cond.charmed, "not taken off");
  assert.ok(immuneTo(s, b, "frightened"), "but it has no effect while the spell lasts");
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));      // Concentration ends: all of it
  assert.deepEqual(heldBy(s, b), []);
  assert.ok(!immuneTo(s, b, "frightened") && !immuneTo(s, b, "charmed"));
  assert.ok(b.cond.frightened && b.cond.charmed, "its own source still holds them");
});

test("Immunity: a Frightened from a spell that runs out first is gone with it; one that outlasts Calm Emotions stays", () => {
  const s = field();
  const b = spawn(s, "bandit", 1, 0, fails);
  fight(s);
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "fear", slot: 3, hex: { q: 1, r: 0 } }, DM));
  const fear = s.effects.find((fx) => fx.spell === "fear");
  assert.ok(fear && b.cond.frightened, "Fear frightened it");
  while (current(s) !== "cleric") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  calm(s, "immunity", { q: 1, r: 0 });
  assert.ok(b.cond.frightened && immuneTo(s, b, "frightened"), "suppressed, not taken off");
  ok(apply(s, { type: "endEffect", effect: fear.id }, DM));        // the source ends under the immunity
  assert.ok(!b.cond.frightened, "ends with its own source, as ever");
});

test("Indifference: nothing is put on a creature; the DM is told, for each that failed and by name, and the players are sent nothing", () => {
  const s = field();
  const a = spawn(s, "bandit", 5, 0, { ...fails, name: "Ghost" }), win = spawn(s, "bandit", 6, 0, { ...holds, name: "Stout" }), wolf = spawn(s, "dire-wolf", 5, 1, { ...fails, name: "Wolf" });
  const b = spawn(s, "bandit", 5, -1, { ...fails, name: "Sly" });
  fight(s);
  const r = calm(s, "indifference");
  assert.deepEqual(heldBy(s, a), []);
  assert.ok(!immuneTo(s, a, "frightened"));
  const notes = r.events.filter((x) => x.type === "manual" && !x.standing);      // the assist tier's own note (`standing`) is DM-only too
  assert.equal(notes.length, 2, JSON.stringify(notes));
  assert.deepEqual(notes.map((x) => x.text.match(/Calm Emotions: (\w+) failed/)[1]).sort(), ["Ghost", "Sly"]);
  assert.ok(notes.every((x) => x.partial === true), "DM only: a creature the party does not know of is named");
  assert.ok(!notes.some((x) => /Stout|Wolf/.test(x.text)));
  void win; void wolf; void b;
});

test("the choice is asked for, and a wrong one refused, before anything is spent", () => {
  const s = field();
  spawn(s, "bandit", 5, 0, fails);
  fight(s);
  const left = s.entities.cleric.slots[2];
  for (const choice of [undefined, "fear", "frightened"]) {
    const r = apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex: { q: 5, r: 0 }, choice }, DM);
    assert.ok(!r.ok, String(choice));
  }
  assert.equal(s.entities.cleric.slots[2], left);
  assert.equal(live(s), undefined);
});

test("both parts end with the spell (Concentration, Dispel Magic, the DM's endEffect), for every creature that failed", () => {
  const s = field();
  const a = spawn(s, "bandit", 5, 0, fails), c = spawn(s, "bandit", 6, 0, fails);
  fight(s);
  calm(s, "immunity");
  assert.deepEqual(heldBy(s, c), ["charmed", "frightened"]);
  assert.deepEqual(heldBy(s, a), ["charmed", "frightened"]);
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  assert.deepEqual(heldBy(s, a), []);
  assert.ok(!immuneTo(s, c, "charmed"));
  assert.equal(s.effects.find((fx) => fx.spell === "calm-emotions"), undefined);
});

test("Concentration: starting another concentration spell ends Calm Emotions, and the immunity with it", () => {
  const s = field();
  const a = spawn(s, "bandit", 5, 0, fails);
  fight(s);
  calm(s, "immunity");
  assert.ok(immuneTo(s, a, "frightened"));
  s.entities.cleric.spells.push("shield-of-faith");
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  while (current(s) !== "cleric") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));      // the next turn: one slot a turn
  ok(apply(s, { type: "cast", actor: "cleric", spell: "shield-of-faith", slot: 1, target: "cleric" }, DM));
  assert.equal(live(s), undefined, "Calm Emotions is over");
  assert.ok(!immuneTo(s, a, "frightened"));
});
