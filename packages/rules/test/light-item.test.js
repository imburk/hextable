// Light read from a Spell Scroll (#1550, T303 (3); #1560, T308): `use` refuses `object` with an item (features.js, 'Use an object or an item, not both'), because `object` is a map object's own use. The object a spell
// from an item is cast on is `cast: { object }`, forwarded to the cast as `cast { spell, object }` takes it, with the same checks. A Light scroll read with none lights the reader.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function yard() {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] }) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, hp: 500, maxHp: 500 });
  s.entities.wizard.sheet.items = [{ id: "sc", item: "spell-scroll", spell: "light" }];
  s.map.objects.push({ id: "c", def: "crate", level: "g", at: { q: 1, r: 0 }, state: "standing" });
  return s;
}
const wand = (s) => { s.entities.wizard.sheet.items.push({ id: "pot", item: "potion-of-healing" }); };
const lights = (s) => (s.effects ?? []).filter((fx) => fx.spell === "light");

test("the engine refuses `object` beside an item (`use` takes `object` for a map object's own use), and says where an item's object goes; a Light scroll with none lights its reader", () => {
  const s = yard();
  const r = apply(s, { type: "use", actor: "wizard", item: "sc", object: "c" }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /Use an object or an item, not both/);
  assert.match(r.error, /cast: \{ object \}/);
  assert.equal(lights(s).length, 0, "a refusal changes nothing");
  ok(apply(s, { type: "use", actor: "wizard", item: "sc" }, DM));
  assert.ok(s.entities.wizard.light, "no object: the reader carries the light");
  assert.equal(lights(s)[0]?.terrain?.object, undefined);
});

test("`cast: { object }` lights the object as `cast { spell, object }` does: the scroll is read, the object sheds the light, the reader carries none", () => {
  const s = yard();
  const r = ok(apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object: "c" } }, DM));
  assert.equal(lights(s).length, 1);
  assert.equal(lights(s)[0].terrain?.object, "c", "the light is on the crate");
  assert.ok(!s.entities.wizard.light, "not on the reader");
  assert.ok(!(s.entities.wizard.sheet.items ?? []).some((x) => x.id === "sc"), "the scroll is used up");
  assert.ok(r.events.some((e) => e.type === "item" && e.key === "sc"));
  // the same as a class's own cast of the spell
  const t = yard();
  t.entities.wizard.spells.push("light");
  ok(apply(t, { type: "cast", actor: "wizard", spell: "light", object: "c" }, DM));
  assert.deepEqual(lights(t)[0].terrain, lights(s)[0].terrain);
});

test("`cast: { object }` has the cast's checks: an object out of Touch and one that is not there are refused, and nothing is spent", () => {
  const s = yard();
  s.map.objects.push({ id: "far", def: "crate", level: "g", at: { q: 5, r: 0 }, state: "standing" });
  const before = JSON.stringify(s);
  for (const object of ["far", "nowhere"]) {
    const r = apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object } }, DM);
    assert.equal(r.ok, false, object);
    assert.equal(JSON.stringify(s), before, `a refusal changes nothing (${object})`);
  }
  assert.match(apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object: "far" } }, DM).error, /5 ft|away|reaches/);
});

test("`cast` is refused when it is not { object: id }, and for an item that casts no spell", () => {
  const s = yard();
  const before = JSON.stringify(s);
  for (const cast of ["c", ["c"], null, { object: 3 }, { object: "c", hex: { q: 1, r: 0 } }, { target: "wizard" }]) {
    const r = apply(s, { type: "use", actor: "wizard", item: "sc", cast }, DM);
    assert.equal(r.ok, false, JSON.stringify(cast));
    assert.match(r.error, /cast: \{ object \}|by its id/, JSON.stringify(cast));
  }
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
  wand(s);
  const before2 = JSON.stringify(s);   // with the potion added
  const r = apply(s, { type: "use", actor: "wizard", item: "pot", cast: { object: "c" } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /casts no spell/);
  assert.equal(JSON.stringify(s), before2);
  assert.equal(lights(s).length, 0);
  assert.equal(s.entities.wizard.sheet.items.some((x) => x.id === "sc"), true, "the scroll is kept");
});

test("`cast: {}` names no object: the reader carries the light", () => {
  const s = yard();
  ok(apply(s, { type: "use", actor: "wizard", item: "sc", cast: {} }, DM));
  assert.ok(s.entities.wizard.light);
  assert.equal(lights(s)[0]?.terrain?.object, undefined);
});

// #2010: the one who plays a creature lights and puts out a light its sheet carries (`setLight` with an `item` of content/lights.js); the DM keeps every power. Priced by the SRD: "Tinderbox" (lighting a Candle,
// Lamp, Lantern or Torch takes a Bonus Action), "Hooded Lantern" (a Bonus Action for the hood) and "Fuel" (burning Oil is put out as a Utilize action).
const PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const noReach = (r) => { assert.equal(r.ok, false); return r.error; };
function table(gear = ["Torch (PHB)", "Tinderbox"]) {
  const s = yard();
  const w = s.entities.wizard;
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  w.gear = gear;
  return s;
}
const lightOf = (s) => s.entities.wizard.light;

test("a player lights and puts out a torch his hero carries: free out of a fight, the same `light` event the DM's is", () => {
  const s = table();
  const r = ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT));
  assert.deepEqual(r.events, [{ type: "light", id: "wizard", bright: 20, dim: 20, item: "torch", name: "Torch" }]);
  assert.deepEqual(lightOf(s), { bright: 20, dim: 20, item: "torch" });
  const out = ok(apply(s, { type: "setLight", actor: "wizard", item: null }, PAT));
  assert.deepEqual(out.events, [{ type: "light", id: "wizard", bright: 0, dim: 0 }]);
  assert.equal(lightOf(s), undefined);
});

