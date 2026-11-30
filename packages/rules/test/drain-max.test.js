// A Hit Point maximum lowered by the damage taken (`maxHp: { drain: 1, of? }`) and `of` on a drain heal
// (docs/specs/rules-expansion.md, "Healing from damage dealt (`drain`)", #1015). The Vampire Spawn's Bite is the case.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";
import { CONTENT } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { carryPlay } from "../src/engine/sheets.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const steps = (id, action) => CONTENT.monsters[id].actions.find((a) => a.id === action).effects;

// A vampire spawn beside the wizard; `prep(wizard, spawn, s)` sets the stage; the bite is made on a failed save unless `pass`.
function bite({ prep, pass = false, monster = "vampire-spawn", action = "bite", foeHp = 50, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 0 } }, DM));
  const id = ok(apply(s, { type: "spawn", monster, at: { q: 1, r: 0 } }, DM)).events[0].id, foe = s.entities[id], w = s.entities.wizard;
  Object.assign(w, { hp: 300, maxHp: 300 });
  w.abil.con = pass ? 100 : -100;
  foe.maxHp = 200; foe.hp = foeHp;
  prep?.(w, foe, s);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "act", actor: id, action, target: "wizard" }, DM));
  const dmg = (t) => r.events.filter((e) => e.type === "damage" && e.target === "wizard" && e.dtype === t).reduce((n, e) => n + e.amount, 0);
  return { s, r, w, foe, id, necrotic: dmg("necrotic"), piercing: dmg("piercing"), healed: r.events.filter((e) => e.type === "heal" && e.target === id), maxHps: r.events.filter((e) => e.type === "maxHp" && e.id === "wizard") };
}

test("the Bite's data: both drains name the Necrotic damage, the manual keeps only what is left", () => {
  for (const id of ["vampire", "vampire-spawn"]) {
    const f = steps(id, "bite")[0].onFail;
    assert.deepEqual(f.filter((x) => "maxHp" in x), [{ maxHp: { drain: 1, of: "necrotic" } }], id);
    assert.deepEqual(f.filter((x) => "heal" in x), [{ heal: { drain: 1, of: "necrotic" } }], id);
    assert.ok(f.findIndex((x) => "maxHp" in x) > f.findIndex((x) => x.type === "necrotic"));
    const m = f.filter((x) => "manual" in x);
    assert.equal(m.length, 1);
    assert.doesNotMatch(m[0].manual, /Hit Point maximum|regains/);
  }
});

test("a failed save: the vampire regains only the Necrotic damage, the maximum drops by it, Hit Points are capped", () => {
  const { w, foe, necrotic, piercing, healed, maxHps } = bite({ prep: (w) => { w.hp = 300; } });
  assert.ok(necrotic > 0 && piercing > 0, "both damage types landed");
  assert.equal(healed.length, 1);
  assert.equal(healed[0].amount, necrotic, "not the Piercing too");
  assert.equal(foe.hp, 50 + necrotic);
  assert.equal(w.maxHp, 300 - necrotic);
  assert.equal(w.maxLost, necrotic);
  assert.equal(w.hp, Math.min(300 - necrotic - piercing, w.maxHp));
  assert.deepEqual(maxHps.map((e) => [e.maxHp, e.hp]), [[w.maxHp, w.hp]]);
});

test("a creature that resists Necrotic: half the amount for the heal and for the maximum", () => {
  const plain = bite();
  const { w, necrotic, healed } = bite({ prep: (x) => { x.resist = [...(x.resist ?? []), "necrotic"]; } });
  assert.ok(necrotic > 0 && necrotic <= plain.necrotic);
  assert.equal(healed[0].amount, necrotic);
  assert.equal(w.maxHp, 300 - necrotic);
});

test("Temporary Hit Points it soaked were lost, so the maximum drops by them too", () => {
  const { w, necrotic, healed, r } = bite({ prep: (x) => { x.tempHp = 1000; } });
  const hit = r.events.filter((e) => e.type === "damage" && e.target === "wizard" && e.dtype === "necrotic");
  assert.ok(hit.some((e) => e.temp > 0), "the temporary points soaked it");
  assert.equal(w.maxHp, 300 - necrotic);
  assert.equal(healed[0].amount, necrotic);
  assert.equal(w.hp, w.maxHp, "its real Hit Points were untouched, and are capped at the new maximum");
});

test("a passed save: nothing is lowered and nothing is regained", () => {
  const { w, healed, maxHps, foe } = bite({ pass: true });
  assert.equal(w.maxHp, 300);
  assert.equal(w.maxLost, undefined);
  assert.equal(healed.length, 0);
  assert.equal(maxHps.length, 0);
  assert.equal(foe.hp, 50);
});

