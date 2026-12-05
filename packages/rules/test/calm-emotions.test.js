// #1340: Calm Emotions is `assist`. The engine runs the 20-foot Sphere, its Humanoid filter (`target.area.types`), the Charisma saves and
// the Immunity to Charmed and Frightened (suppressing them); Indifference is the DM's, named creature by creature. The caster picks one effect for
// the whole cast (`choice: { of: 'calm' }`). Built to docs/specs/rules-expansion.md, "Build notes: Calm Emotions".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { immuneTo } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// `dc`: the caster's Wisdom, so that every save fails (30: DC 21 against a Charisma of 1) or every save succeeds (1: DC 6 against a Charisma of 30).
function field(wis = 30) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["cleric", "wizard"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: -4 } }, DM));      // out of the wizard's cone of Fear
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -1, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  for (const id of ["cleric", "wizard"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.cleric.abil.wis = wis;
  if (!s.entities.cleric.spells.includes("calm-emotions")) s.entities.cleric.spells.push("calm-emotions");
  s.entities.wizard.spells.push("fear");
  s.entities.wizard.abil.int = 30;
  return s;
}
const spawn = (s, monster, q, r, cha = 1) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.abil.cha = cha; e.abil.wis = 1; e.hp = e.maxHp = 300; return e; };
// A fight, and the turn of `id` (casting at a creature outside a fight would start one and spend the action).
const turnOf = (s, id) => {
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
};
const calm = (s, choice, q = 6, r = 0) => { turnOf(s, "cleric"); return ok(apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", hex: { q, r }, choice }, DM)); };
const fear = (s, q = 4) => { turnOf(s, "wizard"); return ok(apply(s, { type: "cast", actor: "wizard", spell: "fear", hex: { q, r: 0 } }, DM)); };
const fxOf = (s, name) => s.effects.find((x) => x.name === name && !x.ended);
const manuals = (r) => r.events.filter((x) => x.type === "manual" && !x.standing);      // not the spell's own description, said on every cast

test("Calm Emotions: the entry lints, is assist, and reads its choice", () => {
  const def = SPELLS["calm-emotions"].def;
  assert.deepEqual(lintEntry("spells", def, { strict: false }), []);
  assert.equal(def.tier, "assist");
  const text = readEntry("spells", def).lines.join(" ");
  assert.match(text, /Immunity to the Charmed and Frightened conditions/);
  assert.match(text, /part of the cast only if the caster chose Indifference/);
});

test("a choice outside the two effects is refused, and nothing changes", () => {
  const s = field();
  spawn(s, "bandit", 6, 0);
  turnOf(s, "cleric");
  const before = JSON.stringify(s);
  const r = apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", hex: { q: 6, r: 0 }, choice: "sleep" }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /immunity or indifference/);
  assert.equal(JSON.stringify(s), before);
});

test("Immunity: a Humanoid that fails is immune to Charmed and Frightened; a Beast in the Sphere is untouched", () => {
  const s = field();
  const bandit = spawn(s, "bandit", 4, 0), wolf = spawn(s, "wolf", 4, 1);
  const r = calm(s, "immunity", 4);
  const saves = r.events.filter((x) => x.type === "save");
  assert.deepEqual(saves.map((x) => x.id), [bandit.id], "only the Humanoid saves");
  assert.equal(saves[0].abil, "cha");
  assert.equal(saves[0].success, false);
  assert.ok(immuneTo(s, bandit, "charmed") && immuneTo(s, bandit, "frightened"));
  assert.ok(!immuneTo(s, wolf, "frightened"));
  assert.equal(fxOf(s, "Calm Emotions").parts.filter((p) => p.target === wolf.id).length, 0);
  assert.equal(manuals(r).filter((x) => x.partial).length, 0, "no Indifference note for an Immunity cast");
  // A later Frightened is refused while the spell lasts, and lands once it is over.
  const sf = fear(s);
  assert.ok(!bandit.cond.frightened, "immune");
  assert.ok(sf.events.some((x) => x.type === "note" && x.id === bandit.id && /Immune to Frightened/.test(x.text)));
});

test("Immunity suppresses a Frightened the creature has; it counts again when Calm Emotions ends, if Fear still lasts", () => {
  const s = field();
  const bandit = spawn(s, "bandit", 4, 0);
  fear(s);
  assert.ok(bandit.cond.frightened, "Fear frightened it");
  const r = calm(s, "immunity", 4);
  const note = manuals(r).find((x) => x.partial && /suppresses it/.test(x.text));
  assert.ok(note && note.text.includes(bandit.name), "the DM is told the Frightened is suppressed");
  assert.ok(bandit.cond.frightened, "the condition stays on, suppressed");
  // The spell ends (Concentration lost): the immunity goes, the Frightened Fear holds counts again.
  ok(apply(s, { type: "endEffect", effect: fxOf(s, "Calm Emotions").id }, DM));
  assert.ok(!fxOf(s, "Calm Emotions"));
  assert.ok(!immuneTo(s, bandit, "frightened"));
  assert.ok(bandit.cond.frightened, "Fear still holds it");
  assert.ok(fxOf(s, "Fear"), "Fear is untouched");
});

test("ending Calm Emotions ends every creature's immunity", () => {
  const s = field();
  const a = spawn(s, "bandit", 6, 0), b = spawn(s, "guard", 7, 0);
  calm(s, "immunity");
  assert.ok(immuneTo(s, a, "charmed") && immuneTo(s, b, "charmed"));
  ok(apply(s, { type: "endEffect", effect: fxOf(s, "Calm Emotions").id }, DM));
  assert.ok(!immuneTo(s, a, "charmed") && !immuneTo(s, b, "charmed") && !immuneTo(s, a, "frightened"));
  assert.ok(!s.entities.cleric.concentrating || s.entities.cleric.concentrating !== "calm-emotions");
});

test("a success changes nothing", () => {
  const s = field(1);
  const bandit = spawn(s, "bandit", 6, 0, 30);
  const r = calm(s, "immunity");
  assert.equal(r.events.find((x) => x.type === "save" && x.id === bandit.id).success, true);
  assert.ok(!immuneTo(s, bandit, "frightened"));
  assert.equal((fxOf(s, "Calm Emotions")?.parts ?? []).filter((p) => p.target === bandit.id).length, 0);
});

test("Indifference: no immunity; the DM is told, alone, of each creature that failed, by name", () => {
  const s = field();
  const a = spawn(s, "bandit", 6, 0), b = spawn(s, "guard", 7, 0);
  const r = calm(s, "indifference");
  assert.ok(!immuneTo(s, a, "frightened") && !immuneTo(s, b, "charmed"));
  const named = manuals(r).filter((x) => x.partial && /failed its save/.test(x.text));
  assert.equal(named.length, 2);
  assert.ok(named.some((x) => x.text.startsWith(`${a.name} failed`)) && named.some((x) => x.text.startsWith(`${b.name} failed`)));
  assert.ok(named.every((x) => /Indifferent/.test(x.text)));
});
