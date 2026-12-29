// #1209: fourteen SRD spells that matter in a fight were one `manual` step each. Six now say what the vocabulary can: Sorcerous Burst, Expeditious Retreat, Stinking Cloud,
// Holy Aura, Mass Heal and Power Word Heal are `assist`. The other eight stay as they were, each for a piece of vocabulary that does not exist (docs/DEBT.md, the line for #1209).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const put = (s, id, q, r = 0) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  put(s, "wizard", 0); put(s, "fighter", 3); put(s, "rogue", 3, 3); put(s, "cleric", -3, 0);
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { 1: 4, 2: 3, 3: 3, 8: 1, 9: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 8: 1, 9: 1 } });
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 40;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const lint = (d) => lintEntry("spells", d, { strict: false });
const HAS_MANUAL = (d) => JSON.stringify(d.effects).includes('"manual"');

test("the four that stay manual (Levitate moved to assist, #1338; True Strike to auto, #1971) are still one honest manual step, and of the six that moved five are still assist", () => {
  for (const id of ["dragons-breath", "alter-self", "blink", "elementalism"]) {
    const d = SPELLS[id].def;
    assert.equal(d.tier, "manual", id); assert.equal(d.effects.length, 1, id); assert.ok(d.effects[0].manual, id);
  }
  // True Strike moved to auto with the `weaponAttack` step (#1971): true-strike.test.js plays it.
  assert.equal(SPELLS["true-strike"].def.tier, "auto");
  assert.ok(SPELLS["true-strike"].def.effects.every((x) => "weaponAttack" in x));
  assert.equal(SPELLS["sorcerous-burst"].def.tier, "auto");      // #2195: exploding dice (vocabulary-must5.test.js)
  assert.equal(SPELLS["stinking-cloud"].def.tier, "auto");      // #2295: the Poisoned and the bar are the engine's (must5.test.js)
  for (const id of ["expeditious-retreat", "holy-aura", "mass-heal", "power-word-heal"]) {
    const d = SPELLS[id].def;
    assert.equal(d.tier, "assist", id); assert.deepEqual(lint(d), [], id);
    assert.ok(HAS_MANUAL(d), `${id}: something stays with the DM`); assert.match(d.text, /DM/, id);
    assert.ok(d.effects.some((x) => !("manual" in x)), `${id}: the engine does part`);
  }
});

test("Sorcerous Burst: a ranged spell attack for 1d8 of the chosen type, more dice at higher levels; a type outside the seven is refused", () => {
  const d = SPELLS["sorcerous-burst"].def;
  assert.deepEqual(d.choice.from, ["acid", "cold", "fire", "lightning", "poison", "psychic", "thunder"]);
  assert.deepEqual(d.higher.level, { 5: "2d8", 11: "3d8", 17: "4d8" });
  for (const [level, dice] of [[1, "1d8"], [5, "2d8"], [11, "3d8"], [17, "4d8"]]) {
    const s = field(), g = spawn(s, "goblin-warrior", 6, 0);
    Object.assign(s.entities.wizard, { level, spells: [...s.entities.wizard.spells, "sorcerous-burst"] }); g.ac = 1;
    fight(s); turnOf(s, "wizard");
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "sorcerous-burst", target: g.id, choice: "thunder" }, DM));
    const dmg = r.events.find((e) => e.type === "damage" && e.target === g.id) ?? r.events.find((e) => e.type === "damage");
    assert.ok(r.events.some((e) => e.type === "attack"), "an attack roll");
    assert.ok(!r.events.some((e) => e.type === "manual"), "nothing is left to the DM");
    assert.ok(dmg, `level ${level} hit`);
    assert.equal(dmg.dtype, "thunder"); assert.ok(dmg.dice.length >= +dice[0] && dmg.dice.every((x) => x.sides === 8), `${dice} rolled, and more for each 8`);
    assert.ok(g.hp < 300, "it took damage"); assert.ok(300 - g.hp <= 8 * dmg.dice.length, `${dice}: no more than its dice`);
  }
  const m = field(), mg = spawn(m, "goblin-warrior", 6, 0); mg.ac = 1000;
  m.entities.wizard.spells.push("sorcerous-burst"); fight(m); turnOf(m, "wizard");
  const miss = ok(apply(m, { type: "cast", actor: "wizard", spell: "sorcerous-burst", target: mg.id, choice: "fire" }, DM));
  assert.ok(!miss.events.some((e) => e.type === "damage"), "a miss deals no damage"); assert.equal(mg.hp, 300);
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0);
  s.entities.wizard.spells.push("sorcerous-burst"); fight(s); turnOf(s, "wizard");
  no(apply(s, { type: "cast", actor: "wizard", spell: "sorcerous-burst", target: g.id, choice: "force" }, DM));
});

