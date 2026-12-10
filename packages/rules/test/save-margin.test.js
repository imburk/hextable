// #1605 (DEBT T328): a save's margin. A step directly under a save's `onFail` may say `failedBy: n` (the save missed its DC by at least n) or `failedByLess: n` (by less than n), and a creature's
// condition step held by `whileCond` may end on damage. The Pseudodragon's Sting and the Homunculus's Bite lay the Unconscious condition only on a save failed by 5 or more
// (reference/srd52/srd52-flow.txt: "Failure by 5 or More: ... While Poisoned, the target also has the Unconscious condition, which ends early if the target takes damage ...").
// docs/specs/rules-expansion.md, "Build notes: a save's margin".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { INSPIRATION } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// ---------- the linter and the reader ----------

const action = (effects) => ({ id: "x", name: "X", target: { creature: { reach: 5 } }, effects, text: "A test action." });
const lint = (effects, base = "pseudodragon") => lintEntry("monsters", { ...structuredClone(CONTENT.monsters[base]), actions: [action(effects)], tier: "assist" }, { strict: false });      // "assist": a test action may hold a manual step, which an `auto` entry may not
const SAVE = { save: "con", dc: 12 };
const POISON = { condition: "poisoned" };
const SLEEP = { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged" }, failedBy: 5 };
const margins = (effects) => lint(effects).filter((m) => /failedBy/.test(m));
const whiles = (effects) => lint(effects).filter((m) => /whileCond/.test(m));

test("failedBy and failedByLess: directly in a save's onFail, a whole number of 1 to 10, consistent", () => {
  assert.deepEqual(lint([{ ...SAVE, onFail: [POISON, SLEEP] }]), []);
  assert.deepEqual(lint([{ ...SAVE, onFail: [{ damage: "1d4", type: "poison", failedByLess: 5 }, { damage: "2d4", type: "poison", failedBy: 5 }] }]), []);
  assert.deepEqual(lint([{ ...SAVE, half: true, onFail: [{ damage: "2d4", type: "poison" }, { condition: "poisoned", failedBy: 5, failedByLess: 9 }] }]), [], "a band; a half-damage save too");
  assert.deepEqual(lint([{ ...SAVE, onFail: [{ manual: "Say it.", failedBy: 5 }] }]), [], "a manual line, said only for that margin");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: 0 }] }]).length, "0");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: 11 }] }]).length, "11");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: 2.5 }] }]).length, "a fraction");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: "5" }] }]).length, "a string");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedByLess: 0 }] }]).length, "less than 0");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: 5, failedByLess: 5 }] }]).length, "no margin is both 5 or more and less than 5");
  assert.ok(margins([{ ...SAVE, onFail: [{ condition: "poisoned", failedBy: 6, failedByLess: 4 }] }]).length);
});

test("failedBy is refused where no save's failure is above it", () => {
  assert.ok(margins([{ condition: "poisoned", failedBy: 5 }]).length, "a step of the action's own list");
  assert.ok(margins([{ ...SAVE, onFail: [POISON], onSuccess: [{ condition: "prone", failedBy: 5 }] }]).length, "under a success");
  assert.ok(margins([{ attack: "melee", kind: "weapon", bonus: 4, onHit: [{ condition: "poisoned", failedBy: 5 }] }]).length, "under an attack's hit");
  assert.ok(margins([{ attack: "melee", kind: "weapon", bonus: 4, onHit: [{ damage: "1d4", type: "piercing" }, { ...SAVE, onFail: [POISON], failedBy: 5 }] }]).length, "on the save step itself: it is not under a failure");
  assert.ok(margins([{ ...SAVE, onFail: [{ damage: "1d4", type: "poison", onZero: [{ kill: true, failedBy: 5 }] }] }]).length, "a branch of a step in the failure list belongs to that step");
  assert.deepEqual(margins([{ ...SAVE, onFail: [{ save: "wis", dc: 10, onFail: [{ condition: "prone", failedBy: 5 }] }] }]), [], "a save inside a failure has a failure of its own, whose margin it asks");
});

