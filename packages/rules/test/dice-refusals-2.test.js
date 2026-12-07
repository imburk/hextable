// Dice refusals, the second round (#1418, DEBT T186 (1), (2), (4), (5)): a dice refusal in the settle phase is answered in the dice's own words (a fall's is left to the DM instead, #1422); the linter's and the
// reader's dice messages say why dice are refused; Overchannel's Necrotic dice are counted in the work meter. (1) is an audit, said in comments at the catches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// ---------- (2) the settle phase ----------
// Since #1422 (DEBT T189) a fall `gravity` deals whose dice `roll` refuses is no longer a refusal of the action: that fall is left to the DM and the action stands
// (hidden-fall-dice.test.js). What these tests pinned for the fall they now pin for a dice refusal met elsewhere in the settle phase, which is still answered as #1418 made it:
// a creature with a feature that heals it when it rolls Initiative (`watch`, engine/features.js, runs it after the action that began the fight), whose dice `roll` will not roll
// (what a saved game or an import that skipped the checker could hold).
function rallying(dice) {
  const s = newGame(7);
  const w = s.entities.wizard;
  w.feats = [...(w.feats ?? []), { id: "pool", name: "Pool", uses: { max: 1, per: "long" } }, { id: "rally", name: "Rally", initiative: { regain: "pool", heal: dice } }];
  w.uses = { ...(w.uses ?? {}), pool: 0 };
  w.hp = 1;
  return s;
}
// A creature that carries a modifier with dice `roll` will not roll, set down in the air: the action that follows rolls nothing, and `gravity` deals the fall, which meets the dice.
function airborne(dice) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const w = s.entities.wizard;
  w.feats = [...(w.feats ?? []), { name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: dice }] }];
  w.pos = { ...w.pos, z: 30 };
  return s;
}
const fight = (s) => ({ type: "startEncounter", center: { ...s.entities.fighter.pos }, radius: 8 });
test("a dice refusal in the settle phase is refused in the dice's words, not the settle-phase sentence, and the game is the same to the byte", () => {
  const s = rallying("1d5000");
  const before = JSON.stringify(s);
  let r;
  assert.doesNotThrow(() => { r = apply(s, fight(s), DM); });
  assert.equal(r.ok, false);
  assert.equal(r.error, '"1d5000" has dice of 5,000 sides; the most is 1,000.');
  assert.doesNotMatch(r.error, /settle phase/);
  assert.deepEqual(r.events, []);
  assert.equal(JSON.stringify(s), before, "the fight, the Initiative rolls and the dice are all where they were");
  assert.equal(s.stack, undefined);
});
test("a player is not told the dice's words: the settle phase covers hidden creatures, so a player gets one neutral sentence, the same whatever the record holds", () => {
  const NEUTRAL = "That could not be done: the table could not settle it, and nothing was changed. Ask the DM.";
  const seen = [];
  for (const dice of ["1d5000", "9999d6", "1d0"]) {
    const s = rallying(dice);
    s.entities.wizard.hidden = true;                                    // the broken record is on a creature the party does not know of
    Object.assign(s.entities.fighter, { owner: "p1", ownerName: "Pat" });
    const foe = Object.values(s.entities).find((e) => e.side === "foe");
    foe.pos = { ...s.entities.fighter.pos, q: s.entities.fighter.pos.q + 1 };      // in reach: the player's attack begins the fight, and every creature in it rolls Initiative
    const before = JSON.stringify(s);
    const r = apply(s, { type: "attack", actor: "fighter", attack: "longsword", target: foe.id }, { role: "player", userId: "p1" });
    assert.equal(r.ok, false, dice);
    assert.equal(r.error, NEUTRAL, dice);
    assert.deepEqual(r.events, []);
    assert.equal(JSON.stringify(s), before, "the game is the same to the byte");
    seen.push(r.error);
    // The DM, who sees every creature, is told the dice's words.
    const t = rallying(dice);
    const d = apply(t, fight(t), DM);
    assert.equal(d.ok, false);
    assert.match(d.error, /^"[^"]+" (has|rolls)|^"1d0"/, "the DM reads the dice's own words");
  }
  assert.equal(new Set(seen).size, 1, "one sentence whatever the dice");
});
test("the same feature with dice inside the limit heals as before", () => {
  const s = rallying("1d4");
  const r = ok(apply(s, fight(s), DM));
  assert.ok(r.events.some((e) => e.type === "heal" && e.target === "wizard" && e.dice.length === 1), "the feature's dice were rolled");
});
test("the same fall with dice inside the limit is dealt as before (the other settle-phase refusals stay a crash: refusal-mend.test.js)", () => {
  const s = airborne("1d4");
  const r = ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.ok(r.events.some((e) => e.type === "fell" && e.id === "wizard"), "the fall is dealt, its dice rolled");
});
test("a fall the dice refuse is not a refusal of the action any more: the DM's setting is set and the fall is handed to the DM (#1422, T189; hidden-fall-dice.test.js)", () => {
  const s = airborne("1d5000");
  const r = ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.equal(s.settings.autoEngage, false);
  assert.ok(!r.events.some((e) => e.type === "fell"));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial === true && e.text.includes('"1d5000" has dice of 5,000 sides; the most is 1,000.')));
});

// ---------- (4) the linter's and the reader's dice messages give the reason ----------
import { CONTENT, SPELLS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintEntry } from "../src/content/schema.js";