test("a maximum driven to 0 kills, whatever the creature is", () => {
  for (const kind of ["pc", "monster"]) {
    const { w, r } = bite({ prep: (x) => { x.maxHp = 3; x.hp = 3; x.tempHp = 1000; x.kind = kind; } });      // the temporary points soak it, so only the maximum can kill
    assert.equal(w.maxHp, 0, kind);
    assert.equal(w.dead, true, kind);
    assert.equal(w.hp, 0);
    assert.ok(r.events.some((e) => e.type === "died" && e.id === "wizard"), kind);
  }
});

test("a Long Rest gives the maximum back before Hit Points are set to it; two bites add up", () => {
  const { s, w, necrotic } = bite({ prep: (x) => { x.hp = 100; } });
  assert.equal(w.maxLost, necrotic);
  // A second bite adds to what was lost.
  const first = necrotic;
  const foe = Object.values(s.entities).find((e) => e.side !== "party");
  ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  for (let i = 0; i < 20 && current(s) !== foe.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r2 = ok(apply(s, { type: "act", actor: foe.id, action: "bite", target: "wizard" }, DM));
  const n2 = r2.events.filter((e) => e.type === "damage" && e.target === "wizard" && e.dtype === "necrotic").reduce((n, e) => n + e.amount, 0);
  assert.equal(w.maxLost, first + n2, "two bites add up");
  assert.equal(w.maxHp, 300 - first - n2);
  s.encounter = null;
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(w.maxHp, 300);
  assert.equal(w.maxLost, undefined);
  assert.equal(w.hp, 300);
});

test("Clay Golem's Slam lowers the maximum by the Acid damage only, not the Bludgeoning", () => {
  const { w, r, healed } = bite({ monster: "clay-golem", action: "slam", prep: (x) => { x.ac = -50; } });
  const hit = r.events.filter((e) => e.type === "damage" && e.target === "wizard");
  const by = (t) => hit.filter((e) => e.dtype === t).reduce((n, e) => n + e.amount, 0);
  assert.ok(by("acid") > 0 && by("bludgeoning") > 0);
  assert.equal(w.maxHp, 300 - by("acid"));
  assert.equal(healed.length, 0, "a golem regains nothing");
});

test("0 damage taken (Immunity) lowers nothing and sends nothing", () => {
  const { w, maxHps } = bite({ prep: (x) => { x.immune = [...(x.immune ?? []), "necrotic"]; } });
  assert.equal(w.maxHp, 300);
  assert.equal(w.maxLost, undefined);
  assert.equal(maxHps.length, 0);
});

// ---------- review of #1016 ----------
test("the Succubus's Draining Kiss lowers the maximum on a failure and on a success alike (SRD: \"Failure or Success\"), by the damage taken", () => {
  assert.equal(steps("succubus", "draining-kiss")[0].onFail.some((x) => "manual" in x), false, "no manual line is left");
  for (const pass of [false, true]) {
    const { w, r, maxHps } = bite({ monster: "succubus", action: "draining-kiss", pass });
    const sv = r.events.find((e) => e.type === "save" && e.id === "wizard");
    assert.equal(sv.success, pass);
    const taken = r.events.filter((e) => e.type === "damage" && e.target === "wizard").reduce((n, e) => n + e.amount, 0);
    assert.ok(taken > 0, "half of 3d8 is at least 1");
    assert.equal(w.maxHp, 300 - taken, pass ? "a success: the halved damage" : "a failure: all of it");
    assert.equal(w.maxLost, taken);
    assert.equal(maxHps.length, 1);
    assert.equal(r.events.some((e) => e.type === "manual" && /successful save/.test(e.text ?? "")), false);
  }
});

test("Aid ending on a creature a drain has brought below Aid's own points: the maximum stops at 0 and the creature dies, never below 0", () => {
  // The wizard: maximum 8, Aid makes it 13, a bite drains it; when Aid ends, 5 comes off what is left.
  const aided = (base) => bite({ prep: (w, foe, s) => {
    Object.assign(w, { maxHp: base, hp: base, tempHp: 1000 });      // the temporary points soak the bite, so only the maximum moves
    const c = s.entities.cleric; c.slots = { ...c.slots, 2: 2 }; c.slotsMax = { ...c.slotsMax, 2: 2 };
    for (const k of ["prepared", "spells"]) if (!c[k]?.includes("aid")) (c[k] ??= []).push("aid");
    ok(apply(s, { type: "place", actor: "cleric", to: { q: -1, r: 0 } }, DM));
    ok(apply(s, { type: "cast", actor: "cleric", spell: "aid", targets: ["wizard"], slot: 2 }, DM));
    assert.equal(w.maxHp, base + 5);
  } });
  const probe = aided(100), n = probe.necrotic;      // the same seed and setup: the same bite
  assert.ok(n > 5);
  for (const [left, dies] of [[3, true], [5, true], [6, false]]) {      // what the maximum is after the bite, with Aid still on
    const { s, w, necrotic } = aided(n + left - 5);
    assert.equal(necrotic, n);
    assert.deepEqual([w.maxHp, w.dead ?? false], [left, false]);
    const r = ok(apply(s, { type: "endEffect", effect: s.effects.find((x) => x.spell === "aid").id }, DM));
    assert.equal(w.maxHp, Math.max(0, left - 5), "never below 0");
    assert.ok(w.hp >= 0 && w.hp <= w.maxHp);
    assert.equal(w.dead === true, dies, `left ${left}`);
    assert.equal(r.events.some((e) => e.type === "died" && e.id === "wizard"), dies);
    assert.deepEqual(r.events.filter((e) => e.type === "maxHp" && e.id === "wizard").map((e) => e.maxHp), [Math.max(0, left - 5)]);
    if (dies) assert.equal(w.hp, 0);
    // What Aid's end could not take (the maximum stopped at 0) had been taken by the drain: it comes off `maxLost`, so the two still add up to the sheet's own maximum.
    assert.equal(w.maxHp + (w.maxLost ?? 0), n + left - 5, `left ${left}: the maximum and what a Long Rest gives back make the creature's own maximum`);
  }
});

// ---------- the lint ----------
const SRC = "homebrew:drainmax";
const spell = (effects) => ({
  id: "hb-drainmax-touch", name: "Drain Max", source: SRC, level: 3, school: "necromancy", classes: ["wizard"], time: "action", range: "touch",
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ attack: "melee", kind: "spell", onHit: effects }], tier: "auto", checked: false, text: "A touch that eats at the maximum.",
});
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "drainmax" });
const N = { damage: "3d6", type: "necrotic" }, P = { damage: "1d4", type: "piercing" };

