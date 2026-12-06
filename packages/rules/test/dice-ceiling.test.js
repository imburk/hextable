// A typed record's dice have a ceiling (#1380, Fable review A2 and C2): `schema.js` DICE bounds the count and the sides, `rng.roll` refuses what is
// past them before throwing a die, and a weapon's damage dice are counted in the action's work as an effect step's are.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintRecord } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import { DiceError, roll, ROLL_MOST } from "../src/rng.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ranger = (damage = "1d8+4") => ({
  name: "Shale", cls: "Ranger", level: 5, ac: 16, hp: 44, speed: 30, prof: 3, size: "medium",
  abil: { str: 12, dex: 18, con: 14, int: 10, wis: 16, cha: 8 }, saveProf: ["str", "dex"],
  skills: ["perception", "stealth", "survival"], expertise: ["survival"], tools: ["thieves-tools"],
  attacks: [{ id: "longsword", name: "Longsword", type: "melee", bonus: 30, damage, dtype: "slashing", reach: 5 }],
  castAbil: "wis", spells: ["cure-wounds"], slots: { 1: 4, 2: 2 }, gear: ["Longsword", "Studded Leather"], look: { color: "#3a7d44" },
});
const lint = (damage, die) => lintRecord({ ...ranger(damage), ...(die ? { attacks: [{ ...ranger(damage).attacks[0], die }] } : {}) }, { spells: SPELLS });
const snapshot = (s) => JSON.stringify(s);

test("DICE: up to 999 dice of 1 to 999 sides pass; more, or a die with no sides, is refused with a reason", () => {
  for (const d of ["1d8+4", "2d6", "26d6", "999d6", "1d999", "999d999-3", "0d6", "+3", "1d100"]) assert.deepEqual(lint(d), [], d);
  assert.match(lint("3000000d6").join(" | "), /3,000,000 dice; the most is 999/);
  assert.match(lint("1000d6").join(" | "), /1,000 dice; the most is 999/);
  assert.match(lint("1d1000").join(" | "), /dice of 1,000 sides; the most is 999/);
  assert.match(lint("99999999999d99999999999").join(" | "), /not dice like 1d8\+3/);
  assert.match(lint("1d0").join(" | "), /a die has at least 1 side/);
  assert.match(lint("1d8", "5000d4").join(" | "), /die is the dice its damage rolls \(5,000 dice; the most is 999\)/);
  assert.match(lint("1d8", "1d0").join(" | "), /die is the dice its damage rolls \(a die has at least 1 side\)/);
  assert.ok(lint("lots").length && !/most is/.test(lint("lots").join()), "a plain mistake keeps its plain message");
});