test("Expeditious Retreat: the Dash as a Bonus Action is lent while the spell lasts, and not before or after", () => {
  const s = field();
  s.entities.wizard.spells.push("expeditious-retreat"); spawn(s, "goblin-warrior", 8, 0); fight(s); turnOf(s, "wizard");
  no(apply(s, { type: "dash", actor: "wizard", bonus: true }, DM), /Bonus Action/);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "expeditious-retreat" }, DM));
  assert.ok(r.events.some((e) => e.type === "manual"), "the DM is handed the cast's own Dash");
  assert.ok(s.effects.some((x) => x.spell === "expeditious-retreat" && x.parts.some((p) => p.bonusActs?.includes("dash") && p.target === "wizard")));
  turnOf(s, "fighter"); turnOf(s, "wizard");
  ok(apply(s, { type: "dash", actor: "wizard", bonus: true }, DM));
  s.entities.wizard.hp = 1; ok(apply(s, { type: "setHp", actor: "wizard", hp: 0 }, DM));
  assert.ok(!s.effects.some((x) => x.spell === "expeditious-retreat"), "Concentration lost, the spell ends");
});

test("Stinking Cloud: a Constitution save at the start of a turn in the cloud, and Poisoned on a failure (#2295); nothing at the cast; the cloud is Heavily Obscured", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0), h = spawn(s, "goblin-warrior", -6, 0);
  s.entities.wizard.spells.push("stinking-cloud"); g.abil.con = 1; s.entities.wizard.abil.int = 30;
  fight(s); turnOf(s, "wizard");
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "stinking-cloud", hex: { q: 6, r: 0 }, slot: 3 }, DM));
  assert.equal(cast.events.filter((e) => e.type === "save").length, 0, "appearing is not starting a turn there");
  let saves = [], manual = [];
  for (let i = 0; i < 6 && !saves.length; i++) {
    for (let k = 0; k < 40 && current(s) !== g.id; k++) { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); for (const e of r.events) { if (e.type === "save" && e.id === g.id) saves.push(e); if (e.type === "manual") manual.push(e); } }
    if (!saves.length) ok(apply(s, { type: "endTurn", actor: g.id }, DM));
  }
  assert.ok(saves.length, "the save is rolled at the start of its turn in the cloud");
  assert.equal(!!g.cond.poisoned, !saves[0].success, "the engine applies the Poisoned on a failure");
  assert.deepEqual(manual.filter((e) => /Stinking/.test(e.name ?? "")), [], "nothing is left to the DM");
  assert.equal(h.cond.poisoned, undefined);
  const sv = SPELLS["stinking-cloud"].def;
  assert.deepEqual(sv.terrain, { obscured: "heavy", gas: true });      // #1364: the cloud is a gas, which a Wind Wall keeps at bay (docs/specs/rules-expansion.md)
  assert.deepEqual(sv.zone.on, ["turnStart"]);
});