test("whileCond with ends: { on: 'damaged' }, in a creature's action only, and nothing else beside it", () => {
  assert.deepEqual(whiles([{ ...SAVE, onFail: [POISON, SLEEP] }]), [], "the Poisoned need not end on its own: the step that ends on damage makes the lasting effect");
  assert.deepEqual(whiles([{ ...SAVE, onFail: [{ condition: "poisoned", ends: { on: "turnEnd", of: "source" } }, { condition: "unconscious", whileCond: "poisoned" }] }]), [], "as before (#1589)");
  assert.ok(whiles([{ ...SAVE, onFail: [POISON, { condition: "unconscious", whileCond: "poisoned" }] }]).length, "with no ending of its own, the held step still needs an earlier step with one");
  assert.ok(whiles([{ ...SAVE, onFail: [{ condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged" } }, POISON] }]).length, "the condition it follows comes first");
  assert.ok(whiles([{ ...SAVE, onFail: [{ condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged" } }] }]).length, "and is put on by the action");
  assert.ok(whiles([{ ...SAVE, onFail: [POISON, { condition: "unconscious", whileCond: "poisoned", ends: { on: "turnEnd" } }] }]).length, "no other ending");
  assert.ok(whiles([{ ...SAVE, onFail: [POISON, { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged", whole: true } }] }]).length, "nothing else in the ending");
  assert.ok(whiles([{ ...SAVE, onFail: [POISON, { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged", by: "source" } }] }]).length);
  assert.ok(whiles([{ ...SAVE, onFail: [POISON, { modifier: { on: "speed", op: "set", value: 0 }, whileCond: "poisoned", ends: { on: "damaged" } }] }]).length, "a condition step only");
  // A spell's step is not lifted: the Charmed of Hypnotic Pattern ends on damage by itself, and its Incapacitated is held by it with no ending of its own.
  const spell = structuredClone(CONTENT.spells["hypnotic-pattern"]);
  spell.effects[0].onFail[1].ends = { on: "damaged" };
  assert.ok(lintEntry("spells", spell, { strict: false }).some((m) => /whileCond/.test(m)), "in a spell, no ending beside whileCond");
});

test("the Pseudodragon and the Homunculus carry the margin, lint clean, and the reader says it", () => {
  for (const id of ["pseudodragon", "homunculus"]) {
    const d = CONTENT.monsters[id], text = JSON.stringify(readEntry("monster", d, {}));
    assert.deepEqual(lintEntry("monsters", d, { strict: false }), [], id);
    assert.match(text, /only if the save was failed by 5 or more/, id);
    assert.match(text, /as soon as the creature takes any damage/, id);
    assert.deepEqual(readEntry("monster", d, {}).problems, [], id);
    assert.equal(d.checked, true, id);
    assert.equal(d.tier, "auto", `${id}: the hour and the minute are the engine's (#1610), and the shake that wakes the Pseudodragon's sleeper (#1612)`);
  }
  assert.match(JSON.stringify(readEntry("monster", CONTENT.monsters.homunculus, {})), /failed by less than 5/);
  const sting = CONTENT.monsters.pseudodragon.actions.find((a) => a.id === "sting").effects[0];
  assert.deepEqual([sting.save, sting.dc, sting.half], ["con", 12, false]);
  assert.deepEqual(sting.onFail.find((x) => x.condition === "unconscious"), { condition: "unconscious", whileCond: "poisoned", ends: { on: "damaged", shake: true }, failedBy: 5 });
  const bite = CONTENT.monsters.homunculus.actions.find((a) => a.id === "bite").effects[0].onHit;
  assert.equal(bite[0].damage, "+1");
  assert.equal(bite[1].dc, 12);
  assert.deepEqual(bite[1].onFail.filter((x) => x.condition === "poisoned").map((x) => [x.failedBy, x.failedByLess, x.ends?.on]), [[undefined, 5, "turnEnd"], [5, undefined, undefined]]);
});

// ---------- the engine ----------

// Open ground; the wizard (900 Hit Points) at the centre, the monster beside it. `seed` picks the dice.
function field(monster, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0 });
  const m = s.entities[ok(apply(s, { type: "spawn", monster, at: { q: 1, r: 0 } }, DM)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  return { s, m, w: s.entities.wizard };
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const sting = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "sting", target: w.id }, DM)); };
const bite = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "bite", target: w.id }, DM)); };
const saves = (r) => r.events.filter((e) => e.type === "save" && e.abil === "con");
const partsOf = (s, id, c) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.cond === c && !p.ended);

// The save is rolled once from the seed, so a run can be repeated with a Constitution save bonus chosen to make the margin what a test wants: the roll is learned first (a bonus far below it), then the same game is played
// again with `bonus` = DC - margin - roll, so the total is DC - margin (a negative margin is a success).
function withMargin(monster, act, margin, seed = 7, dc = 12, tweak = () => {}) {
  const probe = field(monster, seed);
  tweak(probe);
  probe.w.saveBonus = { con: -100 };
  const first = saves(act(probe.s, probe.m, probe.w)).at(0);
  if (!first) return null;                       // an attack roll that missed: the caller tries another seed
  const g = field(monster, seed);
  tweak(g);
  g.w.saveBonus = { con: dc - margin - first.roll };
  const r = act(g.s, g.m, g.w);
  const sv = saves(r).at(0);
  assert.equal(sv.dc - sv.total, margin, "the save missed by what the test set up");
  return { ...g, r, sv };
}
const hit = (monster, act, margin, extra) => { for (let seed = 1; seed < 40; seed++) { const g = withMargin(monster, act, margin, seed, 12, extra); if (g) return g; } throw new Error("no seed hit"); };

test("Pseudodragon: failed by 4 leaves the Poisoned alone; by 5 or more it adds the Unconscious; a success puts on nothing", () => {
  for (const margin of [1, 4]) {
    const { w } = withMargin("pseudodragon", sting, margin);
    assert.ok(w.cond.poisoned, `failed by ${margin}`);
    assert.ok(!w.cond.unconscious, `failed by ${margin}: not Unconscious`);
  }
  for (const margin of [5, 6, 12, 40]) {
    const { w } = withMargin("pseudodragon", sting, margin);
    assert.ok(w.cond.poisoned && w.cond.unconscious, `failed by ${margin}`);
  }
  for (const margin of [0, -3, -10]) {
    const { w } = withMargin("pseudodragon", sting, margin);
    assert.ok(!w.cond.poisoned && !w.cond.unconscious, `a total ${-margin} over the DC (or at it) puts on nothing`);
  }
});

test("Pseudodragon: the Unconscious is held by the Poisoned and ends with it, or on damage; the poison damage of the Sting itself does not wake", () => {
  let { s, w, r } = withMargin("pseudodragon", sting, 5);
  assert.ok(w.cond.unconscious, "the 2d4 poison of the same Sting is dealt before the condition: it does not wake it");
  assert.ok(!r.events.some((e) => e.type === "manual" && /1 hour|Nothing ends it yet/.test(e.text)), "the hour is the engine's (#1610): the DM is told nothing of it");
  assert.ok(!r.events.some((e) => e.type === "manual" && /wake|shake/.test(e.text)), "the shake that wakes it is the engine's (#1612): the DM is told nothing");
  assert.equal(partsOf(s, w.id, "unconscious").length, 1);
  // Damage wakes it, and the Poisoned stays.
  ok(apply(s, { type: "harm", actor: w.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(!w.cond.unconscious && w.cond.poisoned, "damage ends the Unconscious only");
  assert.equal(partsOf(s, w.id, "unconscious").length, 0);
  // The Poisoned taken off by the DM takes the Unconscious with it.
  ({ s, w } = withMargin("pseudodragon", sting, 7));
  assert.ok(w.cond.unconscious);
  ok(apply(s, { type: "condition", actor: w.id, condition: "poisoned", on: false }, DM));
  assert.ok(!w.cond.poisoned && !w.cond.unconscious, "the Unconscious ends when the Poisoned ends");
  assert.equal(partsOf(s, w.id, "unconscious").length, 0);
  // Taken off by the DM, the Unconscious ends alone.
  ({ s, w } = withMargin("pseudodragon", sting, 7));
  ok(apply(s, { type: "condition", actor: w.id, condition: "unconscious", on: false }, DM));
  assert.ok(!w.cond.unconscious && w.cond.poisoned, "waking it by hand leaves the Poisoned");
});

test("Pseudodragon: a creature immune to Poisoned is not made Unconscious; one the DM had Poisoned is, and wakes when the DM takes the Poisoned off", () => {
  let { w } = withMargin("pseudodragon", sting, 9, 7, 12, (g) => { g.w.conditionImmune = ["poisoned"]; });
  assert.ok(!w.cond.poisoned && !w.cond.unconscious, "nothing to hold: Unconscious goes only with a Poisoned");
  let g = withMargin("pseudodragon", sting, 9, 7, 12, (x) => { x.w.cond.poisoned = {}; });
  assert.ok(g.w.cond.poisoned && g.w.cond.unconscious, "it was Poisoned already, and failed by 9");
  ok(apply(g.s, { type: "condition", actor: g.w.id, condition: "poisoned", on: false }, DM));
  assert.ok(!g.w.cond.unconscious, "the DM's own Poisoned taken off ends the Unconscious this Sting laid");
});

test("an automatic failure counts as failed by enough: no die is rolled, so there is no total to compare", () => {
  // A Paralyzed creature fails Strength saves outright (no roll). The Sting of this test asks a Strength save of DC 3: compared as a number, 3 - 0 would be a margin of 3, short of 5.
  const { s, m, w } = field("pseudodragon");
  const a = m.actions.find((x) => x.id === "sting");
  a.effects[0].save = "str"; a.effects[0].dc = 3;
  ok(apply(s, { type: "condition", actor: w.id, condition: "paralyzed", on: true }, DM));
  turnOf(s, m.id);
  const r = ok(apply(s, { type: "act", actor: m.id, action: "sting", target: w.id }, DM));
  const sv = r.events.find((e) => e.type === "save" && e.abil === "str");
  assert.equal(sv.roll, 0, "no die was rolled");
  assert.ok(!sv.success);
  assert.ok(w.cond.unconscious && w.cond.poisoned, "failed by 5 or more: an automatic failure counts, as the total is never compared");
});

test("a rerolled save is judged by the final roll", () => {
  // Heroic Inspiration, set to reroll a failure at once: the new d20 stands (rolls.js `savingThrow`). The event says "rerolled a saving throw: <was>, now <new>".
  const play = (seed) => {
    const g = field("pseudodragon", seed);
    g.w.inspired = true; g.w.reactions = { ...g.w.reactions, [INSPIRATION]: "always" };
    g.w.saveBonus = { con: 0 };
    const r = sting(g.s, g.m, g.w), re = r.events.find((e) => e.type === "inspired" && /rerolled a saving throw/.test(e.why ?? ""));
    return re ? { ...g, was: +/: (\d+), now/.exec(re.why)[1], sv: saves(r)[0] } : null;
  };
  let split = null, again = null;
  for (let seed = 1; seed < 400 && !(split && again); seed++) {
    const g = play(seed);
    if (!g) continue;
    const first = 12 - g.was, last = 12 - g.sv.total;
    if (first >= 5 && last < 5 && !split) split = g;                // the first d20 missed by 5 or more, the one that stands by less (or made it)
    if (first < 5 && last >= 5 && !again) again = g;                // the first missed by less, the one that stands by 5 or more
  }
  assert.ok(split, "a game where the first roll missed by 5 or more and the reroll did not was found");
  assert.ok(!split.w.cond.unconscious, "the reroll decides: not Unconscious");
  assert.ok(again, "a game where the first roll missed by less than 5 and the reroll by 5 or more was found");
  assert.ok(again.w.cond.unconscious && again.w.cond.poisoned, "the reroll decides: Unconscious");
});

test("Legendary Resistance turning the failure into a success leaves no margin", () => {
  // The first save of this game fails by 10; the target spends a use of Legendary Resistance and succeeds. A guard on the failure steps sees no failure at all.
  let g = withMargin("pseudodragon", sting, 10, 7, 12, (x) => { x.w.legendary = { resistance: { day: 3 } }; });
  assert.equal(g.sv.success, true, "resisted");
  assert.equal(g.sv.resisted, true);
  assert.ok(!g.w.cond.unconscious && !g.w.cond.poisoned, "a resisted failure is a success: not even the Poisoned");
  // The same failure, no Legendary Resistance left to spend: it applies in full.
  g = withMargin("pseudodragon", sting, 10, 7, 12, (x) => { x.w.legendary = { resistance: { day: 3 } }; x.w.legend = { resisted: 3 }; });
  assert.equal(g.sv.success, false);
  assert.ok(g.w.cond.unconscious && g.w.cond.poisoned);
  // A save made for half damage runs the failure steps with no failure: a guarded step is not run (nothing here for the Sting, which takes none on a success; the step is the Homunculus's own).
});

test("Homunculus: failed by 4 is Poisoned until the end of its next turn; by 5 or more it is Poisoned for a minute and Unconscious", () => {
  let g = hit("homunculus", bite, 4);
  assert.ok(g.w.cond.poisoned && !g.w.cond.unconscious);
  const p = partsOf(g.s, g.w.id, "poisoned");
  assert.equal(p.length, 1, "the short Poisoned is the engine's");
  assert.equal(p[0].ends.on, "turnEnd");
  assert.ok(!g.r.events.some((e) => e.type === "manual" && /1 minute/.test(e.text)), "no word of a minute for a failure by 4");
  // It ends at the end of the homunculus's own next turn.
  ok(apply(g.s, { type: "endTurn", actor: g.m.id }, DM));      // the turn of the bite: not its next
  assert.ok(g.w.cond.poisoned, "still there after the turn it bit in");
  turnOf(g.s, g.m.id); ok(apply(g.s, { type: "endTurn", actor: g.m.id }, DM));
  assert.ok(!g.w.cond.poisoned, "gone at the end of the homunculus's next turn");

  g = hit("homunculus", bite, 5);
  assert.ok(g.w.cond.poisoned && g.w.cond.unconscious, "failed by exactly 5");
  assert.equal(partsOf(g.s, g.w.id, "poisoned").length, 1, "the minute is the engine's (#1610): a lasting effect of its own holds the Poisoned");
  assert.equal(partsOf(g.s, g.w.id, "unconscious").length, 1);
  assert.ok(!g.r.events.some((e) => e.type === "manual" && /minute|Poisoned|Nothing ends it/.test(e.text)), "the DM is told nothing of a minute to time or a Poisoned to take off (the Unconscious's own rider text is the condition's)");
  for (let i = 0; i < 3; i++) { turnOf(g.s, g.m.id); ok(apply(g.s, { type: "endTurn", actor: g.m.id }, DM)); }
  assert.ok(g.w.cond.poisoned && g.w.cond.unconscious, "still there rounds later");
  ok(apply(g.s, { type: "harm", actor: g.w.id, amount: 3, dtype: "fire" }, DM));
  assert.ok(!g.w.cond.unconscious && g.w.cond.poisoned, "damage wakes it, the Poisoned stays");
  g = hit("homunculus", bite, 11);
  ok(apply(g.s, { type: "condition", actor: g.w.id, condition: "poisoned", on: false }, DM));
  assert.ok(!g.w.cond.poisoned && !g.w.cond.unconscious, "the Unconscious ends when the Poisoned ends");
});

test("Homunculus: a save made puts on nothing", () => {
  const g = hit("homunculus", bite, -2);
  assert.ok(!g.w.cond.poisoned && !g.w.cond.unconscious);
});

test("a save made for half damage: the failure steps run at half, and a guarded step has no failure to ask about", () => {
  // `half: true` runs the failure steps at half on a success, and only their damage happens (effects.js): the guarded steps run none of the more, as before (this holds without the guard too; it pins that the guard added no path).
  const { s, m, w } = field("pseudodragon");
  const a = m.actions.find((x) => x.id === "sting");
  Object.assign(a.effects[0], { half: true, onFail: [{ damage: "2d4", type: "poison" }, { condition: "poisoned", failedBy: 5 }, { condition: "prone", failedByLess: 5 }] });
  w.saveBonus = { con: 100 };
  const r = sting(s, m, w);
  assert.ok(saves(r)[0].success);
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === w.id), "the half damage is dealt");
  assert.ok(!w.cond.poisoned && !w.cond.prone, "neither guarded step runs without a failure");
});

// ---------- the hour and the minute (#1610, DEBT T345 (1)) ----------
// `ends.after` on a condition step of a creature's action: the clock of a lasting effect of its own (rolls.js `timedKid`) holds the Poisoned, and the Unconscious that lasts "while Poisoned" goes with it.
const round = (s) => s.encounter.round;
const playRounds = (s, n) => { const to = round(s) + n; for (let i = 0; i < 6000 && s.encounter && round(s) < to; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(round(s), to); };
const noneLeft = (s, id) => assert.ok(!effectsOf(s).some((x) => x.parts.some((p) => p.target === id && !p.ended)), "nothing of the action is left on it");

test("Pseudodragon: the Poisoned lasts an hour, by the clock, and the Unconscious goes when it does (the clock of a fight: 600 rounds)", () => {
  const { s, w } = withMargin("pseudodragon", sting, 7);
  assert.ok(w.cond.poisoned && w.cond.unconscious);
  const fx = effectsOf(s).find((x) => x.parts.some((p) => p.target === w.id && p.cond === "poisoned"));
  assert.equal(fx.lasts, "1 hour");
  assert.equal(fx.timed, true, "no Dispel Magic ends what a creature's action laid");
  assert.equal(w.cond.poisoned.effect, fx.id);
  playRounds(s, 599);
  assert.ok(w.cond.poisoned && w.cond.unconscious, "still there a round before the hour is out");
  playRounds(s, 2);
  assert.ok(!w.cond.poisoned && !w.cond.unconscious, "an hour on: the Poisoned is gone and the Unconscious with it");
  noneLeft(s, w.id);
});

test("Pseudodragon: out of a fight the hour is world time (advanceTime); the fight's end carries it over", () => {
  const { s, w } = withMargin("pseudodragon", sting, 7);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(w.cond.poisoned && w.cond.unconscious, "the fight ending leaves it");
  ok(apply(s, { type: "advanceTime", minutes: 59 }, DM));
  assert.ok(w.cond.poisoned && w.cond.unconscious, "59 minutes on");
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!w.cond.poisoned && !w.cond.unconscious, "an hour on");
  noneLeft(s, w.id);
});

test("Pseudodragon: waking it with damage leaves the Poisoned to its hour, and the DM taking the Poisoned off or ending the effect ends it early", () => {
  let { s, w } = withMargin("pseudodragon", sting, 7);
  ok(apply(s, { type: "harm", actor: w.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(w.cond.poisoned && !w.cond.unconscious);
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.ok(!w.cond.poisoned, "the hour ends the Poisoned all the same");
  ({ s, w } = withMargin("pseudodragon", sting, 7));
  ok(apply(s, { type: "condition", actor: w.id, condition: "poisoned", on: false }, DM));
  assert.ok(!w.cond.poisoned && !w.cond.unconscious);
  noneLeft(s, w.id);
  ({ s, w } = withMargin("pseudodragon", sting, 7));
  const fx = effectsOf(s).find((x) => x.parts.some((p) => p.target === w.id && p.cond === "poisoned"));
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!w.cond.poisoned && !w.cond.unconscious, "the effect ended by hand takes both");
});

test("Pseudodragon: failed by less than 5 is the same hour of Poisoned, with no Unconscious; the DM is told nothing to take off", () => {
  const { s, w, r } = hit("pseudodragon", sting, 3);
  assert.ok(w.cond.poisoned && !w.cond.unconscious);
  assert.ok(!r.events.some((e) => e.type === "manual" && /Nothing ends it yet|1 hour/.test(e.text)));
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.ok(!w.cond.poisoned);
});

test("Homunculus: failed by 5 or more is Poisoned for a minute, and the Unconscious goes with it; a failure by 4 is not timed by the minute", () => {
  let g = hit("homunculus", bite, 5);
  assert.ok(g.w.cond.poisoned && g.w.cond.unconscious);
  assert.equal(effectsOf(g.s).find((x) => x.parts.some((p) => p.target === g.w.id && p.cond === "poisoned")).lasts, "1 minute");
  playRounds(g.s, 9);
  assert.ok(g.w.cond.poisoned && g.w.cond.unconscious, "nine rounds on");
  playRounds(g.s, 2);
  assert.ok(!g.w.cond.poisoned && !g.w.cond.unconscious, "a minute on: both gone");
  noneLeft(g.s, g.w.id);
  g = hit("homunculus", bite, 6);
  ok(apply(g.s, { type: "endEncounter" }, DM));
  ok(apply(g.s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!g.w.cond.poisoned && !g.w.cond.unconscious, "out of a fight too");
  g = hit("homunculus", bite, 4);
  assert.ok(!effectsOf(g.s).some((x) => x.lasts === "1 minute"), "the short Poisoned has no minute");
});

test("a second creature stung in a later turn has its own hour, from its own moment", () => {
  const { s, m, w } = withMargin("pseudodragon", sting, 7);
  const f = s.entities.fighter;
  Object.assign(f, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100 } });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: -1 } }, DM));
  playRounds(s, 5);
  turnOf(s, m.id);
  ok(apply(s, { type: "act", actor: m.id, action: "sting", target: "fighter" }, DM));
  assert.ok(f.cond.poisoned, "the fighter failed its save");
  const hour = effectsOf(s).filter((x) => x.lasts === "1 hour");
  assert.equal(hour.length, 2, "one effect for each creature");
  assert.notEqual(hour[0].id, hour[1].id);
  assert.notDeepEqual(hour[0].until, hour[1].until, "each from its own round");
  playRounds(s, 596);
  assert.ok(!w.cond.poisoned && f.cond.poisoned, "the first hour is out and the second is not yet");
  playRounds(s, 5);
  assert.ok(!f.cond.poisoned);
});
