// #1158: an ability score the engine keeps lowered. `{ abilityDrop: { ability, dice } }` (the Shadow's Draining Swipe) lowers the score, keeps the total as `abilLost`, kills at 0; a rebuild from the
// sheet keeps it; Greater Restoration gives it back (`cure` word `abilityScore`) and gives back a Hit Point maximum a single drain took (`maxLost`). Docs: docs/specs/rules-expansion.md, "Build notes: #1158".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { lowerMaxHp } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { carryPlay } from "../src/engine/sheets.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const swipe = () => CONTENT.monsters.shadow.actions.find((a) => a.id === "draining-swipe").effects[0].onHit;

// A shadow beside the wizard; the wizard's AC is too low to miss unless the die says 1; `prep(wizard, shadow, s)` sets the stage. Tries seeds until the Swipe lands.
function strike(prep) {
  for (let seed = 1; seed < 40; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
    ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
    ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM));
    const id = ok(apply(s, { type: "spawn", monster: "shadow", at: { q: 1, r: 0 } }, DM)).events[0].id, w = s.entities.wizard;
    Object.assign(w, { hp: 300, maxHp: 300, ac: -50 });
    prep?.(w, s);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    const r = ok(apply(s, { type: "act", actor: id, action: "draining-swipe", target: "wizard" }, DM));
    if (r.events.some((e) => e.type === "abilDrop" || (e.type === "died" && e.id === "wizard"))) return { s, r, w, id };
  }
  assert.fail("no seed landed the Swipe");
}

test("the data: the Swipe has the step after its damage; the linter and the reader take it; the rising stays manual", () => {
  const h = swipe();
  assert.deepEqual(h.find((x) => "abilityDrop" in x), { abilityDrop: { ability: "str", dice: "1d4" } });
  assert.ok(h.findIndex((x) => "abilityDrop" in x) > h.findIndex((x) => "damage" in x));
  assert.match(h.find((x) => "manual" in x).manual, /rises as a Shadow/);
  assert.doesNotMatch(h.find((x) => "manual" in x).manual, /Strength/);
  const spell = { ...SPELLS["inflict-wounds"]?.def ?? SPELLS["cure-wounds"].def };
  const mk = (a) => ({ ...spell, effects: [{ attack: "melee", kind: "spell", onHit: [{ damage: "1d6", type: "necrotic" }, { abilityDrop: a }] }] });
  const lint = (a) => lintEntry("spells", mk(a), { strict: false }).join();
  assert.doesNotMatch(lint({ ability: "str", dice: "1d4" }), /abilityDrop/);
  for (const bad of [{ ability: "luck", dice: "1d4" }, { ability: "str", dice: "1d4+1" }, { ability: "str", dice: "99d4" }, { ability: "str" }, "str"]) assert.match(lint(bad), /abilityDrop/, JSON.stringify(bad));
  assert.match(JSON.stringify(readEntry("monster", CONTENT.monsters.shadow, {})), /Strength score decreases by 1d4/);
});

test("a hit lowers the score by the dice, keeps the total, and the modifier follows", () => {
  const { r, w } = strike((w) => { w.abil.str = 18; });
  const ev = r.events.find((e) => e.type === "abilDrop");
  assert.ok(ev.amount >= 1 && ev.amount <= 4, "1d4");
  assert.equal(w.abil.str, 18 - ev.amount);
  assert.equal(ev.score, w.abil.str);
  assert.deepEqual(w.abilLost, { str: ev.amount });
  assert.ok(!w.dead);
});

test("a score taken to 0 kills: the creature dies, whatever its Hit Points", () => {
  const { r, w } = strike((w) => { w.abil.str = 1; });
  assert.equal(w.abil.str, 0);
  assert.equal(w.dead, true);
  assert.ok(r.events.some((e) => e.type === "died" && e.id === "wizard"));
  assert.deepEqual(w.abilLost, { str: 1 }, "no more than it had");
});

