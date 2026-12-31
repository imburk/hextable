// The table rule for spell materials (#2380; docs/specs/rules-expansion.md, Decision 8 and R12): `spell-materials`, `materials.js`, and every road to a cast.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity, SETTINGS } from "../src/engine.js";
import { slotsFor } from "../src/engine/rolls.js";
import { aiStep } from "../src/ai.js";
import { derive } from "../src/derive.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { materialsFor } from "../src/materials.js";
import { readEntry } from "../src/content/reader.js";
import { loadOf } from "../src/carrying.js";
import { readPriced, writePriced } from "../src/gearnames.js";
import { createHistory, mark } from "../src/history.js";
import { lineageStep } from "../src/lineage.js";
import { view, viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";
import { goblinAt, scene, standIn } from "./ai-casting-kit.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const must = (s, a, ctx = DM) => ok(apply(s, a, ctx)).events;
const gearEvents = (ev) => ev.filter((x) => x.type === "gear");
const manuals = (ev) => ev.filter((x) => x.type === "manual").map((x) => x.text);
const rule = (s, value) => must(s, { type: "setting", key: "spell-materials", value });

const sheet = (cls, more = {}) => ({ name: "Ilya", class: cls, level: 1, abilities: { str: 10, dex: 14, con: 12, int: 16, wis: 16, cha: 16 }, ...more });
// A game with one hero of `cls`, two friends and a goblin, out of a fight. The hero knows `spells`, has slots of every level and carries `gear`.
function game({ cls = "wizard", spells = [], gear = [], value = "track", seed = 11, more = {} } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["fighter", "rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const made = makeEntity(derive(sheet(cls)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  made.sheet = sheet(cls);
  Object.assign(made, { spells, gear: [...gear], slots: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2 }, name: "Ilya" }, more);
  s.entities.hero = made;
  must(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } });
  must(s, { type: "place", actor: "rogue", to: { q: 0, r: 1 } });
  must(s, { type: "place", actor: "m1", to: { q: 5, r: 0 } });
  s.entities.rogue.owner = "sam";
  if (value !== "ignore") rule(s, value);
  return s;
}
const hero = (s) => s.entities.hero;
const cast = (s, spell, more = {}, ctx = DM) => apply(s, { type: "cast", actor: "hero", spell, ...more }, ctx);
const dead = (s, id) => Object.assign(s.entities[id], { dead: true, hp: 0, diedAt: s.clock ?? 0 });
const need = (s, spell, opts) => materialsFor(s, hero(s), SPELLS[spell], opts);

test("the setting: ignore by default, and three choices", () => {
  assert.deepEqual(SETTINGS["spell-materials"], ["ignore", "focus-or-pouch", "track"]);
});

test("under ignore nothing is asked: the cast and its events are the same with and without materials", () => {
  const run = (gear, spell, more) => { const s = game({ value: "ignore", spells: [spell], gear }); dead(s, "fighter"); const r = ok(cast(s, spell, more)); return { events: r.events, gear: hero(s).gear, coins: hero(s).coins }; };
  for (const [spell, more] of [["web", { hex: { q: 4, r: 0 } }], ["revivify", { target: "fighter" }]]) {
    const a = run([], spell, more), b = run(["Component Pouch", "Diamond (300 GP)"], spell, more);
    assert.deepEqual(a.events, b.events);
    assert.deepEqual(b.gear, ["Component Pouch", "Diamond (300 GP)"]);
  }
});

test("a priced thing is written one way and read two, and a name with no price stays one", () => {
  assert.equal(writePriced("Diamond", 300, 2), "Diamond (300 GP) x2");
  assert.equal(writePriced("Diamond", 25000), "Diamond (25,000 GP)");
  for (const g of ["Diamond (300 GP)", "Diamond worth 300 GP", "Diamond (300+ GP)"]) assert.deepEqual(readPriced(g), { base: "Diamond", gp: 300, count: 1 });
  assert.deepEqual(readPriced("Diamond worth 1,000 GP x3"), { base: "Diamond", gp: 1000, count: 3 });
  assert.deepEqual(readPriced("Diamond (300 GP) x2"), { base: "Diamond", gp: 300, count: 2 });
  assert.deepEqual(readPriced("Diamond"), { base: "Diamond", gp: null, count: 1 });
});

