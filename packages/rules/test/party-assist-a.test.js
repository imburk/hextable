// #1058: Gust of Wind (the second save, at the end of a turn in the line), Insect Plague (Lightly Obscured, Difficult Terrain: now auto)
// and Foresight (Advantage on Initiative) played through apply(). Entangle, Wall of Fire and Conjure Celestial stay as they were.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { difficultAt, obscuredAt } from "../src/terrain.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -13, r: 0 } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 9: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 9: 1 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("gust-of-wind", "insect-plague", "foresight");
  return s;
}
const spawn = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));

test("entries: tiers after #1058", () => {
  assert.equal(SPELLS["insect-plague"].def.tier, "auto");
  assert.equal(SPELLS["gust-of-wind"].def.tier, "assist");
  assert.equal(SPELLS["foresight"].def.tier, "assist");
});

test("Gust of Wind: a creature that ends its turn in the line makes the same Strength save", () => {
  const s = field(), a = spawn(s, -9, 0), far = spawn(s, -9, 6);
  a.abil.str = 1; a.saveBonus = { ...(a.saveBonus ?? {}), str: -10 };
  fight(s); turnOf(s, "wizard");
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", hex: { q: -4, r: 0 } }, DM));
  assert.ok(cast.events.some((e) => e.type === "save" && e.id === a.id), "the cast saves for a creature in the line");
  assert.equal(cast.events.some((e) => e.type === "save" && e.id === far.id), false);
  // A creature now in the line ends its turn there: one more save.
  const b = spawn(s, -8, 0); b.abil.str = 1;
  turnOf(s, b.id);
  const end = ok(apply(s, { type: "endTurn", actor: b.id }, DM));
  assert.equal(end.events.filter((e) => e.type === "save" && e.id === b.id).length, 1, "ending a turn in the line");
  assert.equal(end.events.some((e) => e.type === "save" && e.id === far.id), false);
});

test("Insect Plague: the sphere is Difficult Terrain and Lightly Obscured, and only there", () => {
  const s = field(), a = spawn(s, 5, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "insect-plague", hex: { q: 5, r: 0 } }, DM));
  const at = (q, r) => ({ q, r, z: 0 });
  assert.equal(difficultAt(s, at(5, 0), a), true);
  assert.equal(obscuredAt(s, at(5, 0)), "light");
  assert.equal(difficultAt(s, at(5, 4), a), true, "20 feet out");
  assert.equal(difficultAt(s, at(5, 5), a), false, "25 feet out");
  assert.equal(obscuredAt(s, at(5, 5)), null);
});

test("Foresight: the target has Advantage on Initiative, others do not", () => {
  const s = field();
  const before = modifiers(s, s.entities.wizard, "initiative").advantage.length;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "foresight", target: "wizard" }, DM));
  assert.equal(before, 0);
  assert.ok(modifiers(s, s.entities.wizard, "initiative").advantage.length > 0, "Advantage on Initiative");
  const other = Object.values(s.entities).find((e) => e.id !== "wizard" && e.side === "party");
  if (other) assert.equal(modifiers(s, other, "initiative").advantage.length, 0);
});
