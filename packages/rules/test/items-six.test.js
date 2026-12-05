// Six more SRD 5.2.1 magic items (#1344): Periapt of Wound Closure, Necklace of Adaptation, Wand of Web, Adamantine Armor, Potion of Water
// Breathing and Potion of Climbing. What the SRD prints for each, the tier each is honestly at and why (the linter refuses what would make it
// better), and each one worn or used through `apply()`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, itemUsesFor, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };
const srd = PACKS[0], I = CONTENT.items;
const SIX = ["periapt-of-wound-closure", "necklace-of-adaptation", "wand-of-web", "adamantine-armor", "potion-of-water-breathing", "potion-of-climbing"];
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (items, more = {}) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], ...(items ? { items } : {}), ...more });
const wizard = (items) => ({ name: "Tavin", class: "wizard", level: 5, subclass: "evoker", abilities: { ...A, int: 16, str: 8 }, skills: ["arcana", "history"],
  weapons: ["dagger"], spells: ["fire-bolt"], ...(items ? { items } : {}) });
const rec = (sheet) => derive(sheet).record;
const problems = (sheet) => validate(sheet).join("\n");

// A table with the sheet's character as "hero" (Pat's), the rogue beside it and the goblin m1 three hexes away.
function field(sheet, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["m1", "rogue"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(rec(sheet), { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -1, r: 0 } }, DM));
  return s;
}
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "hero"); };
// The pack with one item changed: what the linter says of it.
const lintWith = (id, change) => lintPack({ ...srd, items: srd.items.map((e) => (e.id === id ? change(structuredClone(e)) : e)) }).join("\n");

test("the six entries: what the SRD prints, checked, linted, each at its tier", () => {
  assert.deepEqual(lintPack(srd), []);
  assert.ok(SIX.every((id) => I[id].checked === true && I[id].source === "SRD 5.2.1"));
  assert.deepEqual(SIX.map((id) => [I[id].category, I[id].rarity, I[id].attune ?? false, I[id].wear, I[id].tier]), [
    ["wondrous", "uncommon", true, "neck", "manual"],
    ["wondrous", "uncommon", true, "neck", "assist"],
    ["wand", "uncommon", { spellcaster: true }, "weapon", "assist"],
    ["armor", "uncommon", false, "armour", "manual"],
    ["potion", "uncommon", false, "carried", "manual"],
    ["potion", "common", false, "carried", "manual"],
  ]);
  // Wand of Web: 7 charges, 1d6 + 1 back at dawn, 1 charge casts Web at save DC 13.
  assert.deepEqual(I["wand-of-web"].charges, { max: 7, regain: "1d6+1" });
  assert.deepEqual(I["wand-of-web"].activate, [{ time: "action", spell: "web", dc: 13, cost: 1 }]);
  // Adamantine Armor: any Medium or Heavy armor except Hide Armor.
  const suits = srd.armour.filter((a) => ["medium", "heavy"].includes(a.category) && a.id !== "hide-armor").map((a) => a.id);
  assert.equal(suits.length, 8);
  assert.deepEqual([...I["adamantine-armor"].base.armour].sort(), [...suits].sort());
  // The potions: a Bonus Action, gone once drunk; their numbers are in the words the DM is handed.
  for (const id of ["potion-of-water-breathing", "potion-of-climbing"]) assert.deepEqual([I[id].activate.length, I[id].activate[0].time, I[id].activate[0].consumed], [1, "bonus", true]);
  assert.match(I["potion-of-water-breathing"].activate[0].effects[0].manual, /breathe underwater for 24 hours/);
  assert.match(I["potion-of-climbing"].activate[0].effects[0].manual, /1 hour.*Climb Speed equal to its Speed.*Advantage on Strength \(Athletics\) checks to climb/);
  assert.match(I["periapt-of-wound-closure"].text, /9 or lower.*to a 10.*Hit Point Die.*twice/);
  assert.match(I["necklace-of-adaptation"].text, /Poisoned.*breathe normally in any environment/);
  assert.match(I["adamantine-armor"].text, /Critical Hit against you is a normal hit/);
});

test("why the tiers are what they are: the vocabulary refuses what would apply the rest", () => {
  // A pendant cannot floor a Death Saving Throw (`floor` is for checks), and nothing doubles a Hit Point Die.
  assert.match(lintWith("periapt-of-wound-closure", (e) => ({ ...e, tier: "assist", grants: { modifiers: [{ on: "save.death", op: "floor", value: 10 }] } })), /`floor` is on check/);
  assert.match(lintWith("periapt-of-wound-closure", (e) => ({ ...e, tier: "auto" })), /marked auto but gives nothing/);
  // Breathing water is a lasting effect's modifier step, not something worn.
  assert.match(lintWith("necklace-of-adaptation", (e) => ({ ...e, grants: { modifiers: [...e.grants.modifiers, { on: "breath", op: "immune" }] } })), /a modifier on breath is a modifier step/);
  // Nothing turns a Critical Hit into a normal hit: `crit` makes one.
  assert.equal(I["adamantine-armor"].grants, undefined);
  // A potion's steps have no duration to hang an hour on: a use that is only manual steps is not auto.
  assert.match(lintWith("potion-of-climbing", (e) => ({ ...e, tier: "auto" })), /marked auto but gives nothing/);
  assert.match(lintWith("potion-of-water-breathing", (e) => ({ ...e, tier: "auto" })), /marked auto but gives nothing/);
});