test("a component with no price: a pouch serves every class, a focus its own", () => {
  const FOCUS = {
    bard: ["Lute", "Musical Instrument"], cleric: ["Holy Symbol", "Amulet", "Holy Symbol (emblem)"], paladin: ["Reliquary"], druid: ["Druidic Focus", "Yew Wand", "Druidic Focus (Quarterstaff)"],
    ranger: ["Sprig of Mistletoe"], sorcerer: ["Arcane Focus", "Crystal"], warlock: ["Orb"], wizard: ["Arcane Focus (wand)", "Staff", "Spellbook"],
  };
  const all = Object.values(FOCUS).flat();
  for (const [cls, list] of Object.entries(FOCUS)) {
    for (const value of ["focus-or-pouch", "track"]) {
      const s = game({ cls, value });
      const with_ = (gear) => { hero(s).gear = gear; return need(s, "web"); };
      assert.equal(with_([]).ok, false);
      assert.deepEqual(with_(["Component Pouch"]), { ok: true, why: "", needs: [], by: "pouch" });
      for (const g of list) assert.deepEqual(with_([g]), { ok: true, why: "", needs: [], by: "focus" }, `${cls}: ${g}`);
    }
    const s = game({ cls });
    const other = all.filter((g) => !list.includes(g)).filter((g) => !["sorcerer", "warlock", "wizard"].includes(cls) || !["Arcane Focus", "Crystal", "Orb", "Arcane Focus (wand)", "Staff"].includes(g))
      .filter((g) => !["druid", "ranger"].includes(cls) || !FOCUS.druid.concat(FOCUS.ranger).includes(g)).filter((g) => !["cleric", "paladin"].includes(cls) || !FOCUS.cleric.concat(FOCUS.paladin).includes(g));
    for (const g of other) { hero(s).gear = [g]; assert.equal(need(s, "web").ok, false, `${cls} may not use ${g}`); }
  }
  const s = game({ cls: "sorcerer" });
  assert.equal(need(s, "web").why, "Ilya needs a Component Pouch or an Arcane Focus to cast Web.");
  assert.equal(need(game({ cls: "wizard" }), "web").why, "Ilya needs a Component Pouch, an Arcane Focus or a Spellbook to cast Web.");
  assert.equal(need(game({ cls: "fighter" }), "web").why, "Ilya needs a Component Pouch to cast Web.");
});

test("a magic rod, staff or wand is an Arcane Focus, unless it lies on the ground", () => {
  const s = game({ cls: "wizard" });
  hero(s).sheet.items = [{ id: "i1", item: "wand-of-web" }];
  assert.equal(need(s, "web").by, "focus");
  hero(s).loose = [{ key: "item-i1", q: 0, r: 0 }];
  assert.equal(need(s, "web").ok, false);
});

test("several classes: the class the spell is cast with; where that is not known, any of them", () => {
  const s = game({ cls: "wizard", gear: ["Holy Symbol"] });
  hero(s).sheet = { classes: [{ class: "wizard", level: 1, spells: ["web"] }, { class: "cleric", level: 1, spells: ["bane"] }] };
  hero(s).castAbil = "int"; hero(s).spellAbil = { bane: "wis" };
  assert.equal(need(s, "web").ok, false);
  assert.equal(need(s, "bane").by, "focus");
  assert.equal(need(s, "sanctuary").by, "focus", "not prepared by either: the class whose list has it");
});

test("never a monster, and never from an item or by what needs no Material component", () => {
  const s = game({});
  assert.equal(materialsFor(s, s.entities.m1, SPELLS.web).ok, true);
  assert.equal(need(s, "web", { item: { name: "Scroll" } }).ok, true);
  assert.equal(need(s, "find-familiar", { via: { freeCast: { components: "none" } } }).ok, true);
  assert.equal(need(s, "find-familiar").ok, false);
  assert.equal(need(s, "fire-bolt").ok, true, "no Material component");
});

