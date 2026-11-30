// Species, job SP3 of docs/specs/species.md: innate spells (S2), a skill from a short list (S3) and the Origin feat place (S4), on the SRD's species
// and on invented ones ("Lampwing", pack "ember-folk"). No published species beyond the SRD's nine is used.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { apply, current, makeEntity, spellStats } from "../src/engine.js";
import { derive, featSlots, validate } from "../src/derive.js";
import { CONTENT, PACKS, SPELLS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { lintEntry, lintPack, lintRecord } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 16 };
const fighter = (level, species, more = {}) => ({ name: "Brann", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...(species ? { species } : {}), ...more });
const WIZ = ["fire-bolt", "light", "mage-hand", "ray-of-frost", "magic-missile", "shield", "mage-armor", "sleep", "burning-hands", "thunderwave", "web", "scorching-ray", "fireball"];
const wizard = (species, more = {}) => ({ name: "Wyn", class: "wizard", level: 5, subclass: "evoker", abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 14, cha: 10 }, skills: ["arcana", "history"],
  weapons: ["dagger"], spells: WIZ, species, ...more });
const feat = (r, id) => r.feats.find((f) => f.id === id);
function field(sheet) {
  const s = newGame(11);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities.foe = makeEntity(derive(fighter(1, undefined, { name: "Foe" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: 3, r: 0, z: 0 } });
  Object.assign(s.entities.foe, { hp: 200, maxHp: 200 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 6 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id };
}
const nextTurn = (s, id) => { ok(apply(s, { type: "endTurn", actor: id }, DM)); for (let i = 0; i < 6 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };

// ---------- S2: innate spells ----------
test("a Fighter Tiefling knows its legacy's cantrip and Thaumaturgy, cast with its legacy's ability; its level 3 and 5 spells come at those character levels", () => {
  const sp = { id: "tiefling", lineage: "abyssal", ability: "cha" };
  for (const l of [1, 3, 5]) assert.deepEqual(validate(fighter(l, sp)), [], `level ${l}`);
  const r1 = derive(fighter(1, sp)).record, r3 = derive(fighter(3, sp)).record, r5 = derive(fighter(5, sp));
  assert.deepEqual(r1.spells, ["thaumaturgy", "poison-spray"]);
  assert.deepEqual(r3.spells, ["thaumaturgy", "poison-spray", "ray-of-sickness"]);
  assert.deepEqual(r5.record.spells, ["thaumaturgy", "poison-spray", "ray-of-sickness", "hold-person"]);
  assert.equal(r1.castAbil, "cha", "a character with no class that casts takes its casting ability from the species");
  assert.deepEqual(r1.slots, {}, "and has no spell slots");
  assert.equal(r1.spellAbil, undefined);
  assert.deepEqual(lintRecord(r5.record, { spells: SPELLS }), []);
  assert.deepEqual(feat(r5.record, "species-abyssal-ray-of-sickness").freeCast, { spells: ["ray-of-sickness"] });
  assert.deepEqual(feat(r5.record, "species-abyssal-ray-of-sickness").uses, { max: 1, recharge: "long" });
  assert.ok(r5.why.spells.includes("Poison Spray (Poison Spray, Cha)") && r5.why.spells.includes("Thaumaturgy (Otherworldly Presence, Cha)"));
  assert.ok(r5.why.species.includes("Spellcasting ability for its spells: Charisma"));
  // With Intelligence chosen, the same spells go by Intelligence.
  assert.equal(derive(fighter(1, { ...sp, ability: "int" })).record.castAbil, "int");
  // The ability is the sheet's to choose, and required.
  assert.ok(validate(fighter(1, { id: "tiefling", lineage: "abyssal" })).includes("Choose the ability the Tiefling's spells use: Intelligence, Wisdom, Charisma."));
  assert.deepEqual(derive(fighter(1, { id: "tiefling", lineage: "abyssal" })).record.spells, undefined, "no ability, no spells (validate has said so)");
});

test("in play: the Fighter Tiefling casts its legacy cantrip with Charisma, and its level 3 spell once without a slot", () => {
  const { s, id } = field(fighter(3, { id: "tiefling", lineage: "abyssal", ability: "cha" }));
  const e = () => s.entities[id];
  assert.deepEqual(spellStats(e(), s, "poison-spray"), { ...spellStats(e(), s, "poison-spray"), dc: 8 + 2 + 3, attack: 2 + 3 }, "Proficiency 2, Charisma +3");
  const cast = ok(apply(s, { type: "cast", actor: id, spell: "poison-spray", target: "foe" }, DM));
  const roll = cast.events.find((x) => x.type === "attack" || x.type === "attackRoll" || x.bonus !== undefined);
  assert.ok(cast.events.some((x) => JSON.stringify(x).includes("Poison Spray")), "the cantrip was cast");
  if (roll?.bonus !== undefined) assert.equal(roll.bonus, 5);
  nextTurn(s, id);
  // Ray of Sickness: no spell slots, so only through the trait, once.
  no(apply(s, { type: "cast", actor: id, spell: "ray-of-sickness", target: "foe" }, DM), /slot/i);
  assert.equal(e().uses["species-abyssal-ray-of-sickness"], 1);
  ok(apply(s, { type: "cast", actor: id, spell: "ray-of-sickness", target: "foe", via: "species-abyssal-ray-of-sickness" }, DM));
  assert.equal(e().uses["species-abyssal-ray-of-sickness"], 0);
  nextTurn(s, id);
  no(apply(s, { type: "cast", actor: id, spell: "ray-of-sickness", target: "foe", via: "species-abyssal-ray-of-sickness" }, DM), /no uses of Ray of Sickness left/);
  // The trait casts only its own spell.
  no(apply(s, { type: "cast", actor: id, spell: "poison-spray", target: "foe", via: "species-abyssal-ray-of-sickness" }, DM), /can't cast that spell/);
  // A Long Rest brings the casting back.
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(e().uses["species-abyssal-ray-of-sickness"], 1);
});

test("a Wizard Elf's lineage spells do not count against its cantrips or prepared spells, and are cast with the lineage's ability", () => {
  const sp = { id: "elf", lineage: "high-elf", ability: "wis", choices: { "keen-senses": "perception" } };
  const plain = wizard(undefined);
  delete plain.species;
  assert.deepEqual(validate(plain), [], "the wizard's own list is full and valid: 4 cantrips, 9 prepared");
  assert.ok(validate({ ...plain, spells: [...WIZ, "misty-step"] }).some((p) => /prepares 9 spells; 10 chosen/.test(p)), "one more of its own would be refused");
  assert.deepEqual(validate(wizard(sp)), [], "the same full list with the lineage's three spells beside it");
  const r = derive(wizard(sp)).record;
  assert.deepEqual(r.spells, [...WIZ, "prestidigitation", "detect-magic", "misty-step"]);
  assert.equal(r.castAbil, "int");
  assert.deepEqual(r.spellAbil, { prestidigitation: "wis", "detect-magic": "wis", "misty-step": "wis" }, "the lineage's spells go by the lineage's ability");
  // A spell the wizard also prepares is cast with the better of the two abilities.
  const both = derive(wizard(sp, { spells: [...WIZ.slice(0, -1), "misty-step"] })).record;
  assert.equal(both.spellAbil["misty-step"], undefined, "Intelligence 18 beats Wisdom 14");
  assert.equal(both.spells.filter((x) => x === "misty-step").length, 1);
  // In play: with a slot as any spell, and once without one through the trait.
  const { s, id } = field(wizard(sp));
  const slots = { ...s.entities[id].slots };
  ok(apply(s, { type: "cast", actor: id, spell: "misty-step", hex: { q: 0, r: 2 } }, DM));
  assert.equal(s.entities[id].slots[2], slots[2] - 1, "a level 2 slot of the wizard's");
  nextTurn(s, id);
  ok(apply(s, { type: "cast", actor: id, spell: "misty-step", via: "species-high-elf-misty-step", hex: { q: 0, r: 0 } }, DM));
  assert.equal(s.entities[id].slots[2], slots[2] - 1, "no slot this time");
  assert.equal(s.entities[id].uses["species-high-elf-misty-step"], 0);
});

test("the High Elf's cantrip: Prestidigitation until the sheet names another Wizard cantrip; the pick is checked", () => {
  const sp = (spells) => ({ id: "elf", lineage: "high-elf", ability: "int", choices: { "keen-senses": "insight" }, ...(spells ? { spells } : {}) });
  assert.deepEqual(derive(fighter(1, sp())).record.spells, ["prestidigitation"]);
  assert.deepEqual(validate(fighter(1, sp({ prestidigitation: "fire-bolt" }))), []);
  assert.deepEqual(derive(fighter(1, sp({ prestidigitation: "fire-bolt" }))).record.spells, ["fire-bolt"]);
  assert.deepEqual(derive(fighter(1, sp({ prestidigitation: ["light"] }))).record.spells, ["light"]);
  const v = (spells) => validate(fighter(1, sp(spells))).join(" | ");
  assert.match(v({ prestidigitation: "magic-missile" }), /Prestidigitation: Magic Missile is not a cantrip of the Wizard list/);
  assert.match(v({ prestidigitation: "sacred-flame" }), /Sacred Flame is not a cantrip of the Wizard list/);
  assert.match(v({ prestidigitation: "no-such" }), /"no-such" is not a spell in the game/);
  assert.match(v({ prestidigitation: ["light", "fire-bolt"] }), /Prestidigitation: pick 1 cantrip of the Wizard list/);
  assert.match(v({ "keen-senses": "light" }), /The Elf \(High Elf\) has no feature "keen-senses" with a spell to pick/);
  assert.match(v(["light"]), /Its species' spells name the spells picked for a feature/);
  // A pick that is not valid changes nothing: the listed cantrip stands.
  assert.deepEqual(derive(fighter(1, sp({ prestidigitation: "magic-missile" }))).record.spells, ["prestidigitation"]);
  // The trait is assist: the swap on a Long Rest is the DM's, on the sheet.
  const f = CONTENT.species.elf.lineage.options.find((o) => o.id === "high-elf").features[0];
  assert.equal(f.tier, "assist");
});

test("the Forest Gnome casts Speak with Animals without a slot as many times as its Proficiency Bonus; the Rock Gnome knows two cantrips", () => {
  const forest = derive(fighter(5, { id: "gnome", lineage: "forest-gnome", ability: "int" })).record;
  assert.deepEqual(forest.spells, ["minor-illusion", "speak-with-animals"]);
  assert.deepEqual(feat(forest, "species-forest-gnome-speak-with-animals").uses, { max: 3, recharge: "long" });
  assert.deepEqual(derive(fighter(1, { id: "gnome", lineage: "rock-gnome", ability: "int" })).record.spells, ["mending", "prestidigitation"]);
  // Every lineage spell of the SRD's species is a spell of the pack.
  for (const s of PACKS[0].species) for (const f of [...s.features, ...(s.lineage?.options ?? []).flatMap((o) => o.features)]) {
    for (const id of [...(f.grants?.innate?.spells ?? []), ...(f.grants?.freeCast?.spells ?? [])]) assert.ok(CONTENT.spells[id], `${s.id} ${f.id}: ${id}`);
    if (f.grants?.freeCast) assert.deepEqual(f.grants.freeCast.spells, f.grants.innate.spells, `${s.id} ${f.id}`);
  }
});

// ---------- S3: a skill from a short list ----------
test("Keen Senses accepts only its three skills, gives the one chosen, and says when the background lists it too", () => {
  const elf = (choice, more) => fighter(1, { id: "elf", lineage: "wood-elf", ability: "wis", ...(choice !== undefined ? { choices: { "keen-senses": choice } } : {}) }, more);
  for (const k of ["insight", "perception", "survival"]) assert.deepEqual(validate(elf(k, { skills: ["athletics", "acrobatics"] })), [], k);
  assert.ok(validate(elf("stealth")).includes("Keen Senses: Stealth is not one of the skills it offers (Insight, Perception, Survival)."));
  assert.ok(validate(elf(undefined)).includes("Choose 1 skill for Keen Senses: Insight, Perception, Survival; none is chosen."));
  assert.ok(validate(elf(["insight", "survival"])).includes("Keen Senses gives 1 skill; 2 are chosen."));
  const r = derive(elf("survival", { skills: ["athletics", "acrobatics"] })).record;
  assert.deepEqual(r.skills.filter((k) => ["athletics", "acrobatics", "survival"].includes(k)).sort(), ["acrobatics", "athletics", "survival"]);
  assert.ok(!derive(elf("stealth")).record.skills.includes("stealth"), "a skill off the list gives nothing");
  assert.ok(validate(elf("insight", { extraSkills: ["insight"] })).includes("Insight comes from Keen Senses: take it out of the background's skills."));
  // The class's own skill count is not changed by it (Skillful's "any" skill is: it is one of the sheet's skills).
  assert.ok(!validate(elf("insight")).some((p) => /chooses \d skills/.test(p)));
});

// ---------- S4: the Origin feat place ----------
test("a Dwarf has no Origin feat place and a Human has one; a sheet with no species keeps the place it had", () => {
  const places = (sheet) => featSlots(sheet).map((x) => `${x.at}:${x.name}`);
  assert.deepEqual(places(fighter(1, { id: "dwarf" })), ["background:Background: Origin feat"]);
  assert.deepEqual(places(fighter(1, { id: "human" })), ["background:Background: Origin feat", "species:Species: Origin feat (Human)"]);
  assert.deepEqual(places(fighter(1)), ["background:Background: Origin feat", "species:Species: Origin feat (Human)"], "as before species were entered");
  assert.deepEqual(places(fighter(1, { id: "hb-gone-folk-x" })), ["background:Background: Origin feat", "species:Species: Origin feat (Human)"], "a species whose pack is not loaded: the feat it took is kept");
  const alert = { feats: [{ id: "alert", at: "species" }] };
  // A Human takes an Origin feat there, and it plays.
  const human = fighter(4, { id: "human" }, { ...alert, skills: ["athletics", "perception", "insight"] });
  assert.deepEqual(validate(human), []);
  assert.ok(feat(derive(human).record, "feat-alert"), "Alert is a feature of the character");
  assert.ok(validate(fighter(4, { id: "human" }, { skills: ["athletics", "perception", "insight"], feats: [{ id: "grappler", at: "species" }] })).some((p) => /takes an Origin feat/.test(p)));
  // A Dwarf cannot: the sentence says why, and the feat gives nothing.
  const dwarf = fighter(4, { id: "dwarf" }, alert);
  assert.ok(validate(dwarf).includes('Alert: a Dwarf has no place for an Origin feat (a species has one only with a trait that gives it, as the Human\'s Versatile does). Take the feat at "species" out, or take it at another place.'));
  assert.equal(feat(derive(dwarf).record, "feat-alert"), undefined);
  // A sheet made before species were entered keeps its feat, and `why` says so (question Q3).
  const old = fighter(4, undefined, alert);
  assert.deepEqual(validate(old), []);
  assert.ok(feat(derive(old).record, "feat-alert"));
  assert.deepEqual(derive(old).why.species, ["No species is named on the sheet: the Origin feat taken at the species' place is kept until one is."]);
  assert.equal(derive(fighter(4)).why.species, undefined, "a sheet with no species and no such feat says nothing");
  assert.equal(CONTENT.species.human.features.find((f) => f.id === "versatile").feat, "origin");
});

// ---------- the linter and a table's own species ----------
const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const spark = { id: hb("spark"), name: "Spark", source: SRC, level: 0, school: "evocation", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"], duration: "instant", concentration: false, ritual: false,
  target: { creature: { count: 1 } }, effects: [{ attack: "ranged", kind: "spell", onHit: [{ damage: "1d6", type: "fire" }] }], higher: { level: { 5: "2d6", 11: "3d6", 17: "4d6" } }, tier: "auto", checked: false, text: "A thrown spark." };
const lampwing = (over = {}) => ({ id: hb("lampwing"), name: "Lampwing", source: SRC, checked: false, tier: "auto", type: "fey", sizes: ["small"], speed: 30, ability: ["int", "cha"], text: "Small bright folk.",
  features: [
    { id: hb("glow"), name: "Glow", level: 1, tier: "auto", checked: false, text: "You know Light and Spark.", grants: { innate: { spells: ["light", hb("spark")] } } },
    { id: hb("wing-step"), name: "Wing Step", level: 3, tier: "auto", checked: false, text: "Misty Step, once a Long Rest without a slot.", uses: { max: 1, recharge: "long" }, grants: { innate: { spells: ["misty-step"] }, freeCast: { spells: ["misty-step"] } } },
    { id: hb("lamp-lore"), name: "Lamp Lore", level: 1, tier: "auto", checked: false, text: "A skill of the lamp-lit woods.", grants: { skills: { n: 1, from: ["nature", "stealth", "survival"] } } },
    { id: hb("gift"), name: "Gift", level: 1, tier: "auto", checked: false, text: "An Origin feat.", feat: "origin" },
  ], ...over });
const doc = (lists) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Ember Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
test("a table's own species: innate spells of the SRD and of its own pack, a skill list and an Origin feat place, in strict mode and in play", () => {
  const r = loadPack(doc({ spells: [spark], species: [lampwing()] }));
  assert.equal(r.ok, true, (r.problems ?? []).join("; "));
  const bad = (change) => { const e = lampwing(); change(e); return loadPack(doc({ spells: [spark], species: [e] })).problems?.join(" | ") ?? ""; };
  assert.match(bad((e) => { e.features[0].grants.innate.spells = ["no-such-spell"]; }), /"no-such-spell" is not a spell of the SRD or of this pack/);
  assert.match(bad((e) => { e.features[0].grants.innate.spells = ["hb-other-pack-zap"]; }), /"hb-other-pack-zap" is not a spell of the SRD or of this pack/);
  assert.match(bad((e) => { e.features[0].grants.innate.ability = "wis"; }), /innate.ability is not for a species/);
  assert.match(bad((e) => { delete e.ability; }), /innate spells need the abilities they may be cast with: `ability` on the species/);
  assert.match(bad((e) => { e.features[1].grants.freeCast.spells = ["shield"]; }), /a species' free cast is of spells the same feature gives/);
  assert.match(bad((e) => { e.features[0].grants.innate = { pick: { list: "wizzard", level: 0, n: 1 } }; }), /not a class of the SRD/);
  assert.match(bad((e) => { e.features[0].grants.innate = { pick: { list: "wizard", level: 12, n: 1 } }; }), /level: 12 is not allowed|innate.pick is \{ list, level, n \}/);
  assert.match(bad((e) => { e.features[0].grants.innate = {}; }), /innate names spells, a pick, or both/);
  assert.match(bad((e) => { e.features[3].feat = "any"; }), /feat is "origin" in a species/);
  // A list of one skill with n 1 is a fixed grant since #1042 (party-gaps.test.js); what is still refused is a list shorter than n.
  assert.match(bad((e) => { e.features[2].grants.skills.from = ["nature"]; e.features[2].grants.skills.n = 2; }), /skills from a list is \{ n, from: \[skills\], expertise\? \}/);
  // Outside a species: a class's or a feat's feature names its ability, and nothing picks.
  const ft = (innate) => lintEntry("feats", { id: "t", name: "T", category: "general", tier: "auto", source: "x", checked: false, text: "x", grants: { innate } }, { strict: false }).join(" | ");
  assert.equal(ft({ spells: ["light"], ability: "wis" }), "");
  assert.match(ft({ spells: ["light"] }), /innate.ability is the ability the spells are cast with/);
  assert.match(ft({ pick: { list: "wizard", level: 0, n: 1 }, ability: "wis" }), /innate.pick is for a species feature/);
  assert.match(lintPack({ pack: { id: "t", name: "T", license: "x", attribution: "x" }, items: [{ ...CONTENT.items["amulet-of-health"], grants: { innate: { spells: ["light"], ability: "wis" } } }] }).join(" | "), /an item does not grant "innate"/);
  using(overlayOf([r.pack]), () => {
    const sheet = fighter(3, { id: hb("lampwing"), ability: "cha", choices: { [hb("lamp-lore")]: "stealth" } }, { size: "small", feats: [{ id: "alert", at: "species" }] });
    assert.deepEqual(validate(sheet), []);
    const rec = derive(sheet).record;
    assert.deepEqual(rec.spells, ["light", hb("spark"), "misty-step"]);
    assert.equal(rec.castAbil, "cha");
    assert.ok(rec.skills.includes("stealth"));
    assert.ok(feat(rec, "feat-alert"), "the feat taken at the species' place plays");
    const { s, id } = field(sheet);
    ok(apply(s, { type: "cast", actor: id, spell: hb("spark"), target: "foe" }, DM));
    nextTurn(s, id);
    ok(apply(s, { type: "cast", actor: id, spell: "misty-step", via: `species-${hb("wing-step")}`, hex: { q: 0, r: 2 } }, DM));
    assert.equal(s.entities[id].uses[`species-${hb("wing-step")}`], 0);
  });
  // The reading says what the engine does with each.
  const t = readEntry("species", lampwing(), { spells: [hb("spark")] }).lines.join("\n");
  assert.match(t, /The holder knows "Light" and .* and always has them ready, cast with the ability the sheet chose for the species\. They count against no class's cantrips or prepared spells/);
  assert.match(t, /It is a place for an Origin feat/);
  assert.match(t, /1 skill, chosen on the holder's sheet from Nature, Stealth or Survival/);
  const elf = readEntry("species", CONTENT.species.elf, { strict: false }).lines.join("\n");
  assert.match(elf, /The sheet may name 1 cantrip of the "Wizard" list in its place; until it does, the spell above stands/);
});

// Golden text of the readings: packages/rules/test/reader-species-spells-golden.txt (READER_GOLDEN=update node --test packages/rules/test/species-spells.test.js).
test("golden: the reading of a species with innate spells, a free cast, a skill list and an Origin feat place, and of the SRD's Elf and Human", () => {
  const GOLDEN = new URL("./reader-species-spells-golden.txt", import.meta.url);
  const one = (e, ctx) => { const r = readEntry("species", e, ctx); return [`== species ${e.id}`, ...r.lines, ...r.doesNot.map((x) => `DM: ${x}`), ...r.problems.filter((x) => !/checked is true/.test(x)).map((x) => `PROBLEM: ${x}`), ""].join("\n"); };
  const got = [one(lampwing(), { spells: [hb("spark")] }), one(CONTENT.species.elf, { strict: false }), one(CONTENT.species.human, { strict: false })].join("\n");
  if (process.env.READER_GOLDEN === "update") { writeFileSync(GOLDEN, got); return; }
  assert.equal(got === readFileSync(GOLDEN, "utf8"), true, "the readings changed: if on purpose, regenerate (READER_GOLDEN=update) and read the diff");
});
