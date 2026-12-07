// Dice errors are refused in words (#1407, DEBT T178 (2) to (5)): what `rng.roll` will not roll is a RuleError, so any caller refuses its action and
// changes nothing; Overchannel refuses the use whose Necrotic dice pass the limit; a dice string's flat part is bounded in the checker and in `roll`;
// and the reader judges dice with the checker's own test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintEntry, lintRecord } from "../src/content/schema.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import * as shared from "../src/engine/shared.js";
import * as rng from "../src/rng.js";
import { game as portalGame, cast as castCircle } from "./portal-cross.test.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); assert.match(r.error, re); return r; };
const thrown = (fn) => { try { fn(); } catch (err) { return err; } return assert.fail("nothing was thrown"); };

// ---------- (2) a refused expression is a RuleError ----------
test("RuleError is one class: rng.js declares it, shared.js re-exports it, and `fail` and `roll` both throw it", () => {
  assert.equal(typeof rng.RuleError, "function", "rng.js exports RuleError");
  assert.equal(shared.RuleError, rng.RuleError, "the same class, not a copy");
  const refusal = thrown(() => shared.fail("No."));
  assert.ok(refusal instanceof shared.RuleError && refusal instanceof rng.RuleError && refusal instanceof Error);
  assert.equal(refusal.message, "No.");
  assert.equal(refusal.constructor.name, "RuleError", "ai.js tells a refusal by this name");
  const s = { rng: 5 };
  for (const x of ["3000000d6", "2001d4", "1d99999999999", "1d0"]) {
    const err = thrown(() => rng.roll(s, x));
    assert.ok(err instanceof shared.RuleError, `${x} is refused as a rule failure`);
    assert.ok(err instanceof rng.DiceError, x);
    assert.match(err.message, /most|no sides/, x);
  }
  assert.equal(s.rng, 5, "no die was thrown");
  assert.ok(!(thrown(() => rng.roll(s, "lots")) instanceof shared.RuleError), "a string that is not dice at all is still a bug, not a refusal");
});

// A monster in a fight, next to the wizard, with these actions put on it as a saved game or an import that skipped the checker would have them.
function field(actions) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM));
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id];
  g.actions = [...actions, ...g.actions];
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== g.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, g };
}
const step = (id, damage) => ({ id, name: "Gout", target: { creature: { reach: 5 } }, effects: [{ condition: "prone" }, { damage, type: "fire" }] });

test("an effect step (not a weapon's damageRoll) that meets dice `roll` refuses: the action is refused in words and the game is the same to the byte", () => {
  for (const [damage, words] of [["1d5000", /"1d5000" has dice of 5,000 sides; the most is 1,000\./], ["1d0", /"1d0" has a die with no sides\./]]) {
    const { s, g } = field([step("gout", damage)]);
    const before = JSON.stringify(s);
    let r;
    assert.doesNotThrow(() => { r = apply(s, { type: "act", actor: g.id, action: "gout", target: "wizard" }, DM); }, damage);
    no(r, words);
    assert.deepEqual(r.events, []);
    assert.equal(JSON.stringify(s), before, "no condition, no spent action, no stack, the dice where they were");
    // The same game goes on.
    ok(apply(s, { type: "act", actor: g.id, action: g.actions.find((a) => a.id !== "gout").id, target: "wizard" }, DM));
  }
});

// ---------- (3) Overchannel ----------
// SRD 5.2.1, Evoker, "Level 14: Overchannel": from the second use before a Long Rest the caster takes 2d12 Necrotic damage per level of the slot, and
// 1d12 more per level with each use after. The text sets no ceiling, so the engine does not cap it: it refuses the use whose dice `roll` would not throw.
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