test("the cast action refuses before anything is spent", () => {
  for (const value of ["focus-or-pouch", "track"]) {
    const s = game({ value, spells: ["web"] }), before = JSON.stringify(s);
    const r = cast(s, "web", { hex: { q: 4, r: 0 } });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Ilya needs a Component Pouch, an Arcane Focus or a Spellbook to cast Web.");
    assert.equal(JSON.stringify(s), before);
    hero(s).gear = ["Component Pouch"];
    ok(cast(s, "web", { hex: { q: 4, r: 0 } }));
    assert.deepEqual(hero(s).gear, ["Component Pouch"]);
  }
});

test("Revivify: the diamond is found, taken once, and the DM is not told to take it again", () => {
  const s = game({ spells: ["revivify"], gear: ["Diamond"] });
  dead(s, "fighter");
  assert.equal(cast(s, "revivify", { target: "fighter" }).error, "Ilya needs a Diamond worth 300 GP or more to cast Revivify (the Diamond carried: its price is not written).");
  hero(s).gear = ["Diamond (50 GP)"];
  assert.equal(cast(s, "revivify", { target: "fighter" }).error, "Ilya needs a Diamond worth 300 GP or more to cast Revivify.");
  hero(s).gear = ["Diamond (1,000 GP)", "Diamonds (300 GP) x2", "Rope"];
  assert.deepEqual(need(s, "revivify"), { ok: true, why: "", needs: [{ item: "Diamond", gp: 300, count: 1, consumed: true, have: true }], by: null });
  const ev = ok(cast(s, "revivify", { target: "fighter" })).events;
  assert.deepEqual(hero(s).gear, ["Diamond (1,000 GP)", "Diamonds (300 GP)", "Rope"], "the cheapest that is enough");
  assert.deepEqual(gearEvents(ev), [{ type: "gear", id: "hero", item: "Diamonds (300 GP)", why: "spell", taken: true }]);
  assert.equal(s.entities.fighter.dead, false);
  assert.equal(manuals(ev).length, 1);                                  // #2391: one revival, one note
  assert.match(manuals(ev)[0], /The engine took Diamonds? \(300 GP\) from Ilya: the DM does not take it again\./);
  assert.ok(!manuals(ev).some((t) => /DM takes the diamond/.test(t)));
});

test("the revival spells leave their diamond to the table rule: no card text or note tells the DM to take one, and no reading speaks of old saves (#2388)", () => {
  for (const id of ["revivify", "raise-dead", "resurrection", "true-resurrection"]) {
    const sp = CONTENT.spells[id], reading = readEntry("spell", sp);
    assert.equal(sp.tier, "assist");
    assert.match(sp.text, /DM/);
    assert.doesNotMatch([sp.text, ...sp.effects.map((x) => x.manual ?? ""), ...reading.lines.filter((l) => !l.startsWith("Material component:") && !l.startsWith("Several of Diamond")), ...reading.doesNot].join("\n"), /diamond|saved|did not keep/i, id);
  }
  for (const [spell, gp] of [["raise-dead", 500], ["resurrection", 1000], ["true-resurrection", 25000]]) {
    const s = game({ cls: "cleric", spells: [spell], gear: [`Diamond (${gp} GP)`] });
    dead(s, "fighter");
    const ev = ok(cast(s, spell, { target: "fighter" })).events;
    assert.deepEqual(hero(s).gear, []);
    assert.ok(!manuals(ev).some((t) => /DM takes/.test(t)), spell);
  }
});

test("under focus-or-pouch a priced component is the DM's: the cast goes on and a note names it", () => {
  const s = game({ value: "focus-or-pouch", spells: ["revivify"] });
  dead(s, "fighter");
  assert.deepEqual(need(s, "revivify"), { ok: true, why: "", needs: [{ item: "Diamond", gp: 300, count: 1, consumed: true, have: null }], by: null });
  const ev = ok(cast(s, "revivify", { target: "fighter" })).events;
  assert.ok(manuals(ev).some((t) => t.includes("Revivify's Material component (a Diamond worth 300 GP or more, which the spell uses up) is not checked: the DM settles it.")));
  assert.deepEqual(gearEvents(ev), []);
});

