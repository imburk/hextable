// #1060: what else grows with a higher slot. `higher.duration` (a table by slot level: Hunter's Mark, Dominate Beast, Dominate Monster), `higher.slot.size` (feet added to an area's size per slot level:
// Fog Cloud, Confusion) and `higher.slot.allDamage` (the dice grow every damage step: Flame Strike). Docs: docs/specs/rules-expansion.md, "A higher slot grows more". Every cast goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { scaleSteps, durationAt, areaAt } from "../src/effects.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { castReaction, castOnHit } from "../src/engine/resolve.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const text = (def) => JSON.stringify(readEntry("spell", def, {}));

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 40; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", -6, 0], ["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const all = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 9, 8: 9, 9: 9 };
  Object.assign(s.entities.cleric, { slots: { ...all }, slotsMax: { ...all } });
  s.entities.cleric.spells.push("hunters-mark", "dominate-beast", "dominate-monster", "fog-cloud", "confusion", "flame-strike");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 80;
  return s;
}
function foe(s, name = "Foe", q = 6, r = 0, monster = "goblin-warrior") {
  ok(apply(s, { type: "spawn", monster, at: { q, r }, name }, DM));
  const e = Object.values(s.entities).find((x) => x.name === name); e.hp = e.maxHp = 900; return e;
}
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 30 && current(s) !== "cleric"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
}
const lasts = (s, name) => s.effects.find((x) => x.name === name)?.lasts;

// ---------- 1. duration by slot level ----------
test("durationAt: the entry at the highest level no higher than the slot, the spell's own below the first", () => {
  const hm = SPELLS["hunters-mark"].def, db = SPELLS["dominate-beast"].def, dm = SPELLS["dominate-monster"].def;
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((l) => durationAt(hm, l)), ["1 hour", "1 hour", "8 hours", "8 hours", "24 hours", "24 hours"]);
  assert.deepEqual([4, 5, 6, 7, 8, 9].map((l) => durationAt(db, l)), ["1 minute", "10 minutes", "1 hour", "8 hours", "8 hours", "8 hours"]);
  assert.deepEqual([8, 9].map((l) => durationAt(dm, l)), ["1 hour", "8 hours"]);
  assert.equal(durationAt(SPELLS["magic-circle"].def, 5), "3 hours", "slot.hours still works");
});

test("Hunter's Mark through apply: 1 hour at 1 and 2, 8 hours at 3 and 4, 24 hours from 5", () => {
  for (const [slot, want] of [[1, "1 hour"], [2, "1 hour"], [3, "8 hours"], [4, "8 hours"], [5, "24 hours"], [9, "24 hours"]]) {
    const s = field(); foe(s); ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
    for (let i = 0; i < 30 && current(s) !== "cleric"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    ok(apply(s, { type: "cast", actor: "cleric", spell: "hunters-mark", target: Object.values(s.entities).find((x) => x.name === "Foe").id, slot }, DM));
    assert.equal(lasts(s, "Hunter's Mark"), want, `slot ${slot}`);
  }
});

test("Dominate Beast and Dominate Monster through apply, at their own slot and each boundary", () => {
  for (const [slot, want] of [[4, "1 minute"], [5, "10 minutes"], [6, "1 hour"], [7, "8 hours"], [8, "8 hours"]]) {
    const s = field(); foe(s, "Wolf", 6, 0, "wolf"); fight(s);
    const r = apply(s, { type: "cast", actor: "cleric", spell: "dominate-beast", target: Object.values(s.entities).find((x) => x.name === "Wolf").id, slot }, DM);
    ok(r);
    assert.equal(lasts(s, "Dominate Beast"), want, `Dominate Beast at ${slot}`);
  }
  for (const [slot, want] of [[8, "1 hour"], [9, "8 hours"]]) {
    const s = field(); foe(s); fight(s);
    ok(apply(s, { type: "cast", actor: "cleric", spell: "dominate-monster", target: Object.values(s.entities).find((x) => x.name === "Foe").id, slot }, DM));
    assert.equal(lasts(s, "Dominate Monster"), want, `Dominate Monster at ${slot}`);
  }
});

test("Extended Spell doubles the duration of the slot cast, not the spell's own (24 hours at most)", () => {
  const A = { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 };
  const sheet = { name: "Jed", class: "sorcerer", level: 15, subclass: "draconic", abilities: A, skills: ["arcana", "insight"], choices: { metamagic: ["distant", "extended"], "elemental-affinity": "fire", "metamagic-10": ["subtle", "twinned"] }, spells: ["fire-bolt", "fireball", "hold-person"] };
  for (const [slot, want] of [[1, "2 hours"], [3, "16 hours"], [5, "24 hours"]]) {
    const s = newGame(7);
    for (const id of Object.keys(s.entities)) if (!["rogue", "fighter", "m1", "m2"].includes(id)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
    s.settings.autoEngage = false;
    s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
    ok(apply(s, { type: "place", actor: "m1", to: { q: 6, r: 0 } }, DM));
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
    s.entities.hero.spells.push("hunters-mark");
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 9 }, DM));
    for (let i = 0; i < 30 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    ok(apply(s, { type: "cast", actor: "hero", spell: "hunters-mark", target: "m1", slot, metamagic: ["extended"] }, DM));
    assert.equal(lasts(s, "Hunter's Mark"), want, `slot ${slot}`);
  }
});