const setAll = (o, key, value) => { if (Array.isArray(o)) o.forEach((x) => setAll(x, key, value)); else if (o && typeof o === "object") { if (typeof o[key] === "string") o[key] = value; Object.values(o).forEach((x) => setAll(x, key, value)); } return o; };
test("the linter says why dice are refused for a count or a bound, as a typed record's attack does", () => {
  const sp = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "1000d6");
  assert.ok(lintEntry("spells", sp, { strict: false }).some((m) => /damage "1000d6" is not dice like 2d6\+3 \(1,000 dice; the most is 999\)$/.test(m)));
  const cure = setAll(structuredClone(SPELLS["cure-wounds"].def), "heal", "1d1000");
  const lint = lintEntry("spells", cure, { strict: false });
  assert.ok(lint.some((m) => /heal "1d1000" is not dice like 2d8 \(dice of 1,000 sides; the most is 999\)$/.test(m)), lint.join(" | "));
  assert.ok(lint.some((m) => /`higher\.slot\.heal` must be dice \(dice of 1,000 sides; the most is 999\)$/.test(m)), lint.join(" | "));
  const sword = { ...structuredClone(CONTENT.weapons.longsword), damage: "1d8+5000" };
  assert.ok(lintEntry("weapons", sword, { strict: false }).some((m) => /damage "1d8\+5000" is not dice \(adds 5,000; the most is 999\)$/.test(m)));
  // No reason is invented where the count and the bounds are not the trouble.
  const odd = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "lots");
  assert.ok(lintEntry("spells", odd, { strict: false }).some((m) => /damage "lots" is not dice like 2d6\+3$/.test(m)));
});
test("the reader says the same reason", () => {
  const sp = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "1000d6");
  assert.ok(readEntry("spells", sp, { srd: CONTENT }).problems.some((m) => /the damage is not dice like 2d6\+3 \(1,000 dice; the most is 999\)\.$/.test(m)));
  const cure = setAll(structuredClone(SPELLS["cure-wounds"].def), "heal", "1d1000");
  assert.ok(readEntry("spells", cure, { srd: CONTENT }).problems.some((m) => /the healing is not dice \(dice of 1,000 sides; the most is 999\)\.$/.test(m)));
  const sword = { ...structuredClone(CONTENT.weapons.longsword), damage: "1000d6", versatile: "1d10+5000" };
  const r = readEntry("weapons", sword, { srd: CONTENT }).problems;
  assert.ok(r.includes("The damage is not dice like 1d8 (1,000 dice; the most is 999), or a whole number."), r.join(" | "));
  assert.ok(r.includes("`versatile` is not dice (adds 5,000; the most is 999)."), r.join(" | "));
  const odd = setAll(structuredClone(SPELLS["dissonant-whispers"].def), "damage", "lots");
  assert.ok(readEntry("spells", odd, { srd: CONTENT }).problems.some((m) => /the damage is not dice like 2d6\+3\.$/.test(m)));
});

// ---------- (5) Overchannel's Necrotic dice are counted in the work meter ----------
// The evoker of dice-errors.test.js, written again here.
const A = { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 };
function evoker() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["m1", "m2"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive({ name: "Vex", class: "wizard", level: 14, subclass: "evoker", abilities: A, skills: ["arcana", "history"], spells: ["fire-bolt", "fireball", "cone-of-cold"] }).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 6, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m2", to: { q: 7, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 400; e.ac = 1; }
  s.rng = 11;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const fireball = (s, slot) => apply(s, { type: "cast", actor: "hero", spell: "fireball", hex: { q: 6, r: 0 }, slot, overchannel: true }, DM);
const selfHit = (r) => r.events.find((x) => x.type === "damage" && x.target === "hero");
test("Overchannel: Necrotic dice that pass the action's work are refused in words, as a weapon's are, and the whole cast is put back", () => {
  // The 260th use at level 5: 1,300 dice of Necrotic, within the 2,000 one roll throws but past the 1,200 an action may roll.
  const s = evoker();
  s.entities.hero.uses.overchannel = 259;
  const before = JSON.stringify(s);
  let r;
  assert.doesNotThrow(() => { r = fireball(s, 5); });
  assert.equal(r.ok, false);
  assert.match(r.error, /^Overchannel: 1300d12 Necrotic damage to Vex, with the dice of the cast itself, would roll more than 1,200 dice in one action, which is more than the engine allows\.$/);
  assert.deepEqual(r.events, []);
  assert.equal(JSON.stringify(s), before, "no slot spent, no use counted, the spell's own damage not dealt, no die thrown");
  // The same use with a lower slot (4 x 260 = 1,040 dice, and the cast's own) fits the meter, and is rolled whole.
  const t = evoker();
  t.entities.hero.uses.overchannel = 259;
  assert.equal(selfHit(ok(fireball(t, 4))).dice.length, 1040);
});
test("Overchannel: the dice of the cast itself count with the Necrotic dice", () => {
  // 1,196 Necrotic dice (a level 4 slot, the 299th use) are under 1,200 alone; with Fireball's own damage dice (9d6 or more a roll) the action passes it.
  const s = evoker();
  s.entities.hero.uses.overchannel = 298;
  const before = JSON.stringify(s);
  const r = fireball(s, 4);
  assert.equal(r.ok, false, "refused");
  assert.match(r.error, /1196d12 Necrotic damage.*more than 1,200 dice in one action/);
  assert.equal(JSON.stringify(s), before);
});