test("lint: maxHp is { drain: 1, of? } after a damage step of its list; `of` is a type some earlier damage step has", () => {
  assert.deepEqual(problems(spell([N, { maxHp: { drain: 1 } }])), []);
  assert.deepEqual(problems(spell([P, N, { maxHp: { drain: 1, of: "necrotic" } }, { heal: { drain: 1, of: "necrotic" } }])), []);
  const bad = (e, re) => assert.match(JSON.stringify(problems(e)), re);
  bad(spell([{ maxHp: { drain: 1 } }, N]), /after a `damage` step/);
  bad(spell([{ maxHp: { drain: 1 } }]), /after a `damage` step/);
  bad(spell([N, { maxHp: { drain: 0.5 } }]), /maxHp/);
  bad(spell([N, { maxHp: { drain: 2 } }]), /maxHp/);
  bad(spell([N, { maxHp: {} }]), /maxHp/);
  bad(spell([N, { maxHp: { drain: 1, dice: "1d4" } }]), /maxHp/);
  bad(spell([N, { maxHp: { drain: 1, of: "fire" } }]), /of: 'fire'/);
  bad(spell([P, { maxHp: { drain: 1, of: "necrotic" } }]), /of: 'necrotic'/);
  bad(spell([{ maxHp: { drain: 1, of: "necrotic" } }, N]), /of: 'necrotic'/);
  bad(spell([P, { heal: { drain: 1, of: "necrotic" } }]), /of: 'necrotic'/);
  bad(spell([N, { heal: { drain: 1, of: "fire" } }]), /of: 'fire'/);
  bad(spell([N, { maxHp: { drain: 1, of: "mauve" } }]), /damage type/);
  // `of` is counted from the damage steps nearest above it (the run that lands together), not from any earlier one.
  const C = { condition: "prone" };
  bad(spell([N, C, P, { maxHp: { drain: 1, of: "necrotic" } }]), /of: 'necrotic'/);
  bad(spell([N, C, P, { heal: { drain: 1, of: "necrotic" } }]), /of: 'necrotic'/);
  assert.deepEqual(problems(spell([P, C, P, N, { maxHp: { drain: 1, of: "necrotic" } }])), []);
});

// ---------- a creature remade from its sheet keeps the reduction ----------
test("remaking a creature (levelling, gear) keeps its lowered maximum: the new maximum less what was lost", () => {
  const s = newGame(7), e = s.entities.fighter;
  Object.assign(e, { maxHp: 30, hp: 25, maxLost: 8 });
  const fresh = structuredClone(e); fresh.maxHp = 50; delete fresh.maxLost;
  carryPlay(e, fresh, {});
  assert.equal(fresh.maxHp, 42);
  assert.equal(fresh.maxLost, 8);
  assert.equal(fresh.hp, 37, "the damage it had taken (5) stays");
  // A reduction as big as the new maximum leaves 1.
  const small = structuredClone(e); small.maxHp = 4; delete small.maxLost;
  carryPlay(e, small, {});
  assert.equal(small.maxHp, 1);
  assert.equal(small.maxLost, 3);
  // Nothing lost: no field.
  const plain = structuredClone(s.entities.rogue); const fresh2 = structuredClone(plain);
  carryPlay(plain, fresh2, {});
  assert.equal(fresh2.maxLost, undefined);
});