test("Holy Aura: Advantage on saves and Disadvantage against attacks for the caster and the chosen, only inside the aura", () => {
  const s = field(), w = s.entities.cleric, f = s.entities.fighter, r = s.entities.rogue;
  w.spells.push("holy-aura");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "holy-aura", slot: 8, targets: [f.id] }, DM));
  const sav = (e) => modifiers(s, e, "save", { ability: "con" }).advantage.length > 0;
  const hit = (e) => modifiers(s, e, "attack.received", { target: e, attacker: s.entities.wizard }, "defender").disadvantage.length > 0;
  put(s, "fighter", -1, 0);
  assert.deepEqual([sav(w), sav(f)], [true, true], "caster and chosen, inside");
  assert.deepEqual([hit(w), hit(f)], [true, true]);
  assert.equal(sav(r), false, "not chosen"); assert.equal(hit(r), false);
  put(s, "fighter", 12, 0);
  assert.deepEqual([sav(f), hit(f)], [false, false], "out of the 30 feet");
  put(s, "fighter", -1, 0);
  assert.deepEqual([sav(f), hit(f)], [true, true], "back in");
  assert.ok(SPELLS["holy-aura"].def.effects.some((x) => x.manual && /Fiend or an Undead/.test(x.manual)));
});

test("Mass Heal: Blinded, Deafened and Poisoned end on the creatures named; the Hit Points are the DM's, so none are given", () => {
  const s = field(), c = s.entities.cleric, ids = ["fighter", "rogue", "wizard"];
  c.spells.push("mass-heal");
  for (const id of ids) { Object.assign(s.entities[id], { hp: 5 }); Object.assign(s.entities[id].cond, { blinded: true, deafened: true, poisoned: true, frightened: true }); }
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "mass-heal", slot: 9, targets: ids }, DM));
  for (const id of ids) {
    const e = s.entities[id];
    assert.deepEqual([e.cond.blinded, e.cond.deafened, e.cond.poisoned], [undefined, undefined, undefined], id);
    assert.equal(e.cond.frightened, true, "only those three");
    assert.equal(e.hp, 5, "no Hit Points until the DM divides the 700");
  }
  assert.ok(r.events.some((e) => e.type === "manual" && /700/.test(e.text ?? "")), "the DM is handed the 700");
});

test("Power Word Heal: all Hit Points back, the five conditions end, a Prone creature is left for the DM", () => {
  const s = field(), f = s.entities.fighter;
  s.entities.cleric.spells.push("power-word-heal");
  spawn(s, "goblin-warrior", 9, 0); fight(s); turnOf(s, "cleric");
  Object.assign(f, { hp: 1 }); Object.assign(f.cond, { charmed: true, frightened: true, paralyzed: true, poisoned: true, stunned: true, blinded: true, prone: true });
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "power-word-heal", slot: 9, target: f.id }, DM));
  assert.equal(f.hp, f.maxHp, "all of them, no more (the maximum here is under 70)");
  const big = field(); Object.assign(big.entities.fighter, { hp: 1, maxHp: 300 }); big.entities.cleric.spells.push("power-word-heal");
  ok(apply(big, { type: "cast", actor: "cleric", spell: "power-word-heal", slot: 9, target: "fighter" }, DM));
  assert.equal(big.entities.fighter.hp, 71, "the engine's heal stops at 70; the DM restores the rest");
  for (const c of ["charmed", "frightened", "paralyzed", "poisoned", "stunned"]) assert.equal(f.cond[c], undefined, c);
  assert.equal(f.cond.blinded, true, "Blinded is not on the list");
  assert.ok(f.cond.prone, "standing is the creature's Reaction, which the DM allows");
  assert.ok(r.events.some((e) => e.type === "manual"));
  const dead = field(); dead.entities.fighter.hp = 0; dead.entities.fighter.cond.unconscious = true; dead.entities.cleric.spells.push("power-word-heal");
  ok(apply(dead, { type: "cast", actor: "cleric", spell: "power-word-heal", slot: 9, target: "fighter" }, DM));
  assert.equal(dead.entities.fighter.hp, dead.entities.fighter.maxHp); assert.equal(dead.entities.fighter.cond.unconscious, undefined);
});
