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

// ---------- 2. an extra weapon die on a Critical Hit with a melee weapon ----------
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SAV = hb("savage");
const savage = (mod) => ({ id: SAV, name: "Savage", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30, text: "Fierce folk.",
  features: [{ id: hb("savage-blow"), name: "Savage Blow", level: 1, tier: "auto", checked: false, text: "A Critical Hit with a melee weapon rolls one more weapon die.", grants: { modifiers: [mod] } }] });
const CRIT_DIE = { on: "damage.dealt", op: "critDie", value: 1, when: ["melee", "attack.weapon"] };
const withSavage = (mod = CRIT_DIE) => overlayOf([loaded(doc({ species: [savage(mod)] }))]);

test("2: critDie lints (damage.dealt, 1 to 3, a weapon's) and reads in plain words", () => {
  assert.deepEqual(strict("species", savage(CRIT_DIE)), []);
  assert.match(strict("species", savage({ ...CRIT_DIE, value: 4 })).join("\n"), /`critDie` needs a `value` of 1 to 3/);
  assert.match(strict("species", savage({ ...CRIT_DIE, on: "damage.taken" })).join("\n"), /critDie` is on damage.dealt/);
  assert.match(strict("species", savage({ ...CRIT_DIE, when: ["melee"] })).join("\n"), /attack.weapon/);
  assert.match(strict("species", savage({ ...CRIT_DIE, types: ["fire"] })).join("\n"), /has no `types`/);
  const text = JSON.stringify(readEntry("species", savage(CRIT_DIE)));
  assert.match(text, /On a Critical Hit with a weapon, one more of the weapon's damage dice rolled once \(not doubled\)/);
});

// A fighter of the invented species beside a goblin it cannot miss; `crit` makes every hit a Critical Hit.
function swing(weapon, { crit, species = SAV, seed = 7 }) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(fighter({ species: { id: species }, weapons: ["longsword", "longbow"] })).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  if (crit) s.entities.hero.critOn = 2;
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: weapon }, PAT)).events;
}
const dmg = (ev) => ev.filter((e) => e.type === "damage" && e.target === "m1");

test("2: a Critical Hit with a melee weapon rolls one more of its die, once; a plain hit or a ranged weapon does not", () => {
  using(withSavage(), () => {
    const plain = dmg(swing("longsword", { crit: false }));
    assert.ok(plain.length && plain.every((e) => e.dice.length === 1), "a hit: one d8");
    const mel = dmg(swing("longsword", { crit: true }));
    assert.deepEqual(mel.map((e) => e.dice.length), [3], "a Critical Hit: the d8 doubled, and one more d8 (3 dice)");
    const far = dmg(swing("longbow", { crit: true }));
    assert.deepEqual(far.map((e) => e.dice.length), [2], "a ranged weapon's Critical Hit is only doubled");
  });
  using(withSavage({ ...CRIT_DIE, value: 2 }), () => assert.deepEqual(dmg(swing("longsword", { crit: true })).map((e) => e.dice.length), [4]));
  using(withSavage({ ...CRIT_DIE, when: ["attack.weapon"] }), () => assert.deepEqual(dmg(swing("longbow", { crit: true })).map((e) => e.dice.length), [3], "without `melee`, a ranged weapon's too"));
});

// ---------- 3. an innate spell cast at a fixed level ----------
const IMP = hb("imp-blood"), SICK = "ray-of-sickness";
const impBlood = (fc = { spells: [SICK], level: 3 }) => ({ id: IMP, name: "Imp-blood", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30, text: "Marked by an old bargain.", ability: ["cha"],
  features: [{ id: hb("sickly-ray"), name: "Sickly Ray", level: 1, tier: "auto", checked: false, text: "A ray, once a Long Rest, with no slot, as a spell of a higher level.", uses: { max: 1, recharge: "long" },
    grants: { innate: { spells: [SICK] }, freeCast: fc } }] });
const withImp = (fc) => overlayOf([loaded(doc({ species: [impBlood(fc)] }))]);

test("3: freeCast.level lints: 1 to 9, no lower than each spell, not a cantrip, not beside a cost", () => {
  assert.deepEqual(strict("species", impBlood()), []);
  assert.match(strict("species", impBlood({ spells: [SICK], level: 10 })).join("\n"), /freeCast.level: 10 is not allowed/);
  assert.match(strict("species", impBlood({ spells: [SICK], level: 0 })).join("\n"), /freeCast.level: 0 is not allowed/);
  assert.match(strict("species", impBlood({ spells: [SICK, "darkness"], level: 1 })).join("\n"), /level 1 is lower than the level of "darkness" \(2\)/);
  assert.match(strict("species", impBlood({ spells: ["fire-bolt"], level: 2 })).join("\n"), /"fire-bolt" is a cantrip/);
  assert.match(strict("species", impBlood({ spells: [SICK], level: 2, cost: { slot: true, uses: "x" } })).join("\n"), /cost and level are two answers/);
  const read = JSON.stringify(readEntry("species", impBlood()));
  assert.match(read, /level 3/i);
});

// The hero casts through the species' feature at the foe; the spell's dice tell the level it scaled from (Ray of Sickness: 2d8, and 1d8 more for each slot level above 1).
function ray(fc, { hit = true } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const sheet = fighter({ species: { id: IMP, ability: "cha" }, level: 1 });
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, cast: (more = {}) => apply(s, { type: "cast", actor: "hero", spell: SICK, via: `species-${hb("sickly-ray")}`, target: "m1", ...more }, PAT) };
}

test("3: a free cast at level 3 scales as from a level 3 slot, spends no slot, and spends the feature's one use", () => {
  using(withImp(), () => {
    const { s, cast } = ray();
    const r = ok(cast());
    const hurt = r.events.filter((e) => e.type === "damage" && e.target === "m1");
    assert.ok(hurt.length === 0 || hurt.every((e) => e.dice.length === 4), "a failed save halves 4d8: Ray of Sickness at level 3 is 2d8 and 2d8 more");
    assert.equal(r.events.find((e) => e.type === "cast")?.slot, 3, "the cast event says the level it was cast at");
    assert.equal(s.entities.hero.uses[`species-${hb("sickly-ray")}`], 0);
    assert.deepEqual(s.entities.hero.slots ?? {}, {}, "no slot was ever there to spend");
    assert.match(apply(s, { type: "cast", actor: "hero", spell: SICK, via: `species-${hb("sickly-ray")}`, target: "m1" }, PAT).error, /no uses of Sickly Ray left|not your turn|already/i);
  });
  using(withImp({ spells: [SICK] }), () => {
    const { cast } = ray();
    assert.equal(ok(cast()).events.find((e) => e.type === "cast")?.slot, undefined, "without a level the event names none: it is the spell's own");
  });
  using(withImp(), () => assert.match(ray().cast({ slot: 3 }).error, /at level 3, without a slot/));
});

// ---------- 4. a zone that goes off only when a creature moves ----------
import { SPELLS } from "../src/content/index.js";
const AURA = hb("still-aura");
const aura = (zone = {}) => {
  const d = structuredClone(SPELLS["spirit-guardians"].def);
  return { ...d, id: AURA, name: "Still Aura", source: SRC, checked: false, tier: "assist", classes: ["wizard"], text: "A ring of spirits in a 15-foot Emanation. Invented for a test.", zone: { ...d.zone, ...zone } };
};
const auraPack = (zone) => doc({ spells: [aura(zone)] });
const withAura = (zone) => overlayOf([loaded(auraPack(zone))]);

test("4: zone.still lints (an Emanation that goes off on enter) and reads in plain words", () => {
  assert.deepEqual(strict("spells", aura({ still: true })), []);
  assert.match(strict("spells", aura({ still: false })).join("\n"), /zone.still/);
  assert.match(strict("spells", aura({ still: true, on: ["turnEnd"], once: "turn" })).join("\n"), /`zone.still` is true/);
  const sphere = aura({ still: true }); sphere.target = { area: { shape: "sphere", size: 10 } };
  assert.match(strict("spells", sphere).join("\n"), /`zone.still` is true/);
  assert.match(JSON.stringify(readEntry("spell", aura({ still: true }))), /only if the creature itself moves/);
  assert.doesNotMatch(JSON.stringify(readEntry("spell", aura())), /only if the creature itself moves/);
  assert.ok(!("still" in SPELLS["spirit-guardians"].def.zone), "Spirit Guardians keeps the SRD's rule: the Emanation entering a creature's space counts");
});

function aurafield() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -4, 0], ["rogue", -4, 4], ["cleric", -5, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 9 }, slotsMax: { 1: 4, 2: 3, 3: 9 } });
  s.entities.wizard.spells.push(AURA);
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 } }, DM)).events[0].id];
  g.hp = g.maxHp = 300;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  const turnOf = (id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
  turnOf("wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: AURA, slot: 3, choice: "radiant" }, DM));
  return { s, g, turnOf };
}
const wentOff = (ev, id) => ev.some((e) => e.type === "zone" && e.id === id && e.why === "enter");

test("4: with still, the caster walking up to a creature does not set the aura off on it; the creature walking in does", () => {
  using(withAura({ still: true }), () => {
    const { s, g, turnOf } = aurafield();
    const m = ok(apply(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } }, DM));
    assert.equal(wentOff(m.events, g.id), false, "the Emanation came to it: not entered");
    assert.equal(g.hp, 300);
    turnOf(g.id);
    ok(apply(s, { type: "move", actor: g.id, to: { q: 8, r: 0 } }, DM));         // out of the 15 feet
    const away = ok(apply(s, { type: "move", actor: g.id, to: { q: 5, r: 0 } }, DM));
    assert.equal(wentOff(away.events, g.id), true, "its own move into the area is entering it");
    assert.ok(g.hp < 300);
  });
});

test("4: without still, the same walk sets the aura off, as Spirit Guardians does (the SRD: whenever the Emanation enters a creature's space)", () => {
  using(withAura({}), () => {
    const { s, g } = aurafield();
    const m = ok(apply(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } }, DM));
    assert.equal(wentOff(m.events, g.id), true);
    assert.ok(g.hp < 300);
  });
});
