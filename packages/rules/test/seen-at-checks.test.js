// #1291: a check that refuses or helps a PLAYER on account of an object the party knows of judges it where the party knows it to be (where it was last seen), never where it really is:
// an object pushed out of view must not make a refusal, a Total Cover stop or a save tell where it went. Each test has a control (the object is where the party remembers it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const PL = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// ---- engine/world.js: Total Cover on a player's hitWall (the `placed` of `filling`) ----
// Open grass under los; a Wall of Stone down x = 20 feet; the fighter (the player's) at (0,0). A closed door fills the hex (1,0) on the line to the wall. It really stands there, in a region the party has not
// revealed (so it is out of view); the party remembers it either on the line at (2,0) (control) or at (1,3), off the line (it was pushed out of view).
function fieldWall(rememberedAt) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push("wall-of-stone");
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, DM));
  for (const [id, q, r] of [["wizard", 0, 3], ["fighter", 0, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.fighter.owner = "u1";
  Object.assign(s.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" });
  s.settings.sight = "los";
  s.map.objects.push({ id: "d1", def: "door-wooden", level: "ground", at: { q: 1, r: 0 }, state: "closed" });
  s.map.regions.push({ id: "dark", name: "Dark", level: "ground", hexes: ["1,0"], revealed: false });
  s.map.seen = { tiles: {}, objects: { d1: "closed" }, at: { d1: rememberedAt } };
  return s;
}
const hitWall = { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" };

test("hitWall: an object the party remembers off the line, really on it out of view, does not refuse a player's shot (nor stop it); where the party remembers it on the line, it refuses", () => {
  const control = fieldWall({ q: 2, r: 0 });
  const refused = apply(control, hitWall, PL);
  assert.ok(!refused.ok && /Another wall is in the way/.test(refused.error), "known on the line: refused");
  const s = fieldWall({ q: 1, r: 3 });
  const r = apply(s, hitWall, PL);
  assert.ok(r.ok, `refused (it would tell where the door really is): ${r.error}`);
  assert.ok(!r.events.some((e) => e.type === "note" && /stopped by something/.test(e.text)), "and not stopped by it either");
});

// ---- engine/resolve.js: `fixedNear`, what a creature can grab when Reverse Gravity lifts it ----
// The party remembers a statue at (-5,8), far from the target at (-6,0); it really stands at (-5,0), beside the target, out of view (a dark level under the light rule). The save to grab it, and its result, would tell.
function yard() {
  const tiles = {};
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], objects: [{ id: "o1", def: "statue", level: "g", at: { q: -5, r: 0 }, state: "standing" }] });
}
function gravity(rememberedAt) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -15, r: 0, z: 0 }, slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 500, maxHp: 500 });
  s.entities.wizard.abil.int = 1;
  s.entities.wizard.spells.push("reverse-gravity");
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { q: -6, r: 0, z: 0 }, hp: 5000, maxHp: 5000 });
  s.entities[id].abil.dex = 30;
  s.map.levels[0].light = "dark";
  s.settings.sight = "light";
  s.map.seen = { tiles: { g: [`${rememberedAt.q},${rememberedAt.r}`] }, objects: { o1: "standing" }, at: { o1: rememberedAt } };
  return { s, id };
}
const cast = (s) => apply(s, { type: "cast", actor: "wizard", spell: "reverse-gravity", hex: { q: 0, r: 0 }, slot: 7 }, DM);

test("reverse gravity: a statue the party remembers far away, really beside the target out of view, is not something it saves to grab; where the party remembers it, it is", () => {
  const c = gravity({ q: -5, r: 0 });
  const rc = ok(cast(c.s));
  assert.ok(rc.events.some((e) => e.type === "save" && e.id === c.id && e.success === true), "known beside it: a save, and it grabs");
  assert.equal(c.s.entities[c.id].pos.z, 0);
  const { s, id } = gravity({ q: -5, r: 8 });
  const r = ok(cast(s));
  assert.ok(!r.events.some((e) => e.type === "save" && e.id === id), "no save: the party knows of nothing beside it");
  assert.equal(s.entities[id].pos.z, 100, "it rises");
});