test("Continual Flame: ruby dust by either name, divided, several entries adding up", () => {
  const s = game({ spells: ["continual-flame"], gear: ["Ruby Dust (20 GP)", "Powdered Ruby (20 GP)"] });
  assert.equal(cast(s, "continual-flame").error, "Ilya needs Ruby Dust worth 50 GP or more to cast Continual Flame.");
  hero(s).gear = ["Ruby Dust (20 GP)", "Powdered Ruby (100 GP)"];
  const ev = ok(cast(s, "continual-flame")).events;
  assert.deepEqual(hero(s).gear, ["Powdered Ruby (70 GP)"]);
  assert.equal(gearEvents(ev)[0].item, "Ruby Dust (50 GP)", "one stuff under two names is said once, by the first name carried");
  hero(s).gear = ["Ruby Dust (500 GP) x2"];
  ok(cast(s, "continual-flame"));
  assert.deepEqual(hero(s).gear, ["Ruby Dust (500 GP)", "Ruby Dust (450 GP)"]);
});

test("Warding Bond: two rings, kept", () => {
  const s = game({ cls: "cleric", spells: ["warding-bond"], gear: ["Platinum Ring (50 GP)"] });
  assert.equal(cast(s, "warding-bond", { target: "fighter" }).error, "Ilya needs 2 Platinum Rings worth 50 GP or more each to cast Warding Bond.");
  hero(s).gear = ["Platinum Ring (50 GP) x2"];
  const ev = ok(cast(s, "warding-bond", { target: "fighter" })).events;
  assert.deepEqual([hero(s).gear, gearEvents(ev)], [["Platinum Ring (50 GP) x2"], []]);
});

test("Gentle Repose: two Copper Pieces from the purse", () => {
  const s = game({ cls: "cleric", spells: ["gentle-repose"] });
  dead(s, "fighter");
  hero(s).coins = { cp: 1 };
  assert.equal(cast(s, "gentle-repose", { target: "fighter" }).error, "Ilya needs 2 Copper Pieces in the purse to cast Gentle Repose.");
  hero(s).coins = { cp: 5 };
  const ev = ok(cast(s, "gentle-repose", { target: "fighter" })).events;
  assert.deepEqual(hero(s).coins, { cp: 3 });
  const coins = { type: "coins", id: "hero", coins: { cp: 3 }, why: "spell", taken: { cp: 2 }, spell: "Gentle Repose" };
  assert.deepEqual(ev.filter((x) => x.type === "coins"), [coins]);
  assert.deepEqual(viewEvents(ev, s, SAM).filter((x) => x.type === "coins"), [coins]);
});

test("Magic Jar: any one of the three; True Resurrection: diamonds that add up; a note that is left goes to the DM", () => {
  const s = game({ spells: ["magic-jar"] });
  assert.equal(need(s, "magic-jar").why, "Ilya needs a Gem, Crystal or Reliquary worth 500 GP or more to cast Magic Jar.");
  for (const g of ["Gem (500 GP)", "Crystal (600 GP)", "Reliquary (500 GP)"]) { hero(s).gear = [g]; assert.equal(need(s, "magic-jar").ok, true, g); }
  hero(s).gear = ["Diamond (10,000 GP) x2", "Diamond (4,000 GP)"];
  assert.equal(need(s, "true-resurrection").why, "Ilya needs Diamonds worth 25,000 GP or more together to cast True Resurrection.");
  const t = game({ cls: "cleric", spells: ["true-resurrection"], gear: ["Diamond (1,000 GP)", "Diamond (10,000 GP) x2", "Diamond (5,000 GP)", "Ruby (90 GP)"] });
  dead(t, "fighter");
  const ev = ok(cast(t, "true-resurrection", { target: "fighter" })).events;
  assert.deepEqual(hero(t).gear, ["Diamond (1,000 GP)", "Ruby (90 GP)"]);
  assert.equal(gearEvents(ev).length, 1);
  const u = game({ spells: ["create-undead"], gear: ["Black Onyx Stone (150 GP)"] });
  u.entities.hero.spells = ["plane-shift"]; u.entities.hero.gear = ["Forked Metal Rod (250 GP)"];
  assert.ok(manuals(ok(cast(u, "plane-shift", { target: "hero" })).events).includes("Plane Shift: Attuned to a plane of existence."));
});

