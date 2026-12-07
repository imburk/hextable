// DEBT T186 (3) (#1411): three catches around `aimArea` (engine/glyphs.js: the Explosive Rune and Symbol going off; engine/world.js `layLine`:
// a Line that goes with its caster) took a refusal as "no area here, the DM is told" by testing `err?.name !== 'RuleError'`. A RuleError's
// `name` is "Error", so every refusal was thrown on and the whole action (the step onto the glyph, the caster's walk) was refused. They test
// `instanceof RuleError` now (a DiceError still goes up): the area is skipped, the DM is handed it, and the action stands.
// Each test makes the stored area one `aimArea` refuses (a record that cannot be laid out, as a saved game or a hand-edited one can hold).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const manual = (r, re) => r.events.some((e) => e.type === "manual" && re.test(e.text));

// Open grass, the party only; the wizard at (0,0), the fighter three cells east.
function grass(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 3: 3, 7: 2 }, slotsMax: { 3: 3, 7: 2 }, level: 13 });
  s.entities.wizard.spells.push("glyph-of-warding", "symbol");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const glyphFx = (s, spell) => s.effects.find((x) => x.spell === spell && x.glyph);

test("an Explosive Rune whose Sphere cannot be laid out goes off for the DM to run: the step onto it stands", () => {
  const s = grass();
  ok(apply(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, cells: [{ q: 2, r: 0 }] }, DM));
  const fx = glyphFx(s, "glyph-of-warding");
  fx.glyph.area = { ...fx.glyph.area, count: 2 };          // a counted area with no cubes named: aimArea refuses it
  const hp = s.entities.fighter.hp;
  const r = apply(s, { type: "move", actor: "fighter", to: { q: 2, r: 0 } }, DM);
  assert.equal(r.ok, true, `the step is not refused: ${r.error}`);
  assert.deepEqual(s.entities.fighter.pos, { q: 2, r: 0, z: 0 });
  assert.ok(r.events.some((e) => e.type === "triggered"));
  assert.ok(manual(r, /could not lay out its Sphere/), "the DM is handed the rune");
  assert.equal(r.events.some((e) => e.type === "save"), false, "no one is made to save by a Sphere the engine did not lay out");
  assert.equal(s.entities.fighter.hp, hp);
  assert.equal(glyphFx(s, "glyph-of-warding"), undefined, "the spell ended, as a rune that goes off does");
});

test("a Symbol whose Sphere cannot be laid out goes off for the DM to run and ends: the step onto it stands", () => {
  const s = grass();
  s.entities.wizard.pos = { q: -7, r: 0, z: 0 };
  ok(apply(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "stunning", at: { q: -6, r: 0 } }, DM));
  const fx = glyphFx(s, "symbol");
  fx.glyph.area = { ...fx.glyph.area, count: 2 };
  const r = apply(s, { type: "move", actor: "fighter", to: { q: -6, r: 0 } }, DM);
  assert.equal(r.ok, true, `the step is not refused: ${r.error}`);
  assert.deepEqual(s.entities.fighter.pos, { q: -6, r: 0, z: 0 });
  assert.ok(r.events.some((e) => e.type === "triggered"));
  assert.ok(manual(r, /could not lay out its Sphere there\. The DM runs it: a stunning symbol/));
  assert.equal(effectsOf(s).some((x) => x.spell === "symbol"), false, "no zone was started; the effect ended");
  assert.equal(s.entities.fighter.conditions?.includes?.("stunned") ?? false, false);
});

// Gust of Wind's Line goes with its caster (#1189): laid out again from where the caster stands after each walk.
function field() {
  const tiles = {};
  for (let q = -14; q <= 20; q++) for (let r = -14; r <= 14; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
test("a Line that goes with its caster and cannot be laid out from the new place stays where it was for the DM: the walk stands", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && id !== "cleric") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 2: 6 }, slotsMax: { 2: 6 }, hp: 500, maxHp: 500 });
  Object.assign(s.entities.cleric, { pos: { q: -1, r: 1, z: 0 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("gust-of-wind");
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 9 } }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s, { type: "startEncounter", center: { q: 4, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  void g;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex: { q: 1, r: 0 } }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "gust-of-wind");
  const hexes = [...fx.zone.hexes], origin = structuredClone(fx.zone.origin);
  fx.line.dir = { q: 0, r: 0 };                             // no way to point: aimArea refuses ("Pick a direction")
  const r = apply(s, { type: "move", actor: "wizard", to: { q: 0, r: 3 } }, DM);
  assert.equal(r.ok, true, `the walk is not refused: ${r.error}`);
  assert.deepEqual(s.entities.wizard.pos, { q: 0, r: 3, z: 0 });
  assert.ok(manual(r, /the Line could not be laid out from .*'s new place/), "the DM lays it out by hand");
  const after = effectsOf(s).find((x) => x.spell === "gust-of-wind");
  assert.deepEqual(after.zone.hexes, hexes, "the zone stays where it was");
  assert.deepEqual(after.zone.origin, origin);
  assert.equal(after.line.stale, true);
  assert.equal(r.events.some((e) => e.type === "zoneMoved"), false);
});
