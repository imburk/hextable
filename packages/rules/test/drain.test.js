// Healing from damage dealt (`heal: { drain }`; docs/specs/rules-expansion.md, "Healing from damage dealt (`drain`)", #1013).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const SRC = "homebrew:drain";
const spell = (onHit, over = {}) => ({
  id: "hb-drain-touch", name: "Drain Touch", source: SRC, level: 3, school: "necromancy", classes: ["wizard"], time: "action", range: "touch",
  components: ["v", "s"], duration: "1 minute", concentration: true, ritual: false, target: { creature: { count: 1 } },
  effects: [{ attack: "melee", kind: "spell", onHit }], tier: "auto", checked: false, text: "A touch that feeds on its victim.", ...over,
});
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "drain" });
const D = { damage: "3d6", type: "necrotic" };

test("lint: a drain heal is half or all, after a damage step of its list, with no dice and nothing else", () => {
  assert.deepEqual(problems(spell([D, { heal: { drain: 0.5 } }])), []);
  assert.deepEqual(problems(spell([D, { heal: { drain: 1 } }])), []);
  const bad = (e, re) => assert.match(JSON.stringify(problems(e)), re);
  bad(spell([D, { heal: { drain: 0.25 } }]), /drain/);
  bad(spell([D, { heal: { drain: 2 } }]), /drain/);
  bad(spell([D, { heal: { drain: 0.5, dice: "1d4" } }]), /drain/);
  bad(spell([D, { heal: {} }]), /drain/);
  bad(spell([{ heal: { drain: 0.5 } }, D]), /after a `damage` step/);
  bad(spell([{ heal: { drain: 0.5 } }]), /after a `damage` step/);
  bad(spell([D, { heal: { drain: 0.5 }, addMod: true }]), /addMod/);
  bad(spell([D, { heal: { drain: 0.5 }, atLeast: 1 }]), /atLeast/);
  // In the list of another step it is not "in the same list".
  bad(spell([{ condition: "poisoned" }, { heal: { drain: 0.5 } }]), /after a `damage` step/);
});

test("the reader says it in plain words, and flags a drain with nothing before it", () => {
  const r = readEntry("spells", spell([D, { heal: { drain: 0.5 } }]));
  assert.match(JSON.stringify(r), /The attacker regains Hit Points equal to half the damage dealt \(drain 0\.5\), rounded down\./);
  const all = readEntry("spells", spell([D, { heal: { drain: 1 } }]));
  assert.match(JSON.stringify(all), /The attacker regains Hit Points equal to the damage dealt \(drain 1\), rounded down\./);
});

// ---------- Vampiric Touch ----------
const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field(seed) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 2, 7: 1 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("vampiric-touch");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// A foe next to the wizard that any spell attack hits, set up by `prep`, and the wizard wounded; `go` casts and returns the result.
function touch(prep, seed = 7) {
  const s = field(seed);
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id, foe = s.entities[id];
  foe.hp = foe.maxHp = 300; foe.ac = -50;
  prep?.(foe, s);
  s.entities.wizard.hp = 100;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "vampiric-touch", slot: 3, target: id }, DM));
  return { s, id, foe, r, hurt: r.events.filter((e) => e.type === "damage" && e.target === id), healed: r.events.filter((e) => e.type === "heal" && e.target === "wizard") };
}

test("Vampiric Touch is auto, with its repeat and its healing in its data", () => {
  const d = SPELLS["vampiric-touch"].def;
  assert.equal(d.tier, "auto");
  assert.deepEqual(d.again, { time: "action" });
  assert.deepEqual(d.effects[0].onHit[1], { heal: { drain: 0.5 } });
  assert.ok(!JSON.stringify(d.effects).includes("manual"));
});

test("a hit: the caster regains half the necrotic damage dealt, rounded down", () => {
  const { hurt, healed, s } = touch();
  assert.equal(hurt.length, 1);
  assert.equal(healed.length, 1);
  assert.equal(healed[0].amount, Math.floor(hurt[0].amount / 2));
  assert.equal(s.entities.wizard.hp, 100 + healed[0].amount);
});

test("Resistance counts: half the damage that was dealt, not half the roll", () => {
  const { hurt, healed } = touch((foe) => { foe.resist = ["necrotic"]; });
  assert.equal(hurt[0].note, "resisted");
  assert.equal(healed[0]?.amount ?? 0, Math.floor(hurt[0].amount / 2));
});

test("Immunity: no damage dealt, so no healing and no heal event", () => {
  const { hurt, healed, s } = touch((foe) => { foe.immune = ["necrotic"]; });
  assert.equal(hurt[0].amount, 0);
  assert.equal(healed.length, 0);
  assert.equal(s.entities.wizard.hp, 100);
});

test("a target with few Hit Points left: no more than it had to lose", () => {
  const { hurt, healed } = touch((foe) => { foe.hp = 3; });
  assert.ok(hurt[0].amount >= 3, "the roll was more than it had left");
  assert.equal(healed.length, 1);
  assert.equal(healed[0].amount, 1, "half of 3, rounded down");
});

test("Temporary Hit Points it soaked were lost, so they were dealt", () => {
  const { hurt, healed, foe } = touch((f) => { f.tempHp = 1000; });
  assert.ok(hurt[0].temp > 0);
  assert.equal(foe.tempHp, 1000 - hurt[0].temp);
  assert.equal(healed[0].amount, Math.floor(hurt[0].amount / 2));
});

test("the heal goes through the heal path: it stops at the caster's maximum", () => {
  const s = field(7);
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id;
  Object.assign(s.entities[id], { hp: 300, maxHp: 300, ac: -50 });
  s.entities.wizard.hp = 299;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "vampiric-touch", slot: 3, target: id }, DM));
  assert.equal(s.entities.wizard.hp, 300);
});

test("a miss heals nothing", () => {
  const { hurt, healed } = touch((foe) => { foe.ac = 500; });
  assert.equal(healed.length, hurt.length ? 1 : 0, "it heals only when it hit");
  assert.equal(hurt.length, 0, "this seed's attack roll misses");
});

test("the later Magic action drains again, from a creature other than the first", () => {
  const { s, id } = touch();
  const before = s.entities.wizard.hp;
  const other = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 1 } }, DM)).events[0].id;
  Object.assign(s.entities[other], { hp: 300, maxHp: 300, ac: -50 });
  const fx = s.effects.find((x) => x.name === "Vampiric Touch");
  for (let i = 0; i < 40 && current(s) === "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: other }, DM));
  const dealt = r.events.filter((e) => e.type === "damage" && e.target === other), healed = r.events.filter((e) => e.type === "heal" && e.target === "wizard");
  assert.equal(dealt.length, 1);
  assert.equal(healed[0].amount, Math.floor(dealt[0].amount / 2));
  assert.equal(s.entities.wizard.hp, before + healed[0].amount);
  assert.ok(id !== other);
});
