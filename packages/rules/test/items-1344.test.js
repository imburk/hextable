// SRD 5.2.1 magic items added in #1344: Periapt of Wound Closure, Necklace of Adaptation, Wand of Web, Adamantine Armor,
// Potion of Water Breathing, Potion of Climbing. They lint and load, at the tier the vocabulary allows, and the wand and a potion run.
import { typed } from "./fixtures/typed.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, dawnsBetween, itemUsesFor, makeEntity, scrollStats } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (items) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], ...(items ? { items } : {}) });
const wizard = (items, level = 5) => ({ name: "Tavin", class: "wizard", level, ...(level >= 3 ? { subclass: "evoker" } : {}), abilities: { ...A, int: 16, str: 8 }, skills: ["arcana", "history"],
  weapons: ["dagger"], spells: ["fire-bolt"], ...(items ? { items } : {}) });
const cleric = (items) => ({ name: "Mara", class: "cleric", level: 5, subclass: "life", abilities: { ...A, wis: 16, str: 10 }, skills: ["medicine", "religion"],
  choices: { "divine-order": "protector" }, weapons: [], ...(items ? { items } : {}) });

// A table with the sheet's character as "hero" (Pat's), the rogue two hexes away and the goblin m1 beside the hero.
function field(sheet, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["m1", "rogue"].includes(id)) delete s.entities[id];
  typed(s, "rogue");                                         // the rogue stays a hand-typed character (no sheet), for the tests of what that cannot do
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -1, r: 0 } }, DM));
  return s;
}

const I = CONTENT.items;
test("the six items load, lint, and sit at their honest tier", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const rows = ["periapt-of-wound-closure", "necklace-of-adaptation", "wand-of-web", "adamantine-armor", "potion-of-water-breathing", "potion-of-climbing"].map((id) => [id, I[id]?.tier, I[id]?.rarity, I[id]?.checked]);
  assert.deepEqual(rows, [["periapt-of-wound-closure", "assist", "uncommon", true], ["necklace-of-adaptation", "assist", "uncommon", true], ["wand-of-web", "assist", "uncommon", true],
    ["adamantine-armor", "assist", "uncommon", true], ["potion-of-water-breathing", "manual", "uncommon", true], ["potion-of-climbing", "manual", "common", true]]);
  assert.deepEqual(I["wand-of-web"].attune, { spellcaster: true });
  assert.deepEqual(I["wand-of-web"].charges, { max: 7, regain: "1d6+1" });
  assert.ok(!I["adamantine-armor"].base.armour.includes("hide-armor") && !I["adamantine-armor"].base.armour.some((a) => /padded|leather/.test(a)), "Medium or Heavy, not Hide");
});

test("Wand of Web: a charge, Web through the cast path at DC 13", () => {
  const s = field(wizard([{ id: "w", item: "wand-of-web", equipped: true, attuned: true }]));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 3, r: 0 } }, PAT));
  const it = r.events.find((e) => e.type === "item"), c = r.events.find((e) => e.type === "cast");
  assert.deepEqual([it.charges, it.max], [6, 7]);
  assert.deepEqual([c.spell, c.slot], ["web", undefined]);
  assert.equal(s.entities.hero.slots[1], s.entities.hero.slotsMax[1], "no slot spent");
});

test("Potion of Climbing: drunk, it is gone and the DM is told what it does", () => {
  const s = field(fighter([{ id: "i1", item: "potion-of-climbing" }]));
  const r = ok(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT));
  assert.ok(r.events.some((e) => e.type === "manual" && /Climb Speed/.test(e.text)));
  assert.equal((s.entities.hero.sheet.items ?? []).length, 0);
});
