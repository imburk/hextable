// Issue #1042: four small vocabulary additions for a party's older species and aura spells. Each part has its own section below.
// The species and spells here are invented for this test (pack "grit-folk"); no published species is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive, validate } from "../src/derive.js";
import { CONTENT } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { readEntry } from "../src/content/reader.js";
import { lintEntry } from "../src/content/schema.js";

const P = "grit-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const doc = (lists) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Grit Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
const loaded = (d) => { const r = loadPack(structuredClone(d)); assert.ok(r.ok, (r.problems ?? []).join("; ")); return r.pack; };
const strict = (kind, e) => lintEntry(kind, e, { pack: P, srd: CONTENT });
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (more = {}) => ({ name: "Brann", class: "fighter", level: 1, abilities: A, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...more });

// ---------- 1. a species feature that gives one fixed skill ----------
const GRIT = hb("gritty");
const gritty = (skills) => ({ id: GRIT, name: "Gritty", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30, text: "Stern folk of the hill forts.",
  features: [{ id: hb("menace"), name: "Menace", level: 1, tier: "auto", checked: false, text: "You are trained in one skill.", grants: { skills } }] });
const withSpecies = (skills) => overlayOf([loaded(doc({ species: [gritty(skills)] }))]);

test("1: a skills list as long as n is a fixed grant: it lints, reads in plain words and needs no choice", () => {
  assert.deepEqual(strict("species", gritty({ n: 1, from: ["intimidation"] })), []);
  assert.deepEqual(strict("species", gritty({ n: 2, from: ["intimidation", "insight"] })), []);
  assert.match(strict("species", gritty({ n: 2, from: ["intimidation"] })).join("\n"), /skills from a list is/);
  assert.match(strict("species", gritty({ n: 1, from: [] })).join("\n"), /skills from a list is/);
  const read = readEntry("species", gritty({ n: 1, from: ["intimidation"] }));
  assert.match(JSON.stringify(read), /Proficiency in Intimidation, with nothing to choose/);
  assert.doesNotMatch(JSON.stringify(read), /chosen on the holder's sheet/);
});

test("1: the sheet gets the proficiency with no choice, and is refused if it lists the skill among the background's", () => {
  using(withSpecies({ n: 1, from: ["intimidation"] }), () => {
    const sheet = fighter({ species: { id: GRIT } });
    assert.deepEqual(validate(sheet), [], "no choice asked for");
    assert.ok(derive(sheet).record.skills.includes("intimidation"));
    const named = validate(fighter({ species: { id: GRIT, choices: { [hb("menace")]: "intimidation" } } }));
    assert.match(named.join("\n"), /no feature .* with options to choose/);
    assert.match(validate(fighter({ species: { id: GRIT }, extraSkills: ["intimidation"] })).join("\n"), /comes from Menace: take it out of the background's skills/);
  });
  using(withSpecies({ n: 1, from: ["intimidation", "insight"] }), () => {
    assert.match(validate(fighter({ species: { id: GRIT } })).join("\n"), /Choose 1 skill for Menace/, "a longer list is still a pick");
  });
});
