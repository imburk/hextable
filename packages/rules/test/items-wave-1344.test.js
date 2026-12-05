// Six more SRD 5.2.1 magic items (#1344): Adamantine Armor, Necklace of Adaptation, Periapt of Wound Closure, Wand of Web,
// Potion of Water Breathing and Potion of Climbing: their numbers as the SRD gives them, the tier each honestly has, and
// the ones the engine applies (the Necklace's saves, the wand's Web) running.
import { typed } from "./fixtures/typed.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const wizard = (items) => ({ name: "Tavin", class: "wizard", level: 5, subclass: "evoker", abilities: { ...A, int: 16, str: 8 }, skills: ["arcana", "history"],
  weapons: ["dagger"], spells: ["fire-bolt"], items });
const fighter = (items) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], items });

function field(sheet) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["m1", "rogue"].includes(id)) delete s.entities[id];
  typed(s, "rogue");
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 4, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  return s;
}

test("the six entries lint, are checked, and carry the SRD's rarity, Attunement, charges and DC", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const I = CONTENT.items;
  const six = ["adamantine-armor", "necklace-of-adaptation", "periapt-of-wound-closure", "wand-of-web", "potion-of-water-breathing", "potion-of-climbing"];
  assert.ok(six.every((id) => I[id]?.checked && I[id].source === "SRD 5.2.1"));
  assert.deepEqual(six.map((id) => I[id].rarity), ["uncommon", "uncommon", "uncommon", "uncommon", "uncommon", "common"]);
  assert.deepEqual(six.map((id) => I[id].attune), [undefined, true, true, { spellcaster: true }, undefined, undefined]);
  assert.deepEqual(six.map((id) => I[id].tier), ["assist", "assist", "manual", "assist", "manual", "manual"]);
  assert.deepEqual(I["wand-of-web"].charges, { max: 7, regain: "1d6+1" });
  assert.deepEqual([I["wand-of-web"].activate[0].spell, I["wand-of-web"].activate[0].dc, I["wand-of-web"].activate[0].cost], ["web", 13, 1]);
  assert.ok(!I["adamantine-armor"].base.armour.includes("hide-armor") && !I["adamantine-armor"].base.armour.includes("leather-armor"), "Medium or Heavy, not Hide");
  assert.equal(I["adamantine-armor"].base.armour.length, 8);
});

test("Necklace of Adaptation: Advantage on saves against Poisoned while worn and attuned, and only those", () => {
  const s = field(fighter([{ id: "i1", item: "necklace-of-adaptation", equipped: true, attuned: true }]));
  const e = s.entities.hero;
  const poisoned = modifiers(s, e, "save", { target: e, conditions: ["poisoned"] }, "");
  assert.ok(poisoned.advantage.length > 0, "Advantage against Poisoned");
  assert.equal(modifiers(s, e, "save", { target: e }, "").advantage.length, 0, "none on a plain save");
  const bare = field(fighter([{ id: "i1", item: "necklace-of-adaptation", equipped: true }]));
  assert.equal(modifiers(bare, bare.entities.hero, "save", { target: bare.entities.hero, conditions: ["poisoned"] }, "").advantage.length, 0, "not attuned, no effect");
});

test("Adamantine Armor derives as the suit it is made from", () => {
  const sheet = fighter([{ id: "i1", item: "adamantine-armor", base: "chain-mail", equipped: true }]);
  const plain = derive({ ...sheet, items: undefined, armour: "chain-mail" }).record;
  assert.equal(derive({ ...sheet, armour: "chain-mail" }).record.ac, plain.ac, "no bonus to Armor Class");
});

test("Wand of Web: a charge, Web cast through the cast path; a Potion of Water Breathing is drunk and left to the DM", () => {
  const s = field(wizard([{ id: "w", item: "wand-of-web", equipped: true, attuned: true }]));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT));
  const it = r.events.find((e) => e.type === "item"), c = r.events.find((e) => e.type === "cast");
  assert.deepEqual([it.charges, it.max, c.spell, c.slot], [6, 7, "web", undefined]);
  assert.equal(s.entities.hero.slots[2], s.entities.hero.slotsMax[2], "no slot spent");

  for (const [item, re] of [["potion-of-water-breathing", /underwater for 24 hours/], ["potion-of-climbing", /Climb Speed/]]) {
    const p = field(fighter([{ id: "p", item }]));
    const d = ok(apply(p, { type: "use", actor: "hero", item: "p" }, PAT));
    assert.ok(d.events.some((e) => e.type === "manual" && re.test(e.text)), `${item}: the DM is told`);
    assert.equal(p.entities.hero.sheet.items?.length ?? 0, 0, "the potion is gone");
  }
});
