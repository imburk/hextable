// #1287 (DEBT T166): Flaming Sphere ignites what it "touches" (its own cell, not the cells round it), and Burning Hands / Fireball leave an object "worn or carried" alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, q, r, more = {}) => ({ id, def: "brazier", level: "g", at: { q, r }, state: "out", ...more });
function yard(objects, spell, slots) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots, slotsMax: slots, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push(spell);
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 5000, maxHp: 5000 });
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const st = (s, id) => s.map.objects.find((o) => o.id === id).state;

test("Flaming Sphere: an object in a cell beside the sphere is not touched, on the cast or after a roll; its own cell is", () => {
  const s = yard([obj("beside", 4, 0), obj("beside2", 9, 1), obj("own", 3, 0), obj("own2", 8, 0)], "flaming-sphere", { 2: 4 });
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 3, r: 0 } }, DM));
  assert.equal(st(s, "own"), "lit");
  assert.equal(st(s, "beside"), "out");
  for (let i = 0; i < 30; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "wizard") break; }
  ok(apply(s, { type: "moveZone", actor: "wizard", to: { q: 8, r: 0 } }, DM));
  assert.equal(st(s, "own2"), "lit");
  assert.equal(st(s, "beside2"), "out", "next to where it stopped, not touched");
});

test("Burning Hands: an object worn or carried is left alone, with no note; a loose one in the cone burns", () => {
  const s = yard([obj("worn", 1, 0, { held: true }), obj("loose", 2, 0)], "burning-hands", { 1: 4 });
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "burning-hands", slot: 1, hex: { q: 3, r: 0 } }, DM));
  assert.equal(st(s, "loose"), "lit");
  assert.equal(st(s, "worn"), "out");
  assert.ok(!r.events.some((e) => e.type === "manual" && /Brazier/.test(e.text)), "the engine can tell, so it says nothing");
});