test("Clairvoyance and Scrying: any name that says focus, or one of the spell's own examples; Glyph: diamond dust is powdered diamond", () => {
  const s = game({ gear: ["Crystal Ball (1,000 GP)"] });
  assert.equal(need(s, "scrying").ok, true);
  assert.equal(need(s, "clairvoyance").ok, false);
  hero(s).gear = ["Glass Eye (100 GP)"];
  assert.equal(need(s, "clairvoyance").ok, true);
  hero(s).gear = ["Scrying Focus (1,000 GP)"];
  assert.deepEqual([need(s, "scrying").ok, need(s, "clairvoyance").ok], [true, true]);
  hero(s).gear = ["Diamond Dust (200 GP)"];
  assert.equal(need(s, "glyph-of-warding").ok, true);
  hero(s).gear = ["Powdered Diamond (100 GP)"];
  assert.equal(need(s, "stoneskin").ok, true);
});

test("Subtle Spell waives a component with no price that is not used up, and only that", () => {
  const s = game({});
  assert.equal(need(s, "web", { subtle: true }).ok, true);
  assert.equal(need(s, "revivify", { subtle: true }).ok, false);
  assert.equal(need(s, "chromatic-orb", { subtle: true }).ok, false, "a price, though not used up");
  const t = game({ cls: "sorcerer", spells: ["web", "revivify"], more: { uses: { "sorcery-points": 5 }, feats: [{ id: "subtle-spell", name: "Subtle Spell", metamagic: { id: "subtle", pool: "sorcery-points", cost: 1 } }] } });
  const r = cast(t, "web", { hex: { q: 4, r: 0 }, metamagic: ["subtle"] });
  assert.ok(r.ok, r.error);
  assert.match(cast(t, "web", { hex: { q: 4, r: 0 } }).error, /needs a Component Pouch/);
});

test("a ritual and a cantrip are asked too; a scroll is not", () => {
  const s = game({ spells: ["find-familiar", "identify", "light"] });
  assert.match(cast(s, "find-familiar", { ritual: true }).error, /Ilya needs Incense worth 10 GP or more to cast Find Familiar\./);
  assert.match(cast(s, "identify", { target: "hero", ritual: true }).error, /needs a Pearl worth 100 GP or more/);
  assert.match(cast(s, "light").error, /needs a Component Pouch/);
});

test("a countered cast keeps its slot, and its materials", () => {
  const s = game({ spells: ["stoneskin"], gear: ["Diamond Dust (100 GP)"] });
  const id = must(s, { type: "spawn", monster: "archmage", at: { q: 3, r: 0 }, name: "Warden" }).find((x) => x.type === "spawned").id;
  s.entities[id].reactions = { counterspell: "always" };
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) must(s, { type: "endTurn", actor: current(s) });
  let countered = false;
  for (let seed = 1; seed < 40 && !countered; seed++) {
    const t = structuredClone(s);
    t.rng = game({ seed }).rng;
    const ev = ok(cast(t, "stoneskin", { target: "hero" })).events;
    if (!ev.some((x) => x.type === "countered")) continue;
    countered = true;
    assert.deepEqual([hero(t).gear, hero(t).slots[4], gearEvents(ev)], [["Diamond Dust (100 GP)"], 2, []]);
  }
  assert.ok(countered);
});

