// Homebrew species, stage SP7 of docs/specs/species.md (Decision 5): the kind in a table's pack, strict mode, what a player is sent, the reading,
// and a species whose pack is not loaded. The species here are invented for this test ("Ash-born", "Lampwing", pack "ember-folk"); no published
// species is used.
// Golden text: packages/rules/test/reader-species-golden.txt. After a deliberate change to a sentence, regenerate it with
//   READER_GOLDEN=update node --test packages/rules/test/homebrew-species.test.js
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { apply, creatureType } from "../src/engine.js";
import { derive, missingSpeciesOf, validate } from "../src/derive.js";
import { CONTENT, HOMEBREW_LOOKUPS, PACKS } from "../src/content/index.js";
import { HOMEBREW_KINDS, loadPack, overlayOf, using } from "../src/content/registry.js";
import { forPlayers, inUse, packForPlayer, PLAYER_PACK_KINDS, vetAdd } from "../src/content/packs.js";
import { READ_KINDS, KIND_NAMES, SPECIES_FIELDS, readEntry } from "../src/content/reader.js";
import { budget, HOMEBREW_ENTRY_KINDS, HOMEBREW_LIMITS, lintEntry, lintPack, numbersOf } from "../src/content/schema.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const GOLDEN = new URL("./reader-species-golden.txt", import.meta.url);

