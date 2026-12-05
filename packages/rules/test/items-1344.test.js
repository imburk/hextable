// Six SRD 5.2.1 magic items (#1344): Periapt of Wound Closure, Necklace of Adaptation, Wand of Web, Adamantine Armor,
// Potion of Water Breathing and Potion of Climbing. The entries lint and load at their tiers; the Wand of Web casts Web
// (save DC 13) through the cast path for a charge; the Necklace's Advantage on saves against the Poisoned condition is
// applied; the potions hand their timed effects to the DM.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { derive } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };
const A = { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 };
const wizard = (items) => ({ name: "Tavin", class: "wizard", level: 5, subclass: "evoker", abilities: A, skills: ["arcana", "history"], weapons: ["dagger"], spells: ["fire-bolt"], items });
const fighter = (items) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: { ...A, str: 16, int: 10 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longsword"], items });

function field(sheet) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 4, r: 0 } }, DM));
  return s;
}

const IDS = ["periapt-of-wound-closure", "necklace-of-adaptation", "wand-of-web", "adamantine-armor", "potion-of-water-breathing", "potion-of-climbing"];

test("the six items are in the pack, checked, at their tiers, and the pack still lints", () => {
  const I = CONTENT.items;
  assert.deepEqual(IDS.map((id) => [I[id]?.tier, I[id]?.checked, I[id]?.rarity]), [
    ["manual", true, "uncommon"], ["assist", true, "uncommon"], ["assist", true, "uncommon"], ["assist", true, "uncommon"], ["manual", true, "uncommon"], ["manual", true, "common"]]);
  assert.deepEqual(lintPack(PACKS[0]), []);
  // Adamantine Armor is any Medium or Heavy armour but Hide, the same list as Mithral Armor.
  assert.deepEqual(I["adamantine-armor"].base, I["mithral-armor"].base);
  assert.ok(!I["adamantine-armor"].base.armour.includes("hide-armor"));
  assert.deepEqual(I["wand-of-web"].attune, { spellcaster: true });
  assert.deepEqual(I["wand-of-web"].charges, { max: 7, regain: "1d6+1" });
});

test("Wand of Web: held and attuned, a charge casts Web at save DC 13 through the cast path, no slot spent", () => {
  const s = field(wizard([{ id: "w", item: "wand-of-web" }]));
  no(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 4, r: 0 } }, PAT), /must be held/);
  s.entities.hero.sheet.items[0].equipped = true;
  no(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 4, r: 0 } }, PAT), /must be attuned/);
  s.entities.hero.sheet.items[0].attuned = true;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const slots = structuredClone(s.entities.hero.slots);
  const r = ok(apply(s, { type: "use", actor: "hero", item: "w", hex: { q: 4, r: 0 } }, PAT));
  const it = r.events.find((e) => e.type === "item"), c = r.events.find((e) => e.type === "cast");
  assert.deepEqual([it.charges, it.max, it.use], [6, 7, "Cast Web"]);
  assert.deepEqual([c.spell, c.item, c.slot], ["web", "Wand of Web", undefined]);
  assert.deepEqual(s.entities.hero.slots, slots, "no slot spent");
  // The goblin starts its turn in the webs: a Dexterity save against the wand's DC, not the wizard's own (13 + 3).
  const r2 = ok(apply(s, { type: "endTurn", actor: "hero" }, PAT));
  const save = r2.events.find((e) => e.type === "save" && e.id === "m1");
  assert.ok(save, "the goblin in the cube saves");
  assert.equal(save.dc, 13);
});

test("Necklace of Adaptation: Advantage on saves against the Poisoned condition while worn and attuned, not on other saves", () => {
  const s = field(fighter([{ id: "n", item: "necklace-of-adaptation", equipped: true, attuned: true }]));
  const e = s.entities.hero;
  assert.equal(modifiers(s, e, "save", { target: e, conditions: ["poisoned"] }, "").advantage.length > 0, true);
  assert.equal(modifiers(s, e, "save", { target: e }, "").advantage.length, 0);
});

test("the two potions and the Periapt hand their effects to the DM; drinking spends the potion", () => {
  for (const [id, re] of [["potion-of-water-breathing", /underwater for 24 hours/], ["potion-of-climbing", /Climb Speed equal to its Speed/]]) {
    const s = field(fighter([{ id: "p", item: id }]));
    const r = ok(apply(s, { type: "use", actor: "hero", item: "p" }, PAT));
    assert.ok(r.events.some((e) => e.type === "manual" && re.test(e.text)), id);
    assert.ok(!(s.entities.hero.sheet.items ?? []).some((x) => x.id === "p"), `${id} is drunk`);
  }
  const s = field(fighter([{ id: "q", item: "periapt-of-wound-closure", equipped: true, attuned: true }]));
  no(apply(s, { type: "use", actor: "hero", item: "q" }, PAT), /nothing to use/);
});