test("a question put to a player in the middle of a cast: the material is taken exactly once, and undo gives it back", () => {
  const s = game({ spells: ["continual-flame"], gear: ["Ruby Dust (200 GP)"] });
  const foe = makeEntity(derive(sheet("wizard")).record, { id: "mage", kind: "pc", side: "foe", pos: { q: 3, r: 0, z: 0 }, owner: "sam" });
  Object.assign(foe, { spells: ["counterspell"], slots: { 3: 1 }, reactions: { counterspell: "ask" } });
  s.entities.mage = foe;
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) must(s, { type: "endTurn", actor: current(s) });
  const before = JSON.stringify(hero(s).gear), h = createHistory(), from = mark(s);
  ok(cast(s, "continual-flame", {}, PAT));
  assert.ok(s.pending, "the mage is asked");
  assert.equal(JSON.stringify(hero(s).gear), before, "nothing is taken while it waits");
  const copy = structuredClone(s);
  const a = { type: "react", prompt: s.pending.n, take: null };
  const ev = must(s, a, SAM);
  assert.deepEqual(hero(s).gear, ["Ruby Dust (150 GP)"]);
  assert.equal(gearEvents(ev).length, 1);
  assert.deepEqual(must(copy, a, SAM), ev, "a replay says the same");
  assert.deepEqual(hero(copy).gear, hero(s).gear);
  h.record(from, { type: "cast", actor: "hero", spell: "continual-flame" }, ev, s, DM);
  h.undo(s);
  assert.equal(JSON.stringify(hero(s).gear), before);
});

test("a Reaction spell the caster cannot pay for is not offered", () => {
  const s = game({ spells: ["feather-fall"] });
  assert.deepEqual(slotsFor(s, hero(s), SPELLS["feather-fall"]), []);
  hero(s).gear = ["Component Pouch"];
  assert.deepEqual(slotsFor(s, hero(s), SPELLS["feather-fall"]).slice(0, 2), [1, 2]);
  hero(s).gear = [];
  rule(s, "ignore");
  assert.ok(slotsFor(s, hero(s), SPELLS["feather-fall"]).length);
});

test("the AI playing a hero does not try a spell it has nothing for", () => {
  // The casting AI's own scene (ai-casting.test.js, "slots"): a level 17 wizard alone against three goblins.
  const casts = (gear, value) => {
    const s = scene("hex", (s) => {
      Object.assign(s.entities.wizard, { level: 17, spells: ["fireball"], slots: { 3: 3 }, attacks: [], gear });
      for (const id of ["fighter", "rogue", "cleric"]) must(s, { type: "remove", actor: id });
      for (const n of [0, 2, 4]) goblinAt(s, "wizard", 6, n);
    }, "wizard");
    if (value) rule(s, value);
    standIn(s, "wizard");
    return aiStep(s, "wizard")?.spell === "fireball";
  };
  assert.equal(casts([]), true, "under ignore");
  assert.equal(casts(["Component Pouch"], "track"), true);
  assert.equal(casts([], "track"), false);
});

test("a priced material weighs nothing and is not an unknown thing; an unpriced one is as before", () => {
  const l = loadOf({ id: "x", kind: "pc", size: "medium", abil: { str: 10 }, gear: ["Diamond (300 GP)", "Ruby Dust worth 50 GP x2", "Diamond", "Painting (20 GP)"] }, CONTENT);
  assert.deepEqual([l.pounds, l.unknown], [0, ["Diamond", "Painting (20 GP)"]]);
});

test("what another player is told is a gear event; the client reads the same from the hero's own view; a lineage says it was used", () => {
  const s = game({ spells: ["continual-flame"], gear: ["Ruby Dust (50 GP)"] });
  assert.deepEqual(materialsFor(view(s, PAT), view(s, PAT).entities.hero, "continual-flame"), materialsFor(s, hero(s), "continual-flame"));
  const before = structuredClone(hero(s)), ev = ok(cast(s, "continual-flame")).events;
  assert.deepEqual(viewEvents(ev, s, SAM).filter((x) => x.type === "gear"), [{ type: "gear", id: "hero", item: "Ruby Dust (50 GP)", why: "spell", taken: true }]);
  assert.deepEqual(viewEvents(ev, s, SAM).filter((x) => x.type === "manual" && x.partial), []);
  assert.equal(materialsFor(view(s, PAT), view(s, PAT).entities.hero, "continual-flame").ok, false);
  assert.deepEqual(lineageStep({ before, after: hero(s), events: ev }), [{ kind: "item", item: "item", why: "used" }]);
});

