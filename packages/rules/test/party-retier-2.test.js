// #1289: the party spells the vocabulary now says exactly: Shining Smite (a hit spell), Hex (a longer duration from a higher slot), Blindness/Deafness (the caster's choice),
// Moonbeam (its Dim Light) and Beacon of Hope (Advantage on Death Saving Throws). Every cast goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { lightAt } from "../src/sight.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const live = (s, spell) => s.effects.find((fx) => fx.spell === spell);

function field(spells, seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -3, 0], ["rogue", -3, 2], ["cleric", -2, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const all = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...all }, slotsMax: { ...all }, hp: 80, maxHp: 80 });
  s.entities.wizard.spells.push(...spells);
  s.entities.cleric.spells.push(...spells);
  return s;
}
const foe = (s, q = 2, r = 0) => { const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id; s.entities[id].hp = s.entities[id].maxHp = 400; return s.entities[id]; };
const fight = (s, who) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM)); turnOf(s, who); };

// ---------- Shining Smite ----------
const paladin = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], spells: ["shining-smite"] };
function smiter() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(paladin).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); turnOf(s, "hero");
  return s;
}
const smite = (s, slot) => ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword", onHit: [{ spell: "shining-smite", ...(slot ? { slot } : {}) }] }, DM));

test("Shining Smite is data: a hit spell with range Self, auto, no manual step left", () => {
  const d = SPELLS["shining-smite"].def;
  assert.deepEqual([d.tier, d.range, d.hit, d.concentration, d.checked], ["auto", "self", { with: "melee" }, true, true]);
  assert.deepEqual(lint(d), []);
  assert.ok(d.effects.every((st) => !("manual" in st)));
  assert.deepEqual(d.effects.filter((st) => st.withHit).map((st) => [st.damage, st.type]), [["2d6", "radiant"]]);
});

test("Shining Smite after a hit: 2d6 radiant with the attack, Advantage against the target, Bright Light, no Invisible; a level 3 slot makes it 3d6; the hit comes first", () => {
  const s = smiter(), w = s.entities.m1;
  const r = smite(s);
  const rad = r.events.filter((e) => e.type === "damage" && e.target === "m1" && e.from === "Shining Smite");
  assert.equal(rad.reduce((n, e) => n + e.dice.length, 0), 2, JSON.stringify(rad));
  assert.ok(rad.every((e) => e.dtype === "radiant"));
  assert.equal(s.entities.hero.slots[2], 1, "a level 2 slot spent");
  assert.equal(s.encounter.budget.bonus, 0, "and the Bonus Action");
  assert.ok(modifiers(s, w, "attack.received", { attacker: s.entities.rogue }).advantage, "Advantage against it");
  assert.deepEqual([w.light?.bright, w.light?.dim], [5, 0]);
  assert.ok(s.effects.some((fx) => fx.parts.some((p) => p.target === "m1" && p.modifier?.on === "invisible" && p.modifier.op === "deny")), "no benefit from Invisible");
  assert.ok(!r.events.some((e) => e.type === "manual"), "nothing is left to the DM");
  const t = smiter(); t.entities.hero.slots[3] = 1;
  const dice = smite(t, 3).events.filter((e) => e.type === "damage" && e.from === "Shining Smite").reduce((n, e) => n + e.dice.length, 0);
  assert.equal(dice, 3);
  // As a plain cast it is refused: it is cast right after a hit.
  const u = smiter();
  assert.equal(apply(u, { type: "cast", actor: "hero", spell: "shining-smite", target: "m1" }, DM).ok, false);
  assert.equal(u.entities.hero.slots[2], 2, "and nothing was spent");
});

// ---------- Hex ----------
test("Hex: tier auto, its Concentration runs 1 hour at 1, 4 hours at 2, 8 hours at 3 and 4, 24 hours from 5", () => {
  const d = SPELLS.hex.def;
  assert.deepEqual([d.tier, d.higher], ["auto", { duration: { 2: "4 hours", 3: "8 hours", 5: "24 hours" } }]);
  assert.deepEqual(lint(d), []);
  assert.ok(!/DM handles/.test(d.text));
  for (const [slot, want] of [[1, "1 hour"], [2, "4 hours"], [3, "8 hours"], [4, "8 hours"], [5, "24 hours"]]) {
    const s = field(["hex"]), g = foe(s); fight(s, "cleric");
    ok(apply(s, { type: "cast", actor: "cleric", spell: "hex", target: g.id, slot, choice: "wis" }, DM));
    assert.equal(live(s, "hex").lasts, want, `slot ${slot}`);
  }
});