test("Overchannel: the use whose Necrotic dice pass the limit is refused in words and changes nothing; the uses before it roll", () => {
  // The 200th use with a level 5 slot (the highest it takes): 200d12 per level, 1,000 dice, within what one roll throws and what the action's work allows. It is rolled, not capped.
  // (#1418, T186 (5): it was the 300th use, 1,500 dice; the Necrotic dice are now counted in the action's work, 1,200 with the cast's own, so past that the use is refused: dice-refusals-2.test.js.)
  const s = evoker(), e = s.entities.hero;
  e.uses.overchannel = 199;
  const r = ok(fireball(s, 5));
  assert.equal(selfHit(r).dice.length, 1000);
  assert.equal(e.uses.overchannel, 200);
  // The 400th at level 5 is the last that fits (2,000 dice); the 401st (2,005) is refused.
  const t = evoker(), w = t.entities.hero;
  w.uses.overchannel = 400;
  const before = JSON.stringify(t);
  let refused;
  assert.doesNotThrow(() => { refused = fireball(t, 5); });
  no(refused, /^Overchannel: Vex has used it 400 times since a Long Rest, and this use would deal 2,005d12 Necrotic damage to Vex; the engine rolls at most 2,000 dice at once\. A Long Rest starts the count again\.$/);
  assert.deepEqual(refused.events, []);
  assert.equal(JSON.stringify(t), before, "no slot spent, no use counted, no die thrown");
  // The spell without Overchannel is cast as ever, and a lower slot with fewer uses behind it still fits (4 x 251 = 1,004 dice; the 1,604 and 2,000 this once rolled are past the work meter now, #1418).
  ok(apply(structuredClone(t), { type: "cast", actor: "hero", spell: "fireball", hex: { q: 6, r: 0 }, slot: 5 }, DM));
  w.uses.overchannel = 250;
  assert.equal(selfHit(ok(fireball(t, 4))).dice.length, 1004);
  assert.equal(w.uses.overchannel, 251);
});

// ---------- (4) the flat part of a dice string ----------
const ranger = (damage = "1d8+4", die) => ({
  name: "Shale", cls: "Ranger", level: 5, ac: 16, hp: 44, speed: 30, prof: 3, size: "medium",
  abil: { str: 12, dex: 18, con: 14, int: 10, wis: 16, cha: 8 }, saveProf: ["str", "dex"],
  skills: ["perception", "stealth", "survival"], expertise: ["survival"], tools: ["thieves-tools"],
  attacks: [{ id: "longsword", name: "Longsword", type: "melee", bonus: 30, damage, dtype: "slashing", reach: 5, ...(die ? { die } : {}) }],
  castAbil: "wis", spells: ["cure-wounds"], slots: { 1: 4, 2: 2 }, gear: ["Longsword", "Studded Leather"], look: { color: "#3a7d44" },
});
const lint = (damage, die) => lintRecord(ranger(damage, die), { spells: SPELLS }).join(" | ");

test("DICE: a flat part of up to 999 either way passes; more is refused by the checker with a reason", () => {
  for (const d of ["1d8+4", "1d8+999", "1d8-999", "+999", "-999", "999d999+999", "1d8+0"]) assert.equal(lint(d), "", d);
  assert.match(lint("1d8+99999999999"), /its damage "1d8\+99999999999" is not dice like 1d8\+3 \(adds 99,999,999,999; the most is 999\)\./);
  assert.match(lint("1d8+1000"), /\(adds 1,000; the most is 999\)/);
  assert.match(lint("2d6-1000"), /\(takes off 1,000; the most is 999\)/);
  assert.match(lint("+5000"), /\(adds 5,000; the most is 999\)/);
  assert.match(lint("1d8", "1d8+123456"), /die is the dice its damage rolls \(adds 123,456; the most is 999\)/);
  assert.match(lint("1000d6+99999"), /\(1,000 dice; the most is 999\)/, "the count is said first");
  // Leading zeros are not dice either, but the reason given never contradicts itself ("adds 999; the most is 999"): no reason is given, as for "0999d6".
  for (const d of ["1d8+0999", "1d8-0005", "0999d6"]) { assert.match(lint(d), /is not dice like 1d8\+3\./, d); assert.doesNotMatch(lint(d), /most is/, d); }
});