test("addCharacter and editCharacter refuse huge or sideless dice, and change nothing", () => {
  const s = newGame(21);
  for (const bad of ["3000000d6", "99999999999d6", "1d0", "1d99999999"]) {
    const before = snapshot(s);
    const r = apply(s, { type: "addCharacter", record: ranger(bad) }, DM);
    assert.equal(r.ok, false, bad); assert.match(r.error, /can't be added/, bad);
    assert.equal(snapshot(s), before, `${bad} added nothing`);
  }
  const id = ok(apply(s, { type: "addCharacter", record: ranger() }, DM)).events[0].id;
  for (const bad of ["3000000d6", "1d0"]) {
    const before = snapshot(s);
    const r = apply(s, { type: "editCharacter", actor: id, record: ranger(bad) }, DM);
    assert.equal(r.ok, false, bad); assert.match(r.error, /can't be made/, bad);
    assert.equal(snapshot(s), before, `${bad} changed nothing`);
  }
  ok(apply(s, { type: "editCharacter", actor: id, record: ranger("999d6") }, DM));          // the ceiling itself is allowed
});

test("roll refuses a huge expression at once, and a die with no sides, before throwing any die", () => {
  const s = { rng: 7 };
  const t0 = Date.now();
  for (const x of ["3000000d6", "99999999999d6", "2001d4", "1d99999999999"]) assert.throws(() => roll(s, x), DiceError, x);
  assert.throws(() => roll(s, "1d0"), /no sides/);
  assert.throws(() => roll(s, "0d0"), /no sides/);
  assert.throws(() => roll(s, "1001d6", { crit: true }), /rolls 2,002 dice/);                   // a Critical Hit doubles the count before it is judged
  assert.ok(Date.now() - t0 < 500, "refused without looping");
  assert.equal(s.rng, 7, "no die was thrown, so the seed did not move");
  assert.equal(roll(s, `${ROLL_MOST.dice}d6`).rolls.length, ROLL_MOST.dice);
  assert.equal(roll({ rng: 7 }, `1d${ROLL_MOST.sides}`).rolls.length, 1);
  assert.equal(roll({ rng: 7 }, "999d999", { crit: true }).rolls.length, 1998);                 // the most a checked record can ask
  // What the roll did before it still does: the same seed gives the same dice, a flat number is no dice, a total never goes below 0.
  assert.deepEqual(roll({ rng: 11 }, "8d6+3"), roll({ rng: 11 }, "8d6+3"));
  assert.deepEqual(roll({ rng: 11 }, "5"), { total: 5, rolls: [], bonus: 5, dice: [] });
  assert.deepEqual(roll({ rng: 11 }, "0d6+2").rolls, []);
  const low = roll({ rng: 11 }, "1d4-10");
  assert.equal(low.total, 0, "a negative total is clamped to 0 (unchanged: the faces and the bonus stay as thrown)");
  assert.equal(low.bonus, -10);
  assert.throws(() => roll(s, "lots"), /Bad dice expression/);
});

// A creature whose sheet was never checked (an old save, an import) with dice the checker would refuse: the attack is refused as a rule failure.
function fight(damage) {
  const s = newGame(21);
  const id = ok(apply(s, { type: "addCharacter", record: ranger() }, DM)).events[0].id;
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  while (current(s) !== id) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  s.entities[id].attacks.find((a) => a.id === "longsword").damage = damage;
  return { s, id };
}
const stab = (id) => ({ type: "attack", actor: id, target: "m1", attack: "longsword" });
const reach = (s, id) => { const m = s.entities.m1; s.entities[id].pos = { ...m.pos, q: m.pos.q + 1 }; };

test("a weapon attack whose dice `roll` will not throw is refused as a rule failure and changes nothing", () => {
  for (const bad of ["1d0", "1d5000"]) {
    const { s, id } = fight(bad);
    reach(s, id);
    const before = snapshot(s);
    const r = apply(s, stab(id), DM);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /no sides|sides; the most is/, r.error);
    assert.equal(snapshot(s), before, bad);
  }
});

test("a weapon attack's damage dice are counted in the action's work, as an effect step's are", () => {
  // Under the ceiling: it plays as before (the dice come from the same seed, so a replay does not move).
  const a = fight("600d6"), b = fight("600d6");
  reach(a.s, a.id); reach(b.s, b.id);
  const one = apply(a.s, stab(a.id), DM), two = apply(b.s, stab(b.id), DM);
  assert.equal(one.ok, true, one.error);
  assert.equal(one.events.some((e) => e.type === "manual"), false);
  assert.equal(snapshot(a.s), snapshot(b.s));
  assert.deepEqual(one.events, two.events);
  assert.ok(a.s.entities.m1.hp < 0 || a.s.entities.m1.dead || a.s.entities.m1.hp === 0, "600 dice of d6 leave nothing standing");
  // Past it: the meter refuses the attack, naming it, and the game is exactly as it was (the attack roll, the action and the dice seed too).
  for (const bad of ["3000000d6", "99999999999d6", "1201d6"]) {
    const c = fight(bad); reach(c.s, c.id);
    const before = snapshot(c.s), t0 = Date.now();
    const r = apply(c.s, stab(c.id), DM);
    assert.ok(Date.now() - t0 < 1000, bad);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /^Longsword would roll more than 1,200 dice/, bad);
    assert.equal(snapshot(c.s), before, `${bad}: nothing changed`);
    assert.equal(JSON.stringify(c.s.rng), JSON.stringify(JSON.parse(before).rng), `${bad}: the seed did not move`);
  }
  // A Critical Hit doubles the dice before they are counted: 700 dice are 1,400 on a crit.
  const c = fight("700d6"); reach(c.s, c.id);
  c.s.entities.m1.cond = { ...(c.s.entities.m1.cond ?? {}), paralyzed: true };
  const before = snapshot(c.s), r = apply(c.s, stab(c.id), DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /^Longsword would roll more than 1,200 dice/);
  assert.equal(snapshot(c.s), before, "a crit of 700 dice (1,400) changed nothing");
  // The same hit with 600 dice (1,200 on a crit) goes through as a Critical Hit.
  const d = fight("600d6"); reach(d.s, d.id);
  d.s.entities.m1.cond = { ...(d.s.entities.m1.cond ?? {}), paralyzed: true };
  const ok600 = apply(d.s, stab(d.id), DM);
  assert.equal(ok600.ok, true, ok600.error);
  assert.equal(ok600.events.find((e) => e.type === "attack")?.crit, true, "the paralyzed creature was hit by a Critical Hit");
});