test("higher.duration: the lint holds keys above the spell's level, to 9, in rising durations, on a spell that lasts", () => {
  const d = SPELLS["dominate-beast"].def;
  assert.deepEqual(lint(d), []);
  const bad = (higher, re) => { const p = lint({ ...d, higher }); assert.ok(p.some((x) => re.test(x)), `${re}: ${p.join(" | ")}`); };
  bad({ duration: { 4: "10 minutes" } }, /not a slot level above/);
  bad({ duration: { 10: "10 minutes" } }, /not a slot level above/);
  bad({ duration: { 5: "1 minute" } }, /not longer/);
  bad({ duration: { 5: "1 hour", 6: "10 minutes" } }, /not longer/);
  bad({ duration: { 5: "instant" } }, /duration like/);
  bad({ duration: {} }, /table by slot level/);
  bad({ duration: { 5: "10 minutes" }, slot: { hours: 1 } }, /use one/);
  assert.ok(lint({ ...d, duration: "instant", higher: { duration: { 5: "10 minutes" } } }).length, "an instant spell has no duration to grow");
  assert.ok(lint({ ...d, duration: "until dispelled", higher: { duration: { 5: "10 minutes" } } }).length);
});

// ---------- 2. area size ----------
test("areaAt: size grows per slot level above the spell's own, and the spell's area is not changed", () => {
  const fc = SPELLS["fog-cloud"].def, cf = SPELLS["confusion"].def;
  assert.deepEqual([1, 2, 3, 9].map((l) => areaAt(fc, fc.target.area, l).size), [20, 40, 60, 180]);
  assert.deepEqual([4, 5, 6, 9].map((l) => areaAt(cf, cf.target.area, l).size), [10, 15, 20, 35]);
  assert.equal(fc.target.area.size, 20); assert.equal(cf.target.area.size, 10);
});

test("Fog Cloud through apply: the cells, the lasting terrain and its area grow with the slot (and a lower cast after is not left wide)", () => {
  const cells = [];
  for (const slot of [1, 2, 3]) {
    const s = field();
    const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "fog-cloud", hex: { q: 8, r: 0 }, slot }, DM));
    const fx = s.effects.find((x) => x.name === "Fog Cloud");
    assert.equal(fx.terrain.area.size, 20 * slot, `slot ${slot}: the terrain area`);
    assert.equal(fx.terrain.hexes.length, r.events.find((e) => e.type === "cast").hexes.length);
    cells.push(fx.terrain.hexes.length);
  }
  assert.ok(cells[0] < cells[1] && cells[1] < cells[2], cells.join());
  const s = field();
  ok(apply(s, { type: "cast", actor: "cleric", spell: "fog-cloud", hex: { q: 8, r: 0 }, slot: 3 }, DM));
  assert.equal(SPELLS["fog-cloud"].area.size, 20, "the shared profile is unchanged");
  const t = field();
  ok(apply(t, { type: "cast", actor: "cleric", spell: "fog-cloud", hex: { q: 8, r: 0 }, slot: 1 }, DM));
  assert.equal(t.effects.find((x) => x.name === "Fog Cloud").terrain.area.size, 20);
});

