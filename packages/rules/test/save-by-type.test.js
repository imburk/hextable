// #1072: a save that depends on the target's creature type (`types` on a `save` step): Shatter's Construct has Disadvantage, Blight's Plant
// automatically fails, Flesh to Stone's Construct automatically succeeds. Built to docs/specs/rules-expansion.md, "Build notes: a save by creature type".
import assert from "node:assert/strict";
import { test } from "node:test";
import { MONSTERS, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, creatureType, current } from "../src/engine.js";
import { takeForm } from "../src/forms.js";
import { newGame } from "../src/scenario.js";
import { loadPack } from "../src/content/registry.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("shatter", "blight", "flesh-to-stone");
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 400; return e; };
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "wizard"); };
const saves = (r) => r.events.filter((x) => x.type === "save");
const manuals = (r) => r.events.filter((x) => x.type === "manual").map((x) => x.text);

test("Shatter: a Construct has Disadvantage on the save; a Beast, a Humanoid and a Plant do not", () => {
  const s = field();
  const armour = spawn(s, "animated-armor", 6, 0), shrub = spawn(s, "awakened-shrub", 6, 1), wolf = spawn(s, "dire-wolf", 7, 0);
  fight(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q: 6, r: 0 } }, DM));
  const by = (e) => saves(r).find((x) => x.id === e.id);
  assert.equal(by(armour).mode, "dis");
  assert.equal(by(shrub).mode ?? "normal", "normal");
  assert.equal(by(wolf).mode ?? "normal", "normal");
  assert.equal(by(armour).roll === 0, false, "the save is still rolled");
  assert.equal(SPELLS.shatter.def.tier, "assist");
});

test("Blight: a Plant creature automatically fails the save and takes full damage; others roll", () => {
  const s = field();
  const shrub = spawn(s, "awakened-shrub", 3, 0), armour = spawn(s, "animated-armor", 3, 1);
  fight(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "blight", slot: 4, targets: [shrub.id], target: shrub.id }, DM));
  const sv = saves(r);
  assert.equal(sv.length, 1);
  assert.deepEqual([sv[0].id, sv[0].success, sv[0].auto, sv[0].roll], [shrub.id, false, "plant", 0]);
  assert.ok(shrub.hp < shrub.maxHp, "it took the damage");
  const s2 = field(), armour2 = spawn(s2, "animated-armor", 3, 1);
  fight(s2);
  const r2 = ok(apply(s2, { type: "cast", actor: "wizard", spell: "blight", slot: 4, targets: [armour2.id], target: armour2.id }, DM));
  assert.equal(saves(r2)[0].auto, undefined);
  assert.ok(saves(r2)[0].roll >= 1, "a Construct rolls");
});

test("Flesh to Stone: a Construct automatically succeeds and is not restrained", () => {
  const s = field();
  const armour = spawn(s, "animated-armor", 3, 0);
  fight(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "flesh-to-stone", slot: 6, targets: [armour.id], target: armour.id }, DM));
  assert.deepEqual([saves(r)[0].success, saves(r)[0].auto], [true, "construct"]);
  assert.ok(!(armour.conditions ?? []).some((c) => (c.id ?? c) === "restrained"));
});

test("a creature in a form keeps its type: a character in Wolf form is a Humanoid, a Construct in Wolf form is still a Construct", () => {
  const s = field();
  const armour = spawn(s, "animated-armor", 6, 0);
  const wizard = s.entities.rogue;
  wizard.pos = { q: 7, r: 1, z: 0 };
  takeForm(wizard, "dire-wolf", "Dire Wolf", MONSTERS["dire-wolf"], [], "fx-test", { whole: true });
  takeForm(armour, "dire-wolf", "Dire Wolf", MONSTERS["dire-wolf"], [], "fx-test2", { whole: true });
  assert.equal(creatureType(wizard), "humanoid");
  assert.equal(creatureType(armour), "construct");
  fight(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q: 6, r: 0 } }, DM));
  const by = (e) => saves(r).find((x) => x.id === e.id);
  assert.equal(by(armour)?.mode, "dis");
  assert.equal(by(wizard)?.mode ?? "normal", "normal");
});

test("a target with no creature type the engine knows is handed to the DM", () => {
  const s = field();
  const odd = spawn(s, "animated-armor", 6, 0);
  delete odd.tpl; delete odd.type;
  fight(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q: 6, r: 0 } }, DM));
  assert.ok(manuals(r).some((t) => /no creature type the engine knows/.test(t)), JSON.stringify(manuals(r)));
});

test("the linter: `types` is an object of creature types and the four ways", () => {
  const base = SPELLS.shatter.def;
  const withTypes = (types) => ({ ...base, id: "hb-shatter", effects: [{ ...base.effects[0], types }] });
  assert.deepEqual(lint(withTypes({ construct: "disadvantage", plant: "fail", undead: "succeed", fey: "advantage" })), []);
  assert.match(lint(withTypes({ robot: "fail" })).join(), /unknown creature type "robot"/);
  assert.match(lint(withTypes({ construct: "doom" })).join(), /types.construct. is "advantage", "disadvantage", "fail", "succeed"/);
  assert.match(lint(withTypes({})).join(), /object of creature types/);
  assert.match(lint(withTypes(["construct"])).join(), /object of creature types/);
});

test("a homebrew spell that uses it loads", () => {
  const def = { ...structuredClone(SPELLS.blight.def), id: "hb-t-wither", name: "Wither", source: "homebrew:t", checked: false, effects: [{ save: "con", half: true, types: { plant: "fail", construct: "succeed" }, onFail: [{ damage: "2d8", type: "necrotic" }] }] };
  delete def.higher;
  const r = loadPack({ format: "hextable-pack", v: 1, pack: { id: "t", name: "T", version: 1, license: "CC0", attribution: "Test." }, spells: [def] });
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  const bad = loadPack({ format: "hextable-pack", v: 1, pack: { id: "t", name: "T", version: 1, license: "CC0", attribution: "Test." }, spells: [{ ...def, effects: [{ ...def.effects[0], types: { plant: "explode" } }] }] });
  assert.equal(bad.ok, false);
});

test("the reader says it in words", () => {
  const said = JSON.stringify(readEntry("spell", SPELLS.shatter.def, {}));
  assert.match(said, /A Construct has Disadvantage on the save/);
  assert.match(JSON.stringify(readEntry("spell", SPELLS.blight.def, {})), /A Plant automatically fails the save/);
  assert.match(JSON.stringify(readEntry("spell", SPELLS["flesh-to-stone"].def, {})), /A Construct automatically succeeds on the save/);
});