test("a DM-typed record with an over-limit flat part is refused in words by addCharacter and editCharacter, and the game is the same to the byte", () => {
  const s = newGame(21);
  for (const bad of ["1d8+99999999999", "1d8-1000", "+1000"]) {
    const before = JSON.stringify(s);
    const r = no(apply(s, { type: "addCharacter", record: ranger(bad) }, DM), /can't be added/);
    assert.match(r.error, /the most is 999/, bad);
    assert.deepEqual(r.events, []);
    assert.equal(JSON.stringify(s), before, `${bad} added nothing`);
  }
  const id = ok(apply(s, { type: "addCharacter", record: ranger("1d8+999") }, DM)).events[0].id;          // the bound itself is allowed
  const before = JSON.stringify(s);
  const r = no(apply(s, { type: "editCharacter", actor: id, record: ranger("1d8+99999999999") }, DM), /can't be made/);
  assert.match(r.error, /adds 99,999,999,999; the most is 999/);
  assert.equal(JSON.stringify(s), before, "the edit changed nothing");
});

test("roll refuses a flat part past its limit before throwing a die, as a RuleError; an action that meets one is refused and changes nothing", () => {
  const s = { rng: 7 };
  for (const [x, words] of [["1d8+99999999999", /"1d8\+99999999999" adds 99,999,999,999; the most is 1,000\./], ["2d6-1001", /takes off 1,001; the most is 1,000/], ["1001", /adds 1,001/], ["+ 5000", /adds 5,000/]]) {
    const err = thrown(() => rng.roll(s, x));
    assert.ok(err instanceof shared.RuleError, x);
    assert.match(err.message, words, x);
  }
  assert.equal(s.rng, 7, "no die was thrown");
  assert.equal(rng.ROLL_MOST.flat, 1000);
  assert.equal(rng.roll(s, "1d1+1000").total, 1001);                                                            // the limit itself rolls
  assert.equal(rng.roll(s, "1d1-1000").bonus, -1000);
  assert.equal(rng.roll(s, "999").total, 999);
  // A saved game or an import that skipped the checker: the step's dice are refused where they are rolled.
  const { s: g0, g } = field([step("gout", "1d6+5000")]);
  const before = JSON.stringify(g0);
  no(apply(g0, { type: "act", actor: g.id, action: "gout", target: "wizard" }, DM), /"1d6\+5000" adds 5,000; the most is 1,000\./);
  assert.equal(JSON.stringify(g0), before);
});

// ---------- (5) the reader judges dice with the checker's test ----------
const P = "ember-folk";
const cinderling = (damage) => ({
  id: `hb-${P}-cinderling`, name: "Cinderling", source: `homebrew:${P}`, size: "small", type: "elemental", cr: 0.25, xp: 50, pb: 2, ac: 13, hp: 9, speed: { walk: 30 },
  abilities: { str: 8, dex: 14, con: 10, int: 6, wis: 10, cha: 8 }, resist: [], vulnerable: [], immune: [], traits: [],
  actions: [{ id: "scorch", name: "Scorch", text: "A burning touch.", target: { creature: { reach: 5 } }, effects: [{ attack: "melee", kind: "weapon", bonus: 4, onHit: [{ damage, type: "fire" }] }] }],
  tier: "auto", checked: false, text: "A small spirit of embers.",
});

test("a homebrew dice string over the bound: the checker refuses it and the reader says the same words, where it used to read it as dice", () => {
  const fine = cinderling("1d6+2");
  assert.deepEqual(lintEntry("monsters", fine, { pack: P, srd: CONTENT }), []);
  const good = readEntry("monsters", fine, { pack: P, srd: CONTENT });
  assert.deepEqual(good.problems, []);
  assert.equal(good.refused, false);
  assert.ok(good.numbers.some((n) => n.value === "1d6+2"), "dice the checker takes are read as dice");
  for (const bad of ["1000d6", "1d1000", "1d6+5000", "2d6-99999999999"]) {
    const m = cinderling(bad);
    const lint = lintEntry("monsters", m, { pack: P, srd: CONTENT }).join(" | ");
    assert.match(lint, /actions\[0\]\.effects\[0\]\.onHit\[0\]\.damage must be dice like 2d6\+3/, bad);
    const r = readEntry("monsters", m, { pack: P, srd: CONTENT });
    // #1418 (T186 (4)): the sentence now also says why ("(1,000 dice; the most is 999)"), so the reason is allowed before the full stop; the words before it are the same.
    assert.ok(r.problems.some((x) => /onHit\.0: the damage is not dice like 2d6\+3( \([^)]*\))?\./.test(x)), `${bad}: ${JSON.stringify(r.problems)}`);
    assert.equal(r.refused, true, bad);
    assert.ok(!r.numbers.some((n) => n.value === bad), `${bad} is not listed among the entry's numbers as dice`);
  }
});

// ---------- a dice refusal is not taken as "no" by a catch that carries on (review of #1407) ----------
// `thenFight` (engine/resolve.js) takes a RuleError from starting the fight as "no fight" and carries on. Dice `roll` refuses at the first creature's
// turn-start step come after the fight has begun: swallowed, they left a fight with no turn begun and frames on the stack. They go on up instead.
const B = { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 };
function ambush(seed, tempHp) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.entities.bard = makeEntity(derive({ name: "Bo", class: "bard", level: 5, subclass: "lore", abilities: B, skills: ["performance", "persuasion", "arcana"], spells: ["heroism"] }).record, { id: "bard", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "strikeFirst", value: "all" }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM));
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 } }, DM)).events[0].id];
  ok(apply(s, { type: "cast", actor: "bard", spell: "heroism", target: "wizard", slot: 1 }, DM));
  // Heroism's turn-start step, as a saved game that skipped the checker might hold it.
  const was = JSON.stringify(s.effects), now = was.replace(/"tempHp":"\+0"/, `"tempHp":"${tempHp}"`);
  if (tempHp !== "+0") assert.notEqual(now, was, "the step was found");
  s.effects = JSON.parse(now);
  return { s, hit: () => apply(s, { type: "act", actor: g.id, action: g.actions[0].id, target: "wizard" }, DM) };
}
test("a hostile act that starts a fight whose first turn meets refused dice is refused whole: no fight half begun, nothing left on the stack", () => {
  let tried = 0;
  for (let seed = 1; seed <= 40 && tried < 3; seed++) {
    // Only the seeds where the warded wizard acts first reach the step as the fight begins.
    const plain = ambush(seed, "+0");
    ok(plain.hit());
    if (!plain.s.encounter || current(plain.s) !== "wizard") continue;
    tried++;
    for (const bad of ["1d5000", "+5000"]) {
      const { s, hit } = ambush(seed, bad);
      const before = JSON.stringify(s);
      let r;
      assert.doesNotThrow(() => { r = hit(); }, `seed ${seed}`);
      no(r, bad === "+5000" ? /"\+5000" adds 5,000; the most is 1,000\./ : /"1d5000" has dice of 5,000 sides; the most is 1,000\./);
      assert.deepEqual(r.events, []);
      assert.equal(JSON.stringify(s), before, `seed ${seed}, ${bad}: no fight, no stack, the attack not made, the dice where they were`);
      assert.equal(s.encounter, null);
      assert.equal(s.stack, undefined);
    }
  }
  assert.ok(tried > 0, "some seed puts the wizard first");
});