test("Necklace of Adaptation: Advantage on saves against Poisoned once worn and attuned, and on no other save", () => {
  const worn = field(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true, attuned: true }]));
  const e = worn.entities.hero;
  const about = (s, x, conditions) => modifiers(s, x, "save", { target: x, ability: "con", ...(conditions ? { conditions } : {}) }, "").advantage;      // as `savingThrow` asks, with what the save is about
  assert.equal(about(worn, e, ["poisoned"]).length, 1, "a save to avoid or end Poisoned");
  assert.equal(about(worn, e, ["frightened"]).length, 0, "not another condition");
  assert.equal(about(worn, e, undefined).length, 0, "not a save about no condition");
  const loose = field(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true }]));
  assert.equal(about(loose, loose.entities.hero, ["poisoned"]).length, 0, "not before Attunement");
  assert.equal(problems(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true, attuned: true }])), "");
});

test("Periapt of Wound Closure and Adamantine Armor: worn, with nothing the engine adds", () => {
  const plain = rec(fighter(null, { armour: "plate-armor" }));
  const sheet = fighter([{ id: "p", item: "periapt-of-wound-closure", equipped: true, attuned: true }, { id: "a", item: "adamantine-armor", base: "plate-armor", equipped: true }]);
  assert.equal(problems(sheet), "");
  const r = rec(sheet);
  assert.equal(r.ac, plain.ac, "Adamantine Plate has Plate Armor's Armor Class");
  assert.match(problems(fighter([{ id: "a", item: "adamantine-armor", base: "hide-armor", equipped: true }])), /Adamantine Armor can't be made from "hide-armor"/);
  assert.match(problems(fighter([{ id: "a", item: "adamantine-armor", base: "leather-armor", equipped: true }])), /Adamantine Armor can't be made from "leather-armor"/);
  assert.match(problems(fighter([{ id: "a", item: "adamantine-armor", equipped: true }])), /Choose what Adamantine Armor is/);
  // Neither has a use: their magic is while worn, and the DM's.
  const s = field(sheet);
  assert.deepEqual(itemUsesFor(s, s.entities.hero), []);
  no(apply(s, { type: "use", actor: "hero", item: "p" }, PAT), /has nothing to use; its magic works while it is worn/);
});

test("Wand of Web: a spellcaster's; held and attuned, a charge casts Web at save DC 13 through the cast path", () => {
  assert.match(problems(fighter([{ id: "w", item: "wand-of-web", equipped: true, attuned: true }])), /Only a spellcaster can attune to Wand of Web/);
  const loose = field(wizard([{ id: "w", item: "wand-of-web", equipped: true }]));
  no(apply(loose, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT), /must be attuned to Wand of Web/);
  const s = field(wizard([{ id: "w", item: "wand-of-web", equipped: true, attuned: true }]));
  s.entities.m1.hp = s.entities.m1.maxHp = 200;
  fight(s);
  const r = ok(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT));
  const it = r.events.find((e) => e.type === "item"), c = r.events.find((e) => e.type === "cast");
  assert.deepEqual([it.charges, it.max, it.use], [6, 7, "Cast Web"]);
  assert.deepEqual([c.spell, c.item, c.slot], ["web", "Wand of Web", undefined]);
  assert.equal(s.entities.hero.sheet.items[0].charges, 6);
  assert.deepEqual(s.entities.hero.slots, s.entities.hero.slotsMax, "no slot spent");
  assert.equal(s.encounter.budget.action, 0, "Web's casting time, an action");
  assert.ok(s.effects.some((fx) => fx.spell === "web" && fx.source === "hero"), "the webs last, held by the wand's user");
  // The goblin starts its turn in the webs: a Dexterity save against the wand's DC, not its user's own (14).
  const saves = [];
  for (let i = 0; i < 20 && !saves.length; i++) saves.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events.filter((e) => e.type === "save" && e.id === "m1"));
  assert.equal(saves.length, 1);
  assert.deepEqual([saves[0].abil, saves[0].dc], ["dex", 13]);
});

test("the potions: a Bonus Action, drunk or given to a creature in reach, gone, and their effect handed to the DM", () => {
  const s = field(fighter([{ id: "c", item: "potion-of-climbing" }, { id: "b", item: "potion-of-water-breathing" }]));
  fight(s);
  const climb = ok(apply(s, { type: "use", actor: "hero", item: "c" }, PAT));
  assert.deepEqual([climb.events.find((e) => e.type === "item").use, climb.events.find((e) => e.type === "item").consumed], ["Drink", true]);
  assert.match(climb.events.find((e) => e.type === "manual").text, /Climb Speed equal to its Speed/);
  assert.equal(s.encounter.budget.bonus, 0, "a Bonus Action");
  assert.equal(s.encounter.budget.action, 1);
  assert.deepEqual(s.entities.hero.sheet.items.map((x) => x.id), ["b"], "the potion is gone");
  assert.equal(s.entities.hero.speeds?.climb, undefined, "the engine lends no Climb Speed: the DM's");
  no(apply(s, { type: "use", actor: "hero", item: "b", target: "rogue" }, PAT), /Bonus Action/i);
  // Out of a fight, given to the rogue beside the hero.
  const t = field(fighter([{ id: "b", item: "potion-of-water-breathing" }]));
  no(apply(t, { type: "use", actor: "hero", item: "b", target: "m1" }, PAT), /out of reach/);
  const given = ok(apply(t, { type: "use", actor: "hero", item: "b", target: "rogue" }, PAT));
  assert.equal(given.events.find((e) => e.type === "item").target, "rogue");
  assert.match(given.events.find((e) => e.type === "manual").text, /breathe underwater for 24 hours/);
  assert.equal(t.entities.hero.sheet.items, undefined, "the potion is gone");
  assert.ok(!(t.effects ?? []).length, "no lasting effect: the engine does not count the 24 hours");
});