test("Confusion through apply: foes 2, 3 and 4 hexes (10, 15 and 20 feet) from the centre are caught from slots 4, 5 and 6", () => {
  const caught = (slot) => {
    const s = field(); foe(s, "A", 10, 0); foe(s, "B", 11, 0); foe(s, "C", 12, 0); fight(s);
    const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "confusion", hex: { q: 8, r: 0 }, slot }, DM));
    return r.events.find((e) => e.type === "cast").targets.length;
  };
  assert.deepEqual([4, 5, 6, 7].map(caught), [1, 2, 3, 3]);
});

test("higher.slot.size: the lint", () => {
  const fc = SPELLS["fog-cloud"].def;
  assert.deepEqual(lint(fc), []);
  const bad = (def, re) => { const p = lint(def); assert.ok(p.some((x) => re.test(x)), `${re}: ${p.join(" | ")}`); };
  bad({ ...fc, higher: { slot: { size: 7 } } }, /multiple of 5/);
  bad({ ...fc, higher: { slot: { size: 0 } } }, /positive whole number/);
  bad({ ...fc, higher: { slot: { size: 200 } } }, /over 1,000 feet/);
  bad({ ...fc, target: { creature: { count: 1 } }, higher: { slot: { size: 5 } } }, /one area of a size/);
  bad({ ...fc, target: { area: { shape: "sphere", size: 10, space: "large" } }, higher: { slot: { size: 5 } } }, /one area of a size/);
  bad({ ...fc, higher: { slot: { size: 5, grow: 1 } } }, /not something a spell can grow by/);
});

// ---------- 3. dice per damage step ----------
test("Flame Strike through apply: fire and radiant each have 5 dice at 5, and one more for each level above", () => {
  for (const [slot, dice] of [[5, 5], [6, 6], [7, 7], [9, 9]]) {
    const s = field(); foe(s); fight(s);
    const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "flame-strike", hex: { q: 6, r: 0 }, slot }, DM));
    const dmg = r.events.filter((e) => e.type === "damage");
    const by = Object.fromEntries(dmg.map((e) => [e.dtype, e.dice.length]));
    assert.deepEqual(by, { fire: dice, radiant: dice }, `slot ${slot}`);
  }
});

test("scaleSteps with allDamage: every damage step outside an eachTurn, the first-only behaviour kept for every spell without the flag", () => {
  const fs = SPELLS["flame-strike"].def;
  const dice = (sl) => { const out = []; const walk = (l) => l.forEach((st) => { if ("damage" in st) out.push(st.damage); for (const k of ["onFail", "onSuccess", "onHit"]) if (st[k]) walk(st[k]); }); walk(scaleSteps(fs, 11, sl).steps); return out; };
  assert.deepEqual(dice(5), ["5d6", "5d6"]); assert.deepEqual(dice(8), ["8d6", "8d6"]);
  assert.equal(scaleSteps(fs, 11, 8).unscaled, null);
  // The spells that grow by `slot.damage` with two or more damage steps and no flag still grow the first only (#1060 lists them).
  const ice = SPELLS["ice-storm"].def, a = scaleSteps(ice, 11, 6).steps, grown = [];
  (function w(l) { for (const st of l) { if ("damage" in st) grown.push(st.damage); for (const k of ["onFail", "onSuccess"]) if (st[k]) w(st[k]); } })(a);
  assert.deepEqual(grown, ["4d10", "4d6"], "Ice Storm: bludgeoning grows, cold does not");
  for (const id of ["divine-smite", "searing-smite", "conjure-elemental", "acid-arrow", "ice-storm"]) assert.ok(!SPELLS[id].def.higher.slot.allDamage, id);
});

