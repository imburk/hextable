// #1132: a shield that answers a hit (`retort` on attack.received): Fire Shield. The attacker of a melee hit from within 5 feet takes 2d8 of the type
// that answers the caster's choice (Resistance to Cold: Fire; Resistance to Fire: Cold). Docs: docs/specs/rules-expansion.md, "Build notes: #1132".
// Every cast and attack goes through apply(); the dice are the game's seeded ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { modifiers } from "../src/modifiers.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS["fire-shield"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });
const retortStep = def.effects[1].modifier;

// A wizard at (0,0) who has cast Fire Shield (choice `pick`), and monsters named by letter at the given hexes, no fight begun.
function scene(seed, pick, foes, { wizardAc = 1, hp = 900 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 8]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const all = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 9, 8: 9, 9: 9 };
  Object.assign(s.entities.wizard, { slots: { ...all }, slotsMax: { ...all }, hp: 900, maxHp: 900, ac: wizardAc });
  s.entities.wizard.spells.push("fire-shield");
  const by = {};
  for (const [name, monster, q, r] of foes) {
    ok(apply(s, { type: "spawn", monster, at: { q, r }, name }, DM));
    const e = Object.values(s.entities).find((x) => x.name === name);
    e.hp = e.maxHp = hp;
    by[name] = e;
  }
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-shield", choice: pick, slot: 4 }, DM));
  return { s, by, cast };
}
// A fight is begun (once) and turns are passed until it is `who`'s, which then takes `action` at the wizard.
function swing(sc, who, action) {
  const { s } = sc, id = sc.by[who].id;
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return ok(apply(s, { type: "act", actor: id, action, target: "wizard" }, DM)).events;
}
const hits = (ev) => ev.filter((x) => x.type === "attack" && x.hit);
const burned = (ev, id) => ev.filter((x) => x.type === "damage" && x.target === id && x.by === "wizard");
// The first seed whose swing satisfies `want`.
function find(pick, foes, opts, run, want) {
  for (let seed = 1; seed <= 80; seed++) { const sc = scene(seed, pick, foes, opts), ev = run(sc); if (want(ev, sc)) return { ev, sc, seed }; }
  assert.fail("no seed of 80 gave the case");
}

test("the entry reads: auto (the light is a light step, the answer is data), nothing is left to the DM", () => {
  assert.equal(def.tier, "auto");   // #1680: the light is a `light` step, so nothing is left to the DM
  assert.deepEqual(lint(def), []);
  assert.deepEqual(retortStep, { on: "attack.received", op: "retort", value: "2d8", types: ["chosen"], opposite: true, when: ["within5", "melee"] });
  const said = JSON.stringify(readEntry("spell", def, {}));
  assert.match(said, /2d8 damage dealt to a creature whose attack roll hits it/);
  assert.match(said, /Cold is answered with Fire/);
  assert.equal(def.effects.filter((x) => "manual" in x).length, 0);
  assert.deepEqual(def.effects[2], { light: { bright: 10, dim: 10 } });
});

test("the linter holds a retort to what it is", () => {
  const mk = (m, d = {}) => ({ ...def, ...d, effects: [def.effects[0], { modifier: { ...retortStep, ...m } }] });
  assert.deepEqual(lint(mk({})), []);
  assert.match(lint(mk({ value: 5 })).join(), /dice such as/);
  assert.match(lint(mk({ types: ["fire", "cold"] })).join(), /one damage type/);
  assert.match(lint(mk({ when: ["within5"] })).join(), /hold `melee`/);
  assert.match(lint(mk({ on: "attack.roll" })).join(), /on attack\.received/);
  assert.match(lint(mk({ uses: 1 })).join(), /no `uses`/);
  assert.match(lint(mk({ opposite: 1 })).join(), /opposite/);
  assert.match(lint(mk({ types: ["acid"], opposite: true })).join(), /opposite/);
  assert.match(lint(mk({}, { choice: { of: "damageType", from: ["cold", "fire", "acid"] } })).join(), /Cold and Fire only/);
  assert.match(lint(mk({}, { choice: { of: "damageType" } })).join(), /Cold and Fire only/);
});

test("a melee hit from 5 feet: the attacker takes 2d8 Fire for Resistance to Cold, 2d8 Cold for Resistance to Fire", () => {
  for (const [pick, type, resisted] of [["cold", "fire", "cold"], ["fire", "cold", "fire"]]) {
    const { ev, sc } = find(pick, [["A", "goblin-warrior", 1, 0]], {}, (c) => swing(c, "A", "scimitar"), (e) => hits(e).length === 1);
    const a = sc.by.A, hurt = burned(ev, a.id);
    assert.equal(hurt.length, 1, `${pick}: one burst`);
    assert.equal(hurt[0].dtype, type);
    assert.deepEqual(hurt[0].dice.map((d) => d.sides), [8, 8], "2d8 rolled");
    assert.equal(hurt[0].amount, hurt[0].dice[0].value + hurt[0].dice[1].value);
    assert.equal(a.hp, 900 - hurt[0].amount);
    assert.ok(ev.findIndex((x) => x.type === "attack") < ev.indexOf(hurt[0]), "after the attack roll");
    assert.deepEqual(sc.s.effects.find((f) => f.spell === "fire-shield").parts[0].modifier.types, [resisted], "the Resistance is the choice");
    assert.ok(a.hp < 900, "the attacker lost Hit Points");
    assert.equal(sc.s.entities.wizard.reactionUsed ?? false, false, "no Reaction was spent");
  }
});