test("a rebuild from the sheet keeps the reduction; a hand-typed record's scores stand", () => {
  const s = newGame(7), e = s.entities.fighter;
  e.abil.str = 12; e.abilLost = { str: 3, dex: 1 }; Object.assign(e, { maxLost: 4, maxLostHits: 1, maxHp: 30 });
  const fresh = structuredClone(e); fresh.abil = { ...e.abil, str: 15, dex: 14 }; fresh.maxHp = 50; delete fresh.maxLost; delete fresh.abilLost; delete fresh.maxLostHits;
  carryPlay(e, fresh, {}, {});                                   // with a sheet: its scores, less the reduction
  assert.equal(fresh.abil.str, 12); assert.equal(fresh.abil.dex, 13);
  assert.deepEqual(fresh.abilLost, { str: 3, dex: 1 });
  assert.equal(fresh.maxLostHits, 1);
  const typed = structuredClone(e); typed.abil = { ...e.abil, str: 12 }; delete typed.abilLost;
  carryPlay(e, typed, {});                                        // a typed record: the shown scores stand
  assert.equal(typed.abil.str, 12);
  assert.deepEqual(typed.abilLost, { str: 3, dex: 1 });
  const low = structuredClone(e); low.abil = { ...e.abil, str: 2 }; delete low.abilLost;
  carryPlay(e, low, {}, {});                                      // never below 1 from a rebuild
  assert.equal(low.abil.str, 1); assert.equal(low.abilLost.str, 1);
  const plain = structuredClone(s.entities.rogue), fresh2 = structuredClone(plain);
  carryPlay(plain, fresh2, {}, {});
  assert.equal(fresh2.abilLost, undefined);
});

// Greater Restoration: the cleric casts it on the fighter.
function restore(choice, prep) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } }, DM));
  const c = s.entities.cleric, f = s.entities.fighter;
  Object.assign(c, { slots: { 5: 2 }, slotsMax: { 5: 2 } }); c.spells.push("greater-restoration");
  Object.assign(f, { maxHp: 40, hp: 40 });
  prep(f, s);
  const r = apply(s, { type: "cast", actor: "cleric", spell: "greater-restoration", target: "fighter", slot: 5, choice }, DM);
  return { r: ok(r), f, s };
}

test("Greater Restoration, ability score: the one reduction is given back whole", () => {
  const { r, f } = restore("ability-score", (f) => { f.abil.str = 10; f.abilLost = { str: 4 }; });
  assert.equal(f.abil.str, 14);
  assert.equal(f.abilLost, undefined);
  assert.ok(r.events.some((e) => e.type === "abilDrop" && e.id === "fighter" && e.amount === -4));
});

test("Greater Restoration, ability score: with reductions to several the engine changes nothing and tells the DM; with none it passes over", () => {
  const { r, f } = restore("ability-score", (f) => { f.abil.str = 10; f.abil.dex = 10; f.abilLost = { str: 4, dex: 2 }; });
  assert.equal(f.abil.str, 10); assert.deepEqual(f.abilLost, { str: 4, dex: 2 });
  assert.ok(r.events.some((e) => e.type === "manual" && /several ability scores/.test(e.text)));
  const none = restore("ability-score", () => {});
  assert.ok(!none.r.events.some((e) => e.type === "abilDrop"));
});

test("Greater Restoration, Hit Point maximum: one drain's pool is given back; two are the DM's", () => {
  const one = restore("hit-point-maximum", (f, s) => { lowerMaxHp(s, [], f, 9, true); });
  assert.equal(one.f.maxLost, undefined); assert.equal(one.f.maxLostHits, undefined);
  assert.equal(one.f.maxHp, 40); assert.equal(one.f.hp, 31, "Hit Points are not raised");
  assert.ok(one.r.events.some((e) => e.type === "maxHp" && e.maxHp === 40));
  const two = restore("hit-point-maximum", (f, s) => { lowerMaxHp(s, [], f, 9, true); lowerMaxHp(s, [], f, 5, true); });
  assert.equal(two.f.maxHp, 26); assert.equal(two.f.maxLost, 14); assert.equal(two.f.maxLostHits, 2);
  assert.ok(two.r.events.some((e) => e.type === "manual" && /2 separate drains, 14 in all/.test(e.text)));
  const old = restore("hit-point-maximum", (f) => { f.maxHp = 31; f.maxLost = 9; });      // a pool from before the count was kept: one
  assert.equal(old.f.maxHp, 40);
});

test("a pool that was given back by a rest leaves no count behind it", () => {
  const s = newGame(5), f = s.entities.fighter;
  lowerMaxHp(s, [], f, 6, true);
  delete f.maxLost; f.maxHp += 6;                                  // a Long Rest (rests.js) clears the pool and not the count
  lowerMaxHp(s, [], f, 3, true);
  assert.equal(f.maxLostHits, 1, "a new drain starts the count again");
});

test("Greater Restoration, ability score: no score past 30 if a record raised it since", () => {
  const { f } = restore("ability-score", (f) => { f.abil.str = 29; f.abilLost = { str: 4 }; });
  assert.equal(f.abil.str, 30);
  assert.equal(f.abilLost, undefined);
});