// `through` (engine/crossing.js) tells the DM of a crossing a place will not take and leaves the creature where it stood. A dice refusal inside the
// arrival is not that. No route to one through checked content was found, so the host's map callback stands in for it here: the refusal goes up, the
// settle phase treats it as it treats every refusal after the handler is done (a throw, the game put back), and nothing is half-arrived.
test("a dice refusal inside a portal crossing is not told as 'could not be taken through': it goes up and the game is put back", () => {
  const s = portalGame();
  ok(castCircle(s));
  delete s.parked.tavern;
  const o = s.map.objects.find((x) => x.def === "portal");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: o.at.q - 1, r: o.at.r } }, DM));
  const before = JSON.stringify(s);
  const ctx = { ...DM, nodeMap: () => { throw new rng.DiceError('"1d5000" has dice of 5,000 sides; the most is 1,000.'); } };
  // #1418 (T186 (2)): a dice refusal after the handler is refused in the dice's own words (it was the settle-phase sentence, thrown), the game put back all the same.
  const refused = apply(s, { type: "move", actor: "fighter", to: o.at }, ctx);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, '"1d5000" has dice of 5,000 sides; the most is 1,000.');
  assert.equal(JSON.stringify(s), before, "the fighter is where it stood and nothing else changed");
  // An ordinary refusal there is still told to the DM alone, and the step into the portal stands.
  const r = ok(apply(s, { type: "move", actor: "fighter", to: o.at }, DM));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /could not be taken through/.test(e.text)));
});