test("higher.slot.allDamage: the lint wants damage, two plain-dice steps of the dice's size", () => {
  const fs = SPELLS["flame-strike"].def, ice = SPELLS["ice-storm"].def;
  assert.deepEqual(lint(fs), []);
  const bad = (def, re) => { const p = lint(def); assert.ok(p.some((x) => re.test(x)), `${re}: ${p.join(" | ")}`); };
  bad({ ...fs, higher: { slot: { allDamage: true } } }, /needs `damage`/);
  bad({ ...fs, higher: { slot: { damage: "1d6", allDamage: false } } }, /true, or left out/);
  bad({ ...fs, higher: { slot: { damage: "1d8", allDamage: true } } }, /same size/);
  bad({ ...ice, higher: { slot: { damage: "1d10", allDamage: true } } }, /same size/);
  bad({ ...SPELLS["fireball"].def, higher: { slot: { damage: "1d6", allDamage: true } } }, /two or more damage steps/);
});

// ---------- the reader, the entries ----------
test("the reader says each new key in words", () => {
  assert.match(text(SPELLS["hunters-mark"].def), /it lasts longer: 8 hours from a slot of level 3 and 24 hours from a slot of level 5/);
  assert.match(text(SPELLS["fog-cloud"].def), /the area's size \(20 feet\) grows by 20 feet for each level above 1st/);
  assert.match(text(SPELLS["confusion"].def), /the area's size \(10 feet\) grows by 5 feet for each level above 4th/);
  assert.match(text(SPELLS["flame-strike"].def), /to every damage step, not only the first \(5d6 fire and 5d6 radiant\)/);
  for (const id of ["hunters-mark", "dominate-beast", "dominate-monster", "fog-cloud", "confusion", "flame-strike"]) assert.deepEqual(readEntry("spell", SPELLS[id].def, {}).problems ?? [], [], id);
});

test("the six entries: tiers and what they now say", () => {
  const tier = Object.fromEntries(["hunters-mark", "dominate-beast", "dominate-monster", "fog-cloud", "confusion", "flame-strike"].map((id) => [id, SPELLS[id].def.tier]));
  assert.deepEqual(tier, { "hunters-mark": "assist", "dominate-beast": "assist", "dominate-monster": "assist", "fog-cloud": "assist", confusion: "assist", "flame-strike": "auto" });
});

// ---------- the other two ways a spell is cast: as a Reaction, and with a hit (engine/resolve.js) ----------
test("a spell with higher.duration cast as a Reaction or with a hit takes the duration of its slot", () => {
  for (const [slot, want] of [[1, "1 hour"], [3, "8 hours"], [5, "24 hours"]]) {
    const s = field(); const f = foe(s); fight(s);
    const e = s.entities.cleric, ev = [];
    castReaction(s, e, SPELLS["hunters-mark"], slot, "test", undefined, ev, [f.id]);
    assert.equal(lasts(s, "Hunter's Mark"), want, `reaction, slot ${slot}`);
    const t = field(); const g = foe(t); fight(t);
    castOnHit(t, t.entities.cleric, g, SPELLS["hunters-mark"], { slot }, []);
    assert.equal(lasts(t, "Hunter's Mark"), want, `on a hit, slot ${slot}`);
  }
});

// ---------- the lint agrees with the engine ----------
test("higher.slot.size is refused where it would not grow the area (an Emanation of difficult ground); allDamage counts a zone's steps too", () => {
  const fc = SPELLS["fog-cloud"].def;
  const p = lint({ ...fc, terrain: { difficult: "foes", size: 15 }, higher: { slot: { size: 5 } } });
  assert.ok(p.some((x) => /does not grow the Emanation/.test(x)), p.join(" | "));
  const fs = SPELLS["flame-strike"].def;
  const one = { ...fs, effects: [{ save: "dex", half: true, onFail: [{ damage: "5d6", type: "fire" }] }], zone: { on: ["enter"], effects: [{ save: "dex", half: true, onFail: [{ damage: "5d6", type: "radiant" }] }] } };
  assert.ok(!lint(one).some((x) => /two or more damage steps/.test(x)), "one step in the spell and one in its zone are two");
  const odd = { ...one, zone: { on: ["enter"], effects: [{ save: "dex", half: true, onFail: [{ damage: "5d8", type: "radiant" }] }] } };
  assert.ok(lint(odd).some((x) => /same size/.test(x)), "a zone's step of other dice is refused");
});