// ---------- the invented pack ----------
const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const ASH = hb("ash-born"), WING = hb("lampwing");
const ashBorn = (over = {}) => ({
  id: ASH, name: "Ash-born", source: SRC, checked: false, tier: "manual", type: "humanoid", sizes: ["medium"], speed: 25, text: "People of the cold hearths.",
  dmNotes: "They remember the fire that made them.",
  features: [
    { id: hb("ash-sight"), name: "Ash Sight", level: 1, tier: "auto", checked: false, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
    { id: hb("cold-blood"), name: "Cold Blood", level: 1, tier: "auto", checked: false, text: "Resistance to Cold damage, and Advantage on saves to avoid or end Frightened.",
      grants: { resist: ["cold"], modifiers: [{ on: "save", op: "advantage", scope: { condition: "frightened" } }] } },
    { id: hb("hearth-vigour"), name: "Hearth Vigour", level: 1, tier: "auto", checked: false, text: "One more Hit Point each level.", grants: { hp: { perLevel: 1 } } },
    { id: hb("kindle-step"), name: "Kindle Step", level: 1, tier: "auto", checked: false, text: "A Bonus Action: Dash, and gain Temporary Hit Points equal to your Proficiency Bonus.",
      uses: { max: { prof: 1 }, recharge: "short" },
      grants: { action: { time: "bonus", cost: { resource: hb("kindle-step") }, target: { self: true }, acts: ["dash"], effects: [{ tempHp: { prof: 1 } }] } } },
    { id: hb("ember-tongue"), name: "Ember Tongue", level: 1, tier: "manual", checked: false, text: "You can speak with a fire that has burned for a day; the DM says what it knows.", dmNotes: "The ford fire saw the ambush." },
  ],
  lineage: { name: "Hearth", options: [
    { id: hb("banked"), name: "Banked", text: "Slow-burning.", features: [
      { id: hb("banked-coal"), name: "Banked Coal", level: 3, tier: "auto", checked: false, text: "From level 3, Resistance to Fire damage.", grants: { resist: ["fire"] } }] },
    { id: hb("flaring"), name: "Flaring", text: "Quick to flare.", features: [
      { id: hb("flare-sight"), name: "Flare Sight", level: 3, tier: "auto", checked: false, text: "From level 3, Darkvision out to 120 feet.", grants: { senses: { darkvision: 120 } } },
      { id: hb("flare"), name: "Flare", level: 5, tier: "auto", checked: false, text: "From level 5, once per Long Rest, a Bonus Action: 5 Temporary Hit Points.",
        uses: { max: 1, recharge: "long" }, grants: { action: { time: "bonus", cost: { resource: hb("flare") }, target: { self: true }, effects: [{ tempHp: "+5" }] } } }] },
  ] }, ...over });
// Not a Humanoid, of two sizes, with no lineage.
const lampwing = (over = {}) => ({ id: WING, name: "Lampwing", source: SRC, checked: false, tier: "auto", type: "fey", sizes: ["small", "medium"], speed: 30, text: "Small bright folk of the lamp-lit woods.",
  features: [{ id: hb("glow-sight"), name: "Glow Sight", level: 1, tier: "auto", checked: false, text: "You see in the dark out to 30 feet.", grants: { senses: { darkvision: 30 } } }], ...over });
const doc = (lists, id = P) => ({ format: "hextable-pack", v: 1, pack: { id, name: "Ember Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
const PACK = doc({ species: [ashBorn(), lampwing()] });
const loaded = (d) => { const r = loadPack(structuredClone(d)); assert.ok(r.ok, (r.problems ?? []).join("; ")); return r.pack; };
const EMBER = overlayOf([loaded(PACK)]);
const strict = (e) => lintEntry("species", e, { pack: P, srd: CONTENT });
const refused = (problems, re) => { assert.ok(problems.length, "refused"); assert.match(problems.join("\n"), re); };

const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (level, more = {}) => ({ name: "Brann", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...more });
const ash = (level, lineage = "flaring", more = {}) => fighter(level, { species: { id: ASH, lineage: hb(lineage) }, ...more });
const rid = (n) => `species-${hb(n)}`;
const feat = (r, id) => r.feats.find((f) => f.id === id);
const ids = (r) => r.feats.map((f) => f.id);

// ---------- the kind ----------
test("species is a kind of homebrew: in the linter's kinds, the registry's lookups, what a player is sent and what the reader reads", () => {
  assert.ok(HOMEBREW_ENTRY_KINDS.includes("species") && HOMEBREW_KINDS.includes("species") && PLAYER_PACK_KINDS.includes("species"));
  assert.equal(HOMEBREW_LOOKUPS.species[0][0], CONTENT.species, "a table's species go beside the SRD's nine, where derive looks");
  assert.ok(READ_KINDS.includes("species")); assert.equal(KIND_NAMES.species, "species");
  assert.equal(HOMEBREW_LIMITS.speciesBytes, 16 * 1024);
  assert.deepEqual(Object.keys(CONTENT.species).sort(), PACKS[0].species.map((x) => x.id).sort(), "nothing is left in the lookup");
});

test("the invented pack loads in strict mode; inside `using` its species are in CONTENT.species, and gone after", () => {
  assert.deepEqual(budget(PACK), []);
  assert.deepEqual(lintPack(PACK, { strict: true }), []);
  for (const e of PACK.species) assert.deepEqual(strict(e), [], e.id);
  assert.deepEqual([...loaded(PACK).ids], [ASH, WING]);
  using(EMBER, () => { assert.equal(CONTENT.species[ASH].name, "Ash-born"); assert.equal(Object.keys(CONTENT.species).length, 11); });
  assert.ok(!Object.hasOwn(CONTENT.species, ASH));
  assert.equal(vetAdd([], structuredClone(PACK)).ok, true);
});

// ---------- strict mode ----------
test("strict mode refuses an unknown key, an SRD id, an id without the prefix, an SRD name, `checked`, and each with its sentence", () => {
  const bad = (change) => { const e = ashBorn(); change(e); return strict(e); };
  refused(bad((e) => { e.languages = ["common"]; }), /"languages" is not something a species has: the engine keeps no languages/);
  refused(bad((e) => { e.abilities = { str: 2 }; }), /"abilities" is not something a species has: in SRD 5.2 a background raises ability scores/);
  refused(bad((e) => { e.features[0].grants.nonsense = 1; }), /nonsense/);
  refused(bad((e) => { e.features[0].colour = "red"; }), /"colour" is not something a species feature has/);
  refused(bad((e) => { e.lineage.colour = "red"; }), /"colour" is not something a lineage has/);
  refused(bad((e) => { e.lineage.options[0].tier = "auto"; }), /"tier" is not something a lineage option has/);
  refused(bad((e) => { e.id = "dwarf"; }), /"dwarf" is the id of an SRD entry, and homebrew cannot replace it: give it an id that starts "hb-ember-folk-"/);
  refused(bad((e) => { e.id = "ash-born"; }), /a homebrew id is "hb-ember-folk-" followed by a kebab-case name/);
  refused(bad((e) => { e.id = "hb-other-ash-born"; }), /a homebrew id is "hb-ember-folk-" followed by a kebab-case name/);
  refused(bad((e) => { e.features[0].id = "ash-sight"; }), /feature ash-sight: a feature id is "hb-ember-folk-" followed by a kebab-case name/);
  refused(bad((e) => { e.lineage.options[1].features[0].id = "flare-sight"; }), /feature flare-sight: a feature id is "hb-ember-folk-"/);
  refused(bad((e) => { e.lineage.options[0].id = "banked"; }), /lineage banked: a lineage option id is "hb-ember-folk-" followed by a kebab-case name/);
  refused(bad((e) => { e.name = "Dwarf"; }), /the name "Dwarf" is the name of an SRD species: give it a name of its own/);
  refused(bad((e) => { e.name = "DWÀRF"; }), /is the name of an SRD species/);
  refused(bad((e) => { e.checked = true; }), /homebrew is not checked against any rulebook: `checked` must be false/);
  refused(bad((e) => { e.features[1].checked = true; }), /feature hb-ember-folk-cold-blood: homebrew is not checked against any rulebook/);
  refused(bad((e) => { e.source = "SRD 5.2.1"; }), /its source must be "homebrew:ember-folk"/);
  // Values: a type, a Speed, a level and a size out of range, each a sentence and never a crash.
  refused(bad((e) => { e.speed = 65; }), /speed: 65 is not allowed; a whole number from 5 to 60/);
  refused(bad((e) => { e.speed = "fast"; }), /speed must be a whole number/);
  refused(bad((e) => { e.features[0].level = 21; }), /level: 21 is not allowed; a whole number from 1 to 20/);
  refused(bad((e) => { e.sizes = ["large"]; }), /sizes lists small, medium or both/);
  refused(bad((e) => { e.type = "elf"; }), /type is a creature type/);
  // What a species cannot say yet is refused with its reason (SP1), in strict mode too.
  refused(bad((e) => { e.features[0].grants.spells = ["light"]; }), /a species' spells wait on innate spells/);
  refused(bad((e) => { e.features[2].grants.hp = { column: "x" }; }), /no column "x" in the class table/);
  // A cost names a feature with uses of this species.
  refused(bad((e) => { e.features[3].grants.action.cost.resource = "second-wind"; }), /a cost names "second-wind", which is not a feature with uses of this species/);
  // The pack: an id two species share, a species with a spell's id, and a kind that is not homebrew.
  refused(lintPack(doc({ species: [ashBorn(), ashBorn()] }), { strict: true }), /species\/hb-ember-folk-ash-born: duplicate id/);
  refused(loadPack(doc({ species: [ashBorn()], backgrounds: [] })).problems, /"backgrounds" cannot be homebrew \(the kinds are .*species\)/);
});

test("the limits (question Q9): 16 KB for one species, 12 features, a lineage of 12 options with 6 features each", () => {
  const more = (n, pre) => Array.from({ length: n }, (_, i) => ({ id: hb(`${pre}-${i}`), name: `Extra ${i}`, level: 1, tier: "manual", checked: false, text: "The DM plays it." }));
  assert.deepEqual(strict(ashBorn({ features: more(12, "x") })), []);
  refused(strict(ashBorn({ features: more(13, "x") })), /features: a list of 13; the most is 12/);
  const options = (n, k) => Array.from({ length: n }, (_, i) => ({ id: hb(`line-${i}`), name: `Line ${i}`, text: "A line.", features: more(k, `l${i}`) }));
  assert.deepEqual(strict(ashBorn({ lineage: { name: "Lines", options: options(12, 1) } })), []);
  refused(strict(ashBorn({ lineage: { name: "Lines", options: options(13, 1) } })), /lineage\.options: a list of 13; the most is 12/);
  refused(strict(ashBorn({ lineage: { name: "Lines", options: options(2, 7) } })), /features: a list of 7; the most is 6/);
  // Over 8 KB (what any other entry may be) and under 16 KB passes; over 16 KB is refused by the budget, before anything is read.
  const long = (n) => ashBorn({ features: more(12, "x").map((f) => ({ ...f, text: "x".repeat(n) })) });
  const mid = long(900), big = long(1400);
  assert.ok(JSON.stringify(mid).length > 8 * 1024 && JSON.stringify(mid).length < 16 * 1024);
  assert.deepEqual(strict(mid), []);
  refused(strict(big), /it is over 16,384 bytes as JSON; the most for one entry is 16,384/);
  refused(budget(doc({ species: [big] })), /species\/hb-ember-folk-ash-born: it is over 16,384 bytes/);
  // The largest SRD species (the Dragonborn, ten ancestries) is over 8 KB and inside the species' limit.
  const dragon = JSON.stringify(CONTENT.species.dragonborn).length;
  assert.ok(dragon > 8 * 1024 && dragon < 16 * 1024, `the Dragonborn is ${dragon} bytes`);
});

// ---------- at a table ----------
test("an invented species plays at a table: a level 5 Ash-born fighter has its traits, its lineage's, and its Bonus Action spends its uses", () => {
  const s = newGame(5);
  using(EMBER, () => {
    assert.deepEqual(validate(ash(5)), []);
    const r = derive(ash(5)).record;
    assert.deepEqual(ids(r).filter((x) => x.startsWith("species-")), [rid("ash-sight"), rid("cold-blood"), rid("hearth-vigour"), rid("kindle-step"), rid("ember-tongue"), `species-${hb("flaring")}-${hb("flare-sight")}`, `species-${hb("flaring")}-${hb("flare")}`]);
    assert.equal(r.speed, 25); assert.equal(r.senses.darkvision, 120); assert.ok(r.resist.includes("cold"));
    assert.equal(r.hp, derive(fighter(5)).record.hp + 5, "one more Hit Point each level");
    assert.equal(feat(r, rid("kindle-step")).uses.max, 3, "the Proficiency Bonus at level 5");
    const made = ok(apply(s, { type: "setSheet", sheet: ash(5), at: { q: 0, r: 0, z: 0 } }, DM)), id = made.events.find((e) => e.type === "spawned").id;
    assert.ok(!made.events.some((e) => e.type === "manual"), "nothing to tell: the pack is loaded");
    const e = () => s.entities[id];
    assert.equal(e().uses[rid("kindle-step")], 3);
    ok(apply(s, { type: "feature", actor: id, feature: rid("kindle-step") }, DM));
    assert.equal(e().uses[rid("kindle-step")], 2); assert.equal(e().tempHp, 3);
    ok(apply(s, { type: "harm", actor: id, amount: 10, dtype: "cold" }, DM));
    assert.equal(e().maxHp - e().hp, 2, "Resistance to Cold: 10 halved is 5, 3 of it on the Temporary Hit Points");
    // The lineage's own Bonus Action, from character level 5.
    ok(apply(s, { type: "feature", actor: id, feature: `species-${hb("flaring")}-${hb("flare")}` }, DM));
    assert.equal(e().tempHp, 5);
    // A sheet's sentences name the table's species beside the SRD's.
    assert.match(validate(fighter(1, { species: { id: ASH } })).join(" "), /Hearth/);
    assert.match(validate(ash(1, "flaring", { speed: 30 })).join(" "), /Speed comes from the species: an Ash-born has 25 ft/);
    // A species that is not a Humanoid: the record and the creature carry its type.
    const w = ok(apply(s, { type: "setSheet", sheet: fighter(1, { name: "Pip", size: "small", species: { id: WING } }) }, DM)).events.find((x) => x.type === "spawned").id;
    assert.equal(s.entities[w].type, "fey"); assert.equal(creatureType(s.entities[w]), "fey"); assert.equal(s.entities[w].size, "small");
    // The DM cannot remove the pack while a sheet names its species: the id is found in the state.
    assert.ok(inUse(s, P).length > 0, "in use");
  });
  assert.ok(!Object.hasOwn(CONTENT.species, ASH));
});

test("the pack away: the sheet keeps the id, the traits are absent, the DM alone is told; the pack back: the traits return with what they had spent", () => {
  const s = newGame(5);
  let id;
  using(EMBER, () => {
    id = ok(apply(s, { type: "setSheet", sheet: ash(5), at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
    ok(apply(s, { type: "feature", actor: id, feature: rid("kindle-step") }, DM));
    assert.equal(s.entities[id].uses[rid("kindle-step")], 2);
  });
  // The pack is not lent: nothing of the species is in the lookups.
  assert.deepEqual(missingSpeciesOf(ash(5)), [{ kind: "species", id: ASH }]);
  assert.deepEqual(validate(ash(5)), [], "the character must still load");
  const gone = ok(apply(s, { type: "refresh", actor: id }, DM)), e = s.entities[id];
  assert.equal(e.sheet.species.id, ASH, "the sheet keeps the id");
  assert.ok(!ids(e).some((x) => x.startsWith("species-")), "no trait");
  assert.equal(e.speed, 30); assert.ok(!(e.resist ?? []).includes("cold")); assert.equal(e.senses?.darkvision, undefined);
  assert.deepEqual(e.usesAway, { [ASH]: { [rid("kindle-step")]: 1 } }, "what the absent trait had spent waits, as SPENT uses");
  const told = gone.events.filter((x) => x.type === "manual");
  assert.equal(told.length, 1);
  assert.deepEqual(told[0], { type: "manual", actor: id, name: "Brann", partial: true, text: `Brann: its species "${ASH}" is not loaded at this table, so it has none of its species traits until its pack is added again.` });
  assert.equal(viewEvents(gone.events, s, PAT).filter((x) => x.type === "manual").length, 0, "a player is not told");
  assert.equal(viewEvents(gone.events, s, DM).filter((x) => x.type === "manual").length, 1);
  assert.match(derive(ash(5)).why.species.join(" "), /its entry is not loaded at this table, so it gives no traits/);
  // A second refresh while it is away keeps the waiting count.
  ok(apply(s, { type: "refresh", actor: id }, DM));
  assert.deepEqual(s.entities[id].usesAway, { [ASH]: { [rid("kindle-step")]: 1 } });
  using(EMBER, () => {
    const back = ok(apply(s, { type: "refresh", actor: id }, DM)), h = s.entities[id];
    assert.ok(!back.events.some((x) => x.type === "manual"), "nothing to tell now");
    assert.ok(ids(h).includes(rid("kindle-step")) && h.resist.includes("cold"));
    assert.equal(h.uses[rid("kindle-step")], 2, "the use spent is still spent");
    assert.equal(h.usesAway, undefined, "the waiting entry is gone");
    assert.equal(h.speed, 25);
  });
});

// ---------- what a player is sent ----------
test("a player is sent the pack's species, without the DM's notes at any depth; a pack with none is sent as it always was", () => {
  const sent = packForPlayer(PACK);
  assert.deepEqual(sent.species.map((x) => x.id), [ASH, WING]);
  const text = JSON.stringify(sent);
  assert.ok(!text.includes("dmNotes") && !text.includes("They remember the fire") && !text.includes("The ford fire saw the ambush"));
  assert.equal(sent.species[0].features.length, 5, "every trait, the manual one too");
  assert.equal(sent.species[0].lineage.options.length, 2);
  const f = forPlayers(PACK);
  assert.deepEqual(f.data, sent);
  // The notes are the only thing a player is not sent of a species.
  const strip = (x) => (Array.isArray(x) ? x.map(strip) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== "dmNotes").map(([k, v]) => [k, strip(v)])) : x);
  assert.deepEqual(sent.species, strip(PACK.species));
  assert.equal("species" in packForPlayer(doc({ spells: [] })), false, "no species, no key: the hash of every pack made before is what it was");
});

// ---------- the reading ----------
const read = (e) => readEntry("species", e);
const readingOf = (e) => { const r = read(e); return [`== species ${e.id}`, ...r.lines, ...r.doesNot.map((x) => `DM: ${x}`), ...r.problems.map((x) => `PROBLEM: ${x}`), ""].join("\n"); };
test("golden: the readings of the invented species", () => {
  const got = PACK.species.map(readingOf).join("\n");
  if (process.env.READER_GOLDEN === "update") { writeFileSync(GOLDEN, got); return; }
  assert.equal(got === readFileSync(GOLDEN, "utf8"), true, "the readings changed: if on purpose, regenerate (READER_GOLDEN=update) and read the diff");
});

test("the reading's numbers equal the entry's: every number of the entry is in the reading at its path, with its value", () => {
  for (const e of [...PACK.species, ...PACKS[0].species]) {
    const r = readEntry("species", e, { strict: false });
    const have = new Map(r.numbers.map((n) => [n.at, n.value]));
    // Every number of the entry is read out at its own path...
    for (const [, v, path] of numbersOf("species", e)) {
      const at = path.replace(/\[(\d+)\]/g, ".$1");
      assert.ok(have.has(at), `${e.id}: the reading has no number at ${at}`);
      assert.equal(have.get(at), v, `${e.id}: ${at}`);
    }
    // ...and every number the reading gives is the entry's own value at that path (dice and durations as written).
    for (const [at, v] of have) assert.deepEqual(at.split(".").reduce((o, k) => o?.[k], e), v, `${e.id}: ${at}`);
  }
  const r = read(ashBorn());
  assert.equal(r.kind, "species"); assert.equal(r.title, "Ash-born"); assert.equal(r.tier, "manual"); assert.equal(r.refused, false);
  assert.deepEqual(r.problems, []);
  assert.ok(r.numbers.some((n) => n.at === "speed" && n.value === 25 && n.unit === "feet"));
  assert.ok(r.numbers.some((n) => n.at === "features.0.level" && n.value === 1 && n.unit === "character level"));
  assert.ok(r.numbers.some((n) => n.at === "lineage.options.1.features.1.level" && n.value === 5 && n.unit === "character level"));
  const t = r.lines.join("\n");
  assert.match(t, /^"Ash-born", a species: a Humanoid, Medium, Speed 25 feet\./);
  assert.match(t, /"Hearth": the sheet picks one of 2, once/);
  assert.match(t, /Level 1: "Ember Tongue" \(tier manual: the DM plays it, and the engine only shows its text\)/);
  assert.match(t, /The engine does not do this; the DM does this: "You can speak with a fire/);
  assert.ok(!t.includes("They remember the fire") && !t.includes("ford fire"), "the DM's notes are not part of the reading");
  assert.ok(r.doesNot.some((x) => /Ember Tongue/.test(x)), "the manual trait is listed for the DM");
  assert.match(read(lampwing()).lines.join("\n"), /The character is a Fey, not a Humanoid/);
  assert.match(read(lampwing()).lines.join("\n"), /The sheet picks the size: Small or Medium \(Small when it names none\)/);
});

test("the reader has words for every key of a species, says when an entry would be refused, and never throws", () => {
  assert.deepEqual(Object.keys(SPECIES_FIELDS).sort(), ["ability", "checked", "dmNotes", "features", "id", "lineage", "name", "sizes", "source", "speed", "text", "tier", "type"]);
  const bad = read(ashBorn({ id: "dwarf" }));
  assert.equal(bad.refused, true); assert.match(bad.lines[0], /^REFUSED/);
  const odd = read({ ...ashBorn(), wings: 2 });
  assert.ok(odd.problems.some((x) => /wings/.test(x)));
  for (const junk of [null, 5, "x", [], {}, { id: ASH }, { ...ashBorn(), features: 5 }, { ...ashBorn(), lineage: 5 }, { ...ashBorn(), lineage: { name: "x", options: [null, 5] } }, { ...ashBorn(), features: [null, 5, { grants: 5 }] }, { ...ashBorn(), sizes: 5, speed: "x", type: 7, ability: 5 }]) {
    const r = readEntry("species", junk);
    assert.ok(Array.isArray(r.lines) && r.lines.length > 0);
  }
  // Every SRD species, made homebrew by hand in the values test, is read too; here as it stands, with no problem but the `checked` it claims.
  for (const e of PACKS[0].species) {
    const r = readEntry("species", e, { strict: false });
    assert.deepEqual(r.problems.filter((x) => !/checked is true/.test(x)), [], e.id);
  }
});
