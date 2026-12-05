// Six SRD 5.2.1 magic items (#1344): Periapt of Wound Closure, Necklace of Adaptation, Wand of Web, Adamantine
// Armor, Potion of Water Breathing and Potion of Climbing. Each at the tier the closed vocabulary allows: the
// Necklace's Advantage against Poisoned is the engine's, its breathing the DM's; the Wand casts Web through the
// cast path at DC 13; the rest are handed to the DM (no hook for Death Saving Throw floors, Hit Point Dice, cancelled
// Critical Hits, or a timed modifier from a potion).
import { typed } from "./fixtures/typed.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (items) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], ...(items ? { items } : {}) });
const wizard = (items) => ({ name: "Tavin", class: "wizard", level: 5, subclass: "evoker", abilities: { ...A, int: 16, str: 8 }, skills: ["arcana", "history"],
  weapons: ["dagger"], spells: ["fire-bolt"], ...(items ? { items } : {}) });
const NEW = ["periapt-of-wound-closure", "necklace-of-adaptation", "wand-of-web", "adamantine-armor", "potion-of-water-breathing", "potion-of-climbing"];

// A table with the sheet's character as "hero" (Pat's) and the goblin m1 three hexes away.
function field(sheet, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["m1", "rogue"].includes(id)) delete s.entities[id];
  typed(s, "rogue");
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  return s;
}
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "hero"); };

test("the six items: in the pack, linted, checked, at their tiers, with the SRD's numbers", () => {
  const I = CONTENT.items;
  for (const id of NEW) assert.ok(PACKS[0].items.some((x) => x.id === id) && I[id]?.checked, id);
  assert.deepEqual(lintPack(PACKS[0]), []);
  assert.deepEqual(NEW.map((id) => [I[id].category, I[id].rarity, I[id].tier]), [
    ["wondrous", "uncommon", "manual"], ["wondrous", "uncommon", "assist"], ["wand", "uncommon", "assist"],
    ["armor", "uncommon", "manual"], ["potion", "uncommon", "manual"], ["potion", "common", "manual"]]);
  assert.deepEqual(NEW.map((id) => I[id].attune ?? null), [true, true, { spellcaster: true }, null, null, null]);
  // Wand of Web: 7 charges, 1d6 + 1 at dawn, 1 a cast of Web at save DC 13.
  assert.deepEqual(I["wand-of-web"].charges, { max: 7, regain: "1d6+1" });
  assert.deepEqual(I["wand-of-web"].activate, [{ time: "action", spell: "web", cost: 1, dc: 13 }]);
  // Adamantine Armor: any Medium or Heavy armour but Hide.
  const suits = CONTENT.armour ? Object.values(CONTENT.armour) : PACKS[0].armour;
  const want = suits.filter((a) => ["medium", "heavy"].includes(a.category) && a.id !== "hide-armor").map((a) => a.id).sort();
  assert.deepEqual([...I["adamantine-armor"].base.armour].sort(), want);
  // Both potions are drunk as a Bonus Action and used up.
  for (const id of ["potion-of-water-breathing", "potion-of-climbing"]) assert.deepEqual([I[id].activate[0].time, I[id].activate[0].consumed], ["bonus", true], id);
});

test("Necklace of Adaptation: worn and attuned, Advantage on saves against Poisoned, and only those", () => {
  const s = field(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true, attuned: true }]));
  const e = s.entities.hero;
  assert.ok(modifiers(s, e, "save", { target: e, conditions: ["poisoned"] }, "").advantage.length > 0, "against Poisoned");
  assert.equal(modifiers(s, e, "save", { target: e, conditions: ["charmed"] }, "").advantage.length, 0, "not against Charmed");
  const t = field(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true }]));
  assert.equal(modifiers(t, t.entities.hero, "save", { target: t.entities.hero, conditions: ["poisoned"] }, "").advantage.length, 0, "not attuned: nothing");
});

test("Wand of Web: a spellcaster attunes; Web from it at DC 13 (not the wizard's 14), a charge and no slot", () => {
  assert.match(validate(fighter([{ id: "w", item: "wand-of-web", attuned: true }])).join("\n"), /Only a spellcaster can attune to Wand of Web/);
  assert.equal(validate(wizard([{ id: "w", item: "wand-of-web", equipped: true, attuned: true }])).join("\n"), "");
  const s = field(wizard([{ id: "w", item: "wand-of-web", equipped: true }]));
  fight(s);
  no(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT), /must be attuned/);
  s.entities.hero.sheet.items[0].attuned = true;
  const slots = structuredClone(s.entities.hero.slots);
  const r = ok(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT));
  const it = r.events.find((x) => x.type === "item"), c = r.events.find((x) => x.type === "cast");
  assert.deepEqual([it.charges, it.max, it.use], [6, 7, "Cast Web"]);
  assert.deepEqual([c.spell, c.item, c.slot], ["web", "Wand of Web", undefined]);
  assert.ok(r.events.find((x) => x.type === "effectStart").targets.includes("m1"), "the goblin is in the web");
  assert.deepEqual(s.entities.hero.slots, slots, "no slot spent");
  assert.equal(s.encounter.budget.action, 0, "an action");
  // The goblin starts its turn in the webs: a Dexterity save at the wand's DC 13, not the wizard's own 14.
  let save = null;
  for (let i = 0; i < 6 && !save; i++) save = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events.find((x) => x.type === "save" && x.id === "m1");
  assert.ok(save, "the goblin saves at the start of its turn");
  assert.equal(save.dc, 13);
});

test("the manual ones: a potion is drunk and gone, its effect handed to the DM; the periapt and the armour have nothing to use", () => {
  const s = field(fighter([{ id: "p", item: "potion-of-climbing" }, { id: "b", item: "potion-of-water-breathing" },
    { id: "w", item: "periapt-of-wound-closure", equipped: true, attuned: true }, { id: "a", item: "adamantine-armor", base: "chain-mail", equipped: true }]));
  const climb = s.entities.hero.speed?.climb;
  const r = ok(apply(s, { type: "use", actor: "hero", item: "p" }, PAT));
  assert.deepEqual(r.events.slice(0, 2).map((x) => x.type), ["item", "gear"]);
  assert.equal(r.events[0].use, "Drink");
  assert.ok(r.events.some((x) => x.type === "manual" && /Climb Speed/.test(x.text)), "the DM gives the Climb Speed");
  assert.equal(s.entities.hero.speed?.climb, climb, "the engine does not pretend to give it");
  const b = ok(apply(s, { type: "use", actor: "hero", item: "b" }, PAT));
  assert.ok(b.events.some((x) => x.type === "manual" && /breathe underwater for 24 hours/.test(x.text)));
  assert.deepEqual(s.entities.hero.sheet.items.map((x) => x.id), ["w", "a"], "both potions are gone");
  no(apply(s, { type: "use", actor: "hero", item: "w" }, PAT), /nothing to use/);
  no(apply(s, { type: "use", actor: "hero", item: "a" }, PAT), /nothing to use/);
  // The armour is still its suit: Chain Mail's 16 (with Defense's +1).
  assert.equal(derive(s.entities.hero.sheet).record.ac, 17);
});
