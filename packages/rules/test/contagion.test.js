// #1197: Contagion's chosen ability (Disadvantage on its saves while Poisoned) and the Constitution save an effect must beat to end the Poisoned. docs/specs/rules-expansion.md, "Build notes: #1197".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { cure } from "../src/engine/rolls.js";
import { effectsOf } from "../src/durations.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -2, r: 0 } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("contagion", "lesser-restoration", "greater-restoration");
  s.entities.wizard.abil.int = 30;
  return s;
}
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
}
function sick(choice = "wis") {
  const s = field();
  const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at: { q: 1, r: 0 } }, DM)).events[0].id, wolf = s.entities[id];
  wolf.hp = wolf.maxHp = 400; wolf.abil.con = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", slot: 5, targets: [id], target: id, choice }, DM));
  if (!wolf.cond.poisoned) 
  assert.ok(wolf.cond.poisoned, "poisoned by the failed save");
  return { s, wolf };
}
const fx = (s) => effectsOf(s).find((x) => x.name === "Contagion");
const partOf = (s) => fx(s).parts.find((p) => p.cond === "poisoned");
const dis = (s, t, abil) => modifiers(s, t, "save", { target: t, ability: abil }, "").disadvantage.length > 0;
const saves = (ev) => ev.filter((x) => x.type === "save");
// Play on to the wizard's next turn (the wolf's turn end rolls its tally save: the part's DC is set to what the test wants after this).
const again = (s) => { ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };
const cast = (s, spell, target, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell, slot: 5, targets: [target.id], target: target.id, ...extra }, DM);

test("Contagion lints and reads clean, and is auto", () => {
  const d = SPELLS.contagion.def;
  assert.deepEqual(lintEntry("spells", d, { strict: false }), []);
  assert.equal(d.tier, "auto");
  const text = JSON.stringify(readEntry("spell", d, {}));
  assert.match(text, /succeed on a Constitution saving throw/);
  assert.match(text, /only while the creature has the Poisoned condition/);
});

test("the chosen ability's saves are at Disadvantage while Poisoned, and the others are not", () => {
  const { s, wolf } = sick("wis");
  assert.ok(dis(s, wolf, "wis"));
  for (const a of ["str", "dex", "con", "int", "cha"]) assert.ok(!dis(s, wolf, a), a);
});

test("the Disadvantage goes when the Poisoned does: the tally's three successes", () => {
  const s = field();
  const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at: { q: 1, r: 0 } }, DM)).events[0].id, wolf = s.entities[id];
  wolf.hp = wolf.maxHp = 400; wolf.abil.con = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", slot: 5, targets: [id], target: id, choice: "wis" }, DM));
  assert.ok(dis(s, wolf, "wis"));
  partOf(s).dc = -99;
  for (let i = 0; i < 80 && wolf.cond.poisoned; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(wolf.cond.poisoned, undefined, "three successes end it");
  assert.ok(!dis(s, wolf, "wis"));
});

test("a cast with no choice, or a bad one, is refused and changes nothing", () => {
  for (const choice of [undefined, "luck", "attacks"]) {
    const s = field();
    const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at: { q: 1, r: 0 } }, DM)).events[0].id;
    const before = JSON.stringify(s);
    const r = cast(s, "contagion", s.entities[id], choice === undefined ? {} : { choice });
    assert.ok(!r.ok);
    assert.equal(JSON.stringify(s), before);
  }
});

test("Lesser Restoration rolls a Constitution save: a failure leaves the Poisoned and the Disadvantage", () => {
  const { s, wolf } = sick("wis");
  partOf(s).dc = 99; again(s); partOf(s).cdc = 99;
  const r = ok(cast(s, "lesser-restoration", wolf, { slot: 2, choice: "poisoned" }));
  const sv = saves(r.events).filter((x) => x.id === wolf.id);
  assert.equal(sv.length, 1);
  assert.equal(sv[0].abil, "con");
  assert.equal(sv[0].success, false);
  assert.ok(wolf.cond.poisoned);
  assert.ok(dis(s, wolf, "wis"));
  assert.ok(fx(s));
});

test("Lesser Restoration: a success ends the Poisoned and the Disadvantage", () => {
  const { s, wolf } = sick("wis");
  partOf(s).dc = 99; again(s); partOf(s).cdc = -99;
  const r = ok(cast(s, "lesser-restoration", wolf, { slot: 2, choice: "poisoned" }));
  assert.equal(saves(r.events).filter((x) => x.id === wolf.id).length, 1);
  assert.equal(wolf.cond.poisoned, undefined);
  assert.ok(!dis(s, wolf, "wis"));
});

test("the DM's removal ends it with no save", () => {
  const { s, wolf } = sick("wis");
  partOf(s).cdc = 99;
  const r = ok(apply(s, { type: "condition", actor: wolf.id, condition: "poisoned", on: false }, DM));
  assert.equal(saves(r.events).length, 0);
  assert.equal(wolf.cond.poisoned, undefined);
  assert.ok(!dis(s, wolf, "wis"));
});

const A = { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 };
// A paladin beside a wolf that Contagion has poisoned; the paladin's turn is come.
function laid(win) {
  const s = field();
  s.entities.hero = makeEntity(derive({ name: "Ka", class: "paladin", level: 5, subclass: undefined, abilities: A, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] }).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 1, z: 0 } });
  const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at: { q: 1, r: 0 } }, DM)).events[0].id, wolf = s.entities[id];
  wolf.hp = wolf.maxHp = 400; wolf.abil.con = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", slot: 5, targets: [id], target: id, choice: "wis" }, DM));
  assert.ok(wolf.cond.poisoned);
  partOf(s).dc = 99; partOf(s).cdc = win ? -99 : 99;
  for (let i = 0; i < 40 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  return { s, wolf };
}
test("Lay on Hands on a Contagion-poisoned target rolls the save: a failure keeps both and the points stay spent, a success ends both", () => {
  for (const win of [false, true]) {
    const { s, wolf } = laid(win), hero = s.entities.hero, pool = hero.uses["lay-on-hands"];
    const r = ok(apply(s, { type: "feature", actor: "hero", feature: "lay-on-hands", target: wolf.id, cure: ["poisoned"] }, DM));
    assert.equal(saves(r.events).filter((x) => x.id === wolf.id).length, 1);
    assert.equal(!!wolf.cond.poisoned, !win);
    assert.equal(dis(s, wolf, "wis"), !win);
    assert.equal(hero.uses["lay-on-hands"], pool - 5, "the points are spent either way");
    assert.equal(r.events.filter((x) => x.type === "condEnd" && x.id === wolf.id).length, win ? 1 : 0);
  }
});
test("the DM's immunity edit ends it with no save and no RNG draw", () => {
  const { s, wolf } = sick("wis");
  partOf(s).cdc = 99;
  const rng = JSON.stringify(s.rng);
  const ev = [];
  cure(s, wolf, ["poisoned"], ev, true);
  assert.equal(saves(ev).length, 0);
  assert.equal(JSON.stringify(s.rng), rng);
  assert.equal(wolf.cond.poisoned, undefined);
  assert.ok(!dis(s, wolf, "wis"));
});