// ---------- Blindness/Deafness ----------
test("Blindness/Deafness: auto, the caster picks the condition, a failed save puts it on, the repeated save is its end", () => {
  const d = SPELLS["blindness-deafness"].def;
  assert.deepEqual([d.tier, d.choice, d.higher], ["auto", { of: "condition", from: ["blinded", "deafened"] }, { slot: { targets: 1 } }]);
  assert.deepEqual(lint(d), []);
  for (const [pick, other] of [["blinded", "deafened"], ["deafened", "blinded"]]) {
    let landed = false;
    for (let seed = 1; seed < 60 && !landed; seed++) {
      const s = field(["blindness-deafness"], seed), g = foe(s); g.abil.con = 1; fight(s, "cleric");
      ok(apply(s, { type: "cast", actor: "cleric", spell: "blindness-deafness", target: g.id, slot: 2, choice: pick }, DM));
      assert.ok(!g.cond[other], `never ${other}`);
      if (!g.cond[pick]) continue;
      landed = true;
      // Ended by the repeated save: it sits on the effect as the part's end.
      assert.ok(JSON.stringify(live(s, "blindness-deafness")).includes('"turnEnd"'), "the save at the end of its turns");
    }
    assert.ok(landed, `a seed where ${pick} lands`);
  }
  // The choice is required, and only those two are allowed.
  const s = field(["blindness-deafness"]), g = foe(s); fight(s, "cleric");
  assert.equal(apply(s, { type: "cast", actor: "cleric", spell: "blindness-deafness", target: g.id, slot: 2, choice: "poisoned" }, DM).ok, false);
});

// ---------- Moonbeam ----------
test("Moonbeam: Dim Light fills the 5-foot-radius column and ends with the spell", () => {
  const d = SPELLS.moonbeam.def;
  assert.deepEqual([d.tier, d.zone.light], ["assist", { bright: 0, dim: 5 }]);
  assert.deepEqual(lint(d), []);
  const s = field(["moonbeam"]); foe(s, 9, 6); s.map.levels[0].light = "dark"; fight(s, "wizard");
  const at = (q) => lightAt(s, { q, r: 0, z: 0 });
  const before = at(6);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: 0 } }, DM));
  assert.equal(before, "dark");
  assert.equal(at(6), "dim");
  assert.equal(at(7), "dim", "the column is 5 feet in radius");
  assert.equal(at(8), "dark");
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: live(s, "moonbeam").id }, DM));
  assert.equal(at(6), "dark");
});

// ---------- Beacon of Hope ----------
// #1367: the maximum healing is the engine's now (`healing: max`), the spell takes up to 20 targets and is auto (beacon-heat-metal.test.js); a cast at one creature is as it was.
test("Beacon of Hope: Advantage on Wisdom saves and on Death Saving Throws for the target; auto (the maximum healing is the engine's, #1367)", () => {
  const d = SPELLS["beacon-of-hope"].def;
  assert.equal(d.tier, "auto");
  assert.deepEqual(d.effects, [{ modifier: { on: "save.wis", op: "advantage" } }, { modifier: { on: "save.death", op: "advantage" } }, { modifier: { on: "healing", op: "max" } }]);
  assert.deepEqual(d.target, { creature: { count: 20 } }, "any number of creatures: the engine's cap of 20, as Animal Shapes");
  assert.deepEqual(lint(d), []);
  assert.ok(!/does not read modifiers/.test(d.text));
  const s = field(["beacon-of-hope"]); foe(s, 5, 5); fight(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "beacon-of-hope", target: "rogue" }, DM));
  const rogue = s.entities.rogue;
  assert.ok(modifiers(s, rogue, "save.death", { target: rogue }, "").advantage.length >= 1);
  rogue.hp = 0; rogue.cond.unconscious = {}; rogue.cond.prone = {};
  let ds = null;
  for (let i = 0; i < 30 && !ds; i++) { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); ds = r.events.find((e) => e.type === "deathSave" && e.id === "rogue"); }
  assert.ok(ds, "a death save was rolled");
  assert.equal(ds.mode, "adv");
  assert.equal(ds.rolls.length, 2);
  assert.equal(ds.roll, Math.max(...ds.rolls));
});