test("what the sheet carries: a torch by any of its names, a pack that holds one, nothing else", () => {
  for (const gear of [["Torch"], ["10 Torches"], ["Explorer's Pack"], ["Dungeoneer\u2019s Pack"]]) {
    const s = table(gear);
    assert.ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT).ok, gear[0]);
  }
  const s = table(["Rope", "Priest's Pack"]);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT)), /carries no torch/);
  ok(apply(s, { type: "setLight", actor: "wizard", item: "lamp" }, PAT));       // the Priest's Pack holds a Lamp
  assert.equal(lightOf(s).item, "lamp");
});

test("refusals change nothing: not his creature, no such item carried, custom radii, an unknown or missing item, one already lit", () => {
  const s = table();
  const before = JSON.stringify(s);
  assert.equal(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, SAM)), "Only the DM can hand out light.");
  assert.equal(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, { role: "player" })), "Only the DM can hand out light.");
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "lamp" }, PAT)), /carries no lamp/);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", light: { bright: 20, dim: 20 } }, PAT)), /Only the DM sets a light by its radii/);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch", light: { bright: 60, dim: 60 } }, PAT)), /Only the DM sets a light by its radii/);
  assert.equal(noReach(apply(s, { type: "setLight", actor: "wizard", item: "sun" }, PAT)), "Unknown light.");
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard" }, PAT)), /Name a light you carry/);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: null }, PAT)), /carries no light/);
  assert.equal(JSON.stringify(s), before, "nothing changed");
  ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT));
  const lit = JSON.stringify(s);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT)), /already carries that light/);
  assert.equal(JSON.stringify(s), lit);
  s.entities.wizard.gear.push("Lamp");
  const withLamp = JSON.stringify(s);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "lamp" }, PAT)), /already carries a light/);
  assert.equal(JSON.stringify(s), withLamp);
});

test("a light the DM set by radii, or one a spell made, is not the player's to put out; the DM keeps every power, with nothing carried and no cost", () => {
  const s = table(["Rope"]);
  ok(apply(s, { type: "setLight", actor: "wizard", light: { bright: 15, dim: 30 } }, DM));
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: null }, PAT)), /not one they carry/);
  assert.deepEqual(lightOf(s), { bright: 15, dim: 30 });
  ok(apply(s, { type: "setLight", actor: "wizard", item: null }, DM));
  ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, DM));       // gear holds no torch: the DM hands it out all the same
  ok(apply(s, { type: "setLight", actor: "wizard", item: "hooded-lantern-lowered" }, DM));
  assert.equal(lightOf(s).item, "hooded-lantern-lowered");
});

test("in a fight lighting takes a Bonus Action on the creature's own turn (SRD Tinderbox), and a refusal spends nothing", () => {
  const s = table();
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  const on = current(s);
  if (on !== "wizard") assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT)), /isn't Wren's turn|It isn't/);
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const bonus = s.encounter.budget.bonus, action = s.encounter.budget.action;
  ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT));
  assert.equal(s.encounter.budget.bonus, bonus - 1, "a Bonus Action");
  assert.equal(s.encounter.budget.action, action, "not the action");
  // Put out: a Torch has no price in the SRD.
  ok(apply(s, { type: "setLight", actor: "wizard", item: null }, PAT));
  assert.equal(s.encounter.budget.bonus, bonus - 1);
  assert.equal(s.encounter.budget.action, action);
  // No Bonus Action left: refused, nothing changes.
  const spent = JSON.stringify(s);
  assert.match(noReach(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT)), /already used a Bonus Action/);
  assert.equal(JSON.stringify(s), spent);
});

test("in a fight burning Oil is put out as a Utilize action; the hood of a lit Hooded Lantern is a Bonus Action; the DM pays nothing", () => {
  const s = table(["Lamp", "Hooded Lantern"]);
  ok(apply(s, { type: "setLight", actor: "wizard", item: "lamp" }, PAT));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const action = s.encounter.budget.action;
  ok(apply(s, { type: "setLight", actor: "wizard", item: null }, PAT));
  assert.equal(s.encounter.budget.action, action - 1, "the Utilize action");
  assert.equal(lightOf(s), undefined);
  const bonus = s.encounter.budget.bonus;
  ok(apply(s, { type: "setLight", actor: "wizard", item: "hooded-lantern" }, PAT));
  assert.equal(s.encounter.budget.bonus, bonus - 1);
  s.encounter.budget.bonus = 1;
  ok(apply(s, { type: "setLight", actor: "wizard", item: "hooded-lantern-lowered" }, PAT));       // lowering the hood
  assert.equal(s.encounter.budget.bonus, 0);
  assert.deepEqual(lightOf(s), { bright: 0, dim: 5, item: "hooded-lantern-lowered" });
  const before = { ...s.encounter.budget };
  ok(apply(s, { type: "setLight", actor: "wizard", item: null }, DM));
  assert.deepEqual(s.encounter.budget, before, "the DM pays nothing");
});

test("a hero who is down cannot light", () => {
  const s = table();
  s.entities.wizard.hp = 0; s.entities.wizard.cond = { unconscious: true };
  const before = JSON.stringify(s);
  assert.equal(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, PAT).ok, false);
  assert.equal(JSON.stringify(s), before);
});