// ---------- review findings on R12 ----------
const feats = (cls, level, more = {}) => derive({ ...sheet(cls), level, ...more }).record.feats;

test("Divine Intervention needs no Material component: a costly Cleric spell is cast through it with nothing carried", () => {
  const s = game({ cls: "cleric", spells: ["raise-dead"], gear: ["Diamond (500 GP)"], more: { feats: feats("cleric", 10), uses: { "divine-intervention": 1 } } });
  hero(s).gear = [];
  dead(s, "fighter");
  assert.match(cast(s, "raise-dead", { target: "fighter" }).error, /needs a Diamond worth 500 GP/);
  const ev = ok(cast(s, "raise-dead", { target: "fighter", via: "divine-intervention" })).events;
  assert.deepEqual(gearEvents(ev), []);
  assert.equal(s.entities.fighter.dead, false);
});

test("Dragon Companion: Summon Dragon needs no Material component, with a slot", () => {
  const s = game({ cls: "sorcerer", spells: ["summon-dragon"] });
  const a = { point: { q: 2, r: 0 }, choice: "fire" };
  assert.match(cast(s, "summon-dragon", a).error, /needs an Object Engraved with a Dragon/);
  hero(s).feats = feats("sorcerer", 18, { subclass: "draconic" });
  assert.equal(need(s, "summon-dragon").ok, true);
  assert.deepEqual(need(s, "summon-dragon").needs, []);
  ok(cast(s, "summon-dragon", a));
});

test("Stoneskin from two part-used entries: the event says the whole value once, and no count of what is left", () => {
  const s = game({ spells: ["stoneskin"], gear: ["Diamond Dust (60 GP)", "Powdered Diamond (60 GP)"] });
  const ev = ok(cast(s, "stoneskin", { target: "hero" })).events;
  assert.deepEqual(gearEvents(ev), [{ type: "gear", id: "hero", item: "Diamond Dust (100 GP)", why: "spell", taken: true }]);
  assert.deepEqual(hero(s).gear, ["Powdered Diamond (20 GP)"]);
});

test("Raise Dead with a 500 GP and a 25,000 GP diamond: the cheap one is used, and the event names only it", () => {
  const s = game({ spells: ["raise-dead"], gear: ["Diamond (25,000 GP)", "Diamond (500 GP)"] });
  dead(s, "fighter");
  const ev = ok(cast(s, "raise-dead", { target: "fighter" })).events;
  assert.deepEqual(gearEvents(ev), [{ type: "gear", id: "hero", item: "Diamond (500 GP)", why: "spell", taken: true }]);
  assert.deepEqual(hero(s).gear, ["Diamond (25,000 GP)"]);
});

test("a count before the price is read: \"Diamond x2 (500 GP)\" is two of 500 GP", () => {
  assert.deepEqual(readPriced("Diamond x2 (500 GP)"), { base: "Diamond", gp: 500, count: 2 });
  assert.deepEqual(readPriced("2 Diamonds (500 GP)"), { base: "Diamonds", gp: 500, count: 2 });
  assert.deepEqual(readPriced("Diamond (500 GP) x3"), { base: "Diamond", gp: 500, count: 3 });
});

test("with nothing tracked, the note on a revival names the diamond of the spell that was cast (#2388)", () => {
  for (const [spell, worth] of [["revivify", "300"], ["raise-dead", "500"], ["resurrection", "1,000"]]) {
    const s = game({ cls: "cleric", spells: [spell], value: "ignore" });
    dead(s, "fighter");
    const said = manuals(ok(cast(s, spell, { target: "fighter" })).events);
    assert.ok(said.some((t) => t.includes(`it uses up a diamond worth ${worth} GP or more`)), `${spell}: ${said.join(" | ")}`);
  }
});