test("a miss, and a ranged attack from 5 feet, do nothing to the attacker", () => {
  const miss = find("cold", [["A", "goblin-warrior", 1, 0]], { wizardAc: 99 }, (c) => swing(c, "A", "scimitar"), (e) => e.some((x) => x.type === "attack" && !x.hit && !x.crit));
  assert.equal(burned(miss.ev, miss.sc.by.A.id).length, 0);
  assert.equal(miss.sc.by.A.hp, 900);
  const far = find("cold", [["A", "goblin-warrior", 1, 0]], {}, (c) => swing(c, "A", "shortbow"), (e) => hits(e).length === 1);
  assert.equal(burned(far.ev, far.sc.by.A.id).length, 0, "a ranged attack roll is not a melee one");
  assert.equal(far.sc.by.A.hp, 900);
});

test("a melee hit from 10 feet (a reach weapon) sets nothing off", () => {
  const { ev, sc } = find("cold", [["B", "bugbear-warrior", 2, 0]], {}, (c) => swing(c, "B", "grab"), (e) => hits(e).length === 1);
  assert.equal(burned(ev, sc.by.B.id).length, 0);
  assert.equal(sc.by.B.hp, 900);
});

test("the shield is gone when the effect ends: after 10 minutes, and when it is ended", () => {
  const s10 = scene(5, "cold", [["A", "goblin-warrior", 1, 0]]);
  assert.equal(modifiers(s10.s, s10.s.entities.wizard, "attack.received", { attacker: s10.by.A, target: s10.s.entities.wizard, ranged: false }, "target").retort.length, 1);
  ok(apply(s10.s, { type: "advanceTime", minutes: 9 }, DM));
  assert.equal(s10.s.effects.length, 1, "still lit after 9 minutes");
  ok(apply(s10.s, { type: "advanceTime", minutes: 1 }, DM));
  assert.equal(s10.s.effects.length, 0, "ended at 10");
  assert.equal(modifiers(s10.s, s10.s.entities.wizard, "attack.received", { attacker: s10.by.A, target: s10.s.entities.wizard, ranged: false }, "target").retort.length, 0);
  const { ev, sc } = find("fire", [["A", "goblin-warrior", 1, 0]], {}, (c) => { ok(apply(c.s, { type: "endEffect", effect: c.s.effects[0].id }, DM)); return swing(c, "A", "scimitar"); }, (e) => hits(e).length === 1);
  assert.equal(burned(ev, sc.by.A.id).length, 0, "ended by the DM: no answer");
});

test("an attacker killed by the shield takes nothing more, and the hit it made still lands", () => {
  const { ev, sc } = find("cold", [["A", "goblin-warrior", 1, 0]], { hp: 1 }, (c) => swing(c, "A", "scimitar"), (e) => hits(e).length === 1);
  const a = sc.by.A;
  assert.equal(a.dead, true);
  assert.equal(burned(ev, a.id).length, 1, "the shield burst once, not again on a dead creature");
  assert.ok(ev.some((x) => x.type === "damage" && x.target === "wizard"), "the goblin's own hit was dealt");
  assert.ok(sc.s.entities.wizard.hp < 900);
});

test("a creature with Resistance to the answer takes half, one immune takes none", () => {
  const { ev, sc } = find("cold", [["A", "goblin-warrior", 1, 0]], {}, (c) => { c.by.A.resist = ["fire"]; return swing(c, "A", "scimitar"); }, (e) => hits(e).length === 1);
  const [half] = burned(ev, sc.by.A.id);
  assert.equal(half.amount, Math.floor((half.dice[0].value + half.dice[1].value) / 2));
  const none = find("cold", [["A", "goblin-warrior", 1, 0]], {}, (c) => { c.by.A.immune = ["fire"]; return swing(c, "A", "scimitar"); }, (e) => hits(e).length === 1);
  assert.equal(none.sc.by.A.hp, 900);
  assert.equal(burned(none.ev, none.sc.by.A.id)[0]?.amount ?? 0, 0);
});

test("an Opportunity Attack against the caster as it walks out of reach is a melee hit from 5 feet: the shield answers it", () => {
  const { ev, sc } = find("cold", [["A", "goblin-warrior", 1, 0], ["Z", "goblin-warrior", 3, 5]], {}, (c) => {
    ok(apply(c.s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
    for (let i = 0; i < 40 && current(c.s) !== "wizard"; i++) ok(apply(c.s, { type: "endTurn", actor: current(c.s) }, DM));
    return ok(apply(c.s, { type: "move", actor: "wizard", to: { q: -2, r: 0 } }, DM)).events;
  }, (e) => e.some((x) => x.type === "attack" && x.hit && x.tag?.opportunity !== undefined || x.type === "attack" && x.hit && x.opportunity));
  const hurt = burned(ev, sc.by.A.id);
  assert.equal(hurt.length, 1, "the goblin's Opportunity Attack hit from the square it stood in, 5 feet away: the shield answered");
  assert.equal(hurt[0].dtype, "fire");
});
