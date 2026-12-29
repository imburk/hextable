// MUST5 (#2295): the last of the six small vocabulary jobs of docs/PATH-TO-0.2.md, checked against SRD 5.2.1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { derive } from "../src/derive.js";
import { passive } from "../src/engine/rolls.js";
import { modifiers } from "../src/modifiers.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field(seed, ...spells) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -13, r: 0 } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push(...spells);
  return s;
}
const spawn = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
const sink = (e, ab) => { e.abil[ab] = 1; e.saveBonus = { ...(e.saveBonus ?? {}), [ab]: -30 }; };
const lift = (e, ab) => { e.saveBonus = { ...(e.saveBonus ?? {}), [ab]: 40 }; };
const fxOf = (s, spell) => effectsOf(s).find((x) => x.spell === spell);

test("Ray of Enfeeblement: the target saves at the end of each of its turns, and one success ends the whole spell", () => {
  assert.equal(SPELLS["ray-of-enfeeblement"].def.tier, "auto");
  const s = field(5, "ray-of-enfeeblement"), a = spawn(s, -9, 0);
  sink(a, "con");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "ray-of-enfeeblement", target: a.id }, DM));
  turnOf(s, a.id);
  const failed = ok(apply(s, { type: "endTurn", actor: a.id }, DM)).events.filter((e) => e.type === "save" && e.id === a.id);
  assert.equal(failed.length, 1, "one save, not one a part");
  assert.equal(fxOf(s, "ray-of-enfeeblement").parts.filter((p) => !p.ended).length, 4, "nothing ends on a failure");
  lift(a, "con");
  turnOf(s, a.id);
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  assert.equal(fxOf(s, "ray-of-enfeeblement"), undefined, "the spell has ended, all four parts with it");
});

test("Hideous Laughter: one save a turn, and a success ends Prone's effect and Incapacitated together", () => {
  const s = field(5, "hideous-laughter"), a = spawn(s, -9, 0);
  sink(a, "wis");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hideous-laughter", target: a.id }, DM));
  assert.ok(a.cond.incapacitated && a.cond.prone);
  lift(a, "wis");
  turnOf(s, a.id);
  const saves = ok(apply(s, { type: "endTurn", actor: a.id }, DM)).events.filter((e) => e.type === "save" && e.id === a.id);
  assert.equal(saves.length, 1);
  assert.equal(a.cond.incapacitated, undefined);
  assert.equal(fxOf(s, "hideous-laughter"), undefined);
});

test("Stinking Cloud: a creature that starts its turn in the Sphere and fails is Poisoned, with no action or Bonus Action, until that turn ends", () => {
  assert.equal(SPELLS["stinking-cloud"].def.tier, "auto");
  const s = field(5, "stinking-cloud"), a = spawn(s, -4, 0);
  sink(a, "con");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "stinking-cloud", hex: { q: -4, r: 0 } }, DM));
  assert.equal(a.cond.poisoned, undefined, "nothing until it starts a turn there");
  turnOf(s, a.id);
  assert.ok(a.cond.poisoned);
  assert.deepEqual([s.encounter.budget.action, s.encounter.budget.bonus], [0, 0]);
  assert.ok(s.encounter.budget.move > 0, "it may still move");
  const refused = apply(s, { type: "dash", actor: a.id }, DM);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Stinking Cloud/);
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  assert.equal(a.cond.poisoned, undefined, "gone at the end of that very turn");
  assert.equal(fxOf(s, "stinking-cloud").parts.some((p) => p.noActions && !p.ended), false);
});

test("Stinking Cloud: a success keeps the turn whole", () => {
  const s = field(5, "stinking-cloud"), a = spawn(s, -4, 0);
  lift(a, "con");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "stinking-cloud", hex: { q: -4, r: 0 } }, DM));
  turnOf(s, a.id);
  assert.equal(a.cond.poisoned, undefined);
  assert.equal(s.encounter.budget.action, 1);
});

test("Hideous Laughter upcast: one target's successful save ends it on that target alone", () => {
  const s = field(5, "hideous-laughter"), a = spawn(s, -9, 0), b = spawn(s, -9, 2);
  sink(a, "wis"); sink(b, "wis");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hideous-laughter", targets: [a.id, b.id], slot: 2 }, DM));
  assert.ok(a.cond.incapacitated && b.cond.incapacitated);
  lift(a, "wis");
  turnOf(s, a.id);
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  assert.equal(a.cond.incapacitated, undefined);
  assert.ok(b.cond.incapacitated, "the other goes on laughing");
  assert.ok(fxOf(s, "hideous-laughter"), "and the spell with it");
  lift(b, "wis");
  turnOf(s, b.id);
  ok(apply(s, { type: "endTurn", actor: b.id }, DM));
  assert.equal(fxOf(s, "hideous-laughter"), undefined);
});

test("Stinking Cloud: a controlled mount that fails has no action on its rider's turn", () => {
  const s = field(5, "stinking-cloud"), fighter = s.entities.fighter;
  spawn(s, 8, 0);
  fighter.pos = { q: -4, r: 0, z: 0 };
  const horse = s.entities[ok(apply(s, { type: "spawn", monster: "warhorse", at: { q: -3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id];
  horse.side = "party"; horse.hp = horse.maxHp = 300;
  sink(horse, "con"); lift(fighter, "con");
  fight(s); turnOf(s, "fighter");
  ok(apply(s, { type: "mount", actor: "fighter", mount: horse.id }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "stinking-cloud", hex: { q: horse.pos.q, r: horse.pos.r } }, DM));
  turnOf(s, "fighter");
  assert.ok(horse.cond.poisoned, "it started its turn, its rider's, in the cloud");
  assert.equal(s.encounter.budget.mount.action, 0);
  for (const type of ["dash", "disengage", "dodge"]) {
    const r = apply(s, { type, actor: horse.id }, DM);
    assert.equal(r.ok, false, type);
    assert.match(r.error, /Stinking Cloud/, type);
  }
  ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
  assert.equal(horse.cond.poisoned, undefined, "gone at the end of that turn");
});

test("Stinking Cloud: Action Surge is refused under the bar, and its use is kept", () => {
  const s = field(5, "stinking-cloud"), f = s.entities.fighter;
  spawn(s, 8, 0);
  f.pos = { q: -4, r: 0, z: 0 };
  const second = derive({ name: "Brenna", class: "fighter", level: 2, abilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: ["longsword"] }).record;
  f.feats = [...(f.feats ?? []), second.feats.find((x) => x.id === "action-surge")];
  f.uses = { ...(f.uses ?? {}), "action-surge": 1 };
  sink(f, "con");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "stinking-cloud", hex: { q: -4, r: 0 } }, DM));
  turnOf(s, "fighter");
  assert.ok(f.cond.poisoned);
  const uses = f.uses["action-surge"];
  const r = apply(s, { type: "feature", actor: "fighter", feature: "action-surge" }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /Stinking Cloud/);
  assert.equal(f.uses["action-surge"], uses);
});

// Only the wizard of the party, so that the orb has no ally to leap to.
const alone = (seed) => { const s = field(seed, "chromatic-orb"); for (const id of ["fighter", "rogue", "cleric"]) delete s.entities[id]; return s; };
// Chromatic Orb's leap (#2295). The dice are seeded: cast on fresh tables until the d8s match (or do not), and answer the question.
const orbTable = (seed, slot = 1) => {
  const s = alone(seed), a = spawn(s, -9, 0), b = spawn(s, -7, 0), c = spawn(s, -5, 0);
  a.ac = b.ac = c.ac = 1;
  fight(s); turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "chromatic-orb", target: a.id, choice: "fire", slot }, DM));
  return { s, a, b, c, r };
};
const answer = (s, take) => ok(apply(s, { type: "react", prompt: s.pending.n, take }, DM));
const find = (want, slot) => { for (let seed = 1; seed < 200; seed++) { const t = orbTable(seed, slot); if (want(t)) return t; } return assert.fail("no seed found"); };

test("Chromatic Orb: two matching d8s let the caster choose another creature within 30 feet, with a new attack and damage", () => {
  assert.equal(SPELLS["chromatic-orb"].def.tier, "auto");
  const { s, a, b, c } = find((t) => !!t.s.pending);
  assert.equal(s.pending.ask.trigger, "leap");
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction).sort(), [b.id, c.id].sort(), "not the first target, and not the caster");
  const r = answer(s, b.id);
  assert.ok(r.events.some((e) => e.type === "attack" && e.target === b.id));
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === b.id));
  assert.ok(s.entities[b.id].hp < 300);
  assert.ok(s.entities[a.id].hp < 300);
  assert.equal(s.pending, undefined, "a level 1 slot leaps once");
  assert.equal(s.entities.wizard.slots[1], 3, "one slot spent");
});

test("Chromatic Orb: no match, no question; a level 2 slot may leap twice and never twice to one creature", () => {
  const none = find((t) => !t.s.pending);
  assert.ok(none.r.events.filter((e) => e.type === "attack").length === 1);
  const second = (t) => { if (!t.s.pending) return false; answer(t.s, t.b.id); return !!t.s.pending; };
  const { s, c } = find(second, 2);
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), [c.id], "the first two are had");
});

test("Chromatic Orb: a creature the party does not know of is never offered", () => {
  for (let seed = 1; seed < 200; seed++) {
    const s = alone(seed), a = spawn(s, -9, 0), b = spawn(s, -7, 0);
    a.ac = b.ac = 1;
    fight(s); turnOf(s, "wizard");
    const lurker = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 2 }, hidden: true }, DM)).events.find((e) => e.type === "spawned").id];
    lurker.hidden = true;                        // the party loses it again (a spawn in view is revealed)
    ok(apply(s, { type: "cast", actor: "wizard", spell: "chromatic-orb", target: a.id, choice: "fire" }, DM));
    if (!s.pending) continue;
    assert.ok(!s.pending.ask.options.some((o) => o.reaction === lurker.id), JSON.stringify(s.pending.ask.options));
    return;
  }
  assert.fail("no seed found");
});

test("Chromatic Orb: a player is offered a shaped foe by the Beast's name; the DM by its own", () => {
  const named = (claim) => {
    for (let seed = 1; seed < 200; seed++) {
      const s = alone(seed), a = spawn(s, -9, 0), b = spawn(s, -7, 0);
      a.ac = b.ac = 1; b.name = "Nazra the Druid"; b.form = { name: "Wolf" };
      if (claim) Object.assign(s.entities.wizard, { owner: "u1", ownerName: "Ann" });
      fight(s); turnOf(s, "wizard");
      ok(apply(s, { type: "cast", actor: "wizard", spell: "chromatic-orb", target: a.id, choice: "fire" }, DM));
      if (s.pending) return s.pending.ask.options.map((o) => o.name);
    }
    return assert.fail("no seed found");
  };
  assert.deepEqual(named(true), ["Wolf"]);
  assert.deepEqual(named(false), ["Nazra the Druid"]);
});

test("Chromatic Orb: the leap makes the caster save against the new creature's Sanctuary, and a failure loses it", () => {
  for (let seed = 1; seed < 300; seed++) {
    const s = alone(seed), a = spawn(s, -9, 0), b = spawn(s, -7, 0);
    a.ac = b.ac = 1;
    s.entities.wizard.abil.wis = 1;
    fight(s); turnOf(s, "wizard");
    s.effects.push({ id: "fxw", name: "Sanctuary", spell: "sanctuary", source: b.id, conc: false, lasts: "1 minute", until: null, parts: [{ target: b.id, ward: { save: "wis", dc: 30 } }] });
    ok(apply(s, { type: "cast", actor: "wizard", spell: "chromatic-orb", target: a.id, choice: "fire" }, DM));
    if (!s.pending) continue;
    const r = ok(apply(s, { type: "react", prompt: s.pending.n, take: b.id }, DM));
    assert.ok(r.events.some((e) => e.type === "save" && e.id === "wizard" && e.against === "Sanctuary"), "the ward is asked");
    assert.ok(!r.events.some((e) => (e.type === "attack" || e.type === "damage") && e.target === b.id), "the attack is lost");
    assert.equal(s.entities[b.id].hp, 300);
    return;
  }
  assert.fail("no seed found");
});

test("Hideous Laughter: damage brings the save again with Advantage, and the target can't stand up by itself", () => {
  const s = field(5, "hideous-laughter", "magic-missile"), a = spawn(s, -9, 0);
  assert.equal(SPELLS["hideous-laughter"].def.tier, "auto");
  sink(a, "wis");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hideous-laughter", target: a.id }, DM));
  turnOf(s, a.id);
  assert.ok(a.cond.prone, "its own turn does not stand it up");
  const refused = apply(s, { type: "stand", actor: a.id }, DM);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Hideous Laughter/);
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  turnOf(s, "wizard");
  const hurt = ok(apply(s, { type: "cast", actor: "wizard", spell: "magic-missile", target: a.id }, DM)).events.filter((e) => e.type === "save" && e.id === a.id);
  assert.ok(hurt.length >= 1, "a save on damage");
  assert.equal(hurt[0].mode, "adv");
  assert.ok(a.cond.prone && a.cond.incapacitated, "a failure changes nothing");
  turnOf(s, a.id);
  ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  turnOf(s, "wizard");
  lift(a, "wis");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "magic-missile", target: a.id }, DM));
  assert.equal(a.cond.incapacitated, undefined);
  assert.equal(fxOf(s, "hideous-laughter"), undefined, "the success on damage ends the spell");
});

test("Hideous Laughter: the fight ending does not stand the target up while the spell lasts", () => {
  const s = field(5, "hideous-laughter"), a = spawn(s, -9, 0);
  sink(a, "wis");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hideous-laughter", target: a.id }, DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(a.cond.prone, "still down");
});

test("Enthrall: -10 to Perception, passive too, for those who fail; one being fought succeeds without rolling", () => {
  assert.equal(SPELLS.enthrall.def.tier, "auto");
  const s = field(5, "enthrall"), a = spawn(s, -9, 0), b = spawn(s, -9, 2);
  sink(a, "wis"); sink(b, "wis");
  const before = passive(s, a, "perception");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "enthrall", targets: [a.id, b.id] }, DM));
  assert.equal(r.events.filter((e) => e.type === "save").length, 2);
  assert.equal(passive(s, a, "perception"), before - 10);
  ok(apply(s, { type: "endEffect", effect: fxOf(s, "enthrall").id }, DM));
  assert.equal(passive(s, a, "perception"), before);
  fight(s); turnOf(s, "wizard");
  const fought = ok(apply(s, { type: "cast", actor: "wizard", spell: "enthrall", targets: [a.id, b.id] }, DM)).events.filter((e) => e.type === "save");
  assert.ok(fought.length === 2 && fought.every((e) => e.success && e.sure), "no dice against those being fought");
  assert.equal(passive(s, a, "perception"), before);
});

test("Prayer of Healing: the heal, the Short Rest's benefits and Hit Point Dice, and not again until a Long Rest", () => {
  assert.equal(SPELLS["prayer-of-healing"].def.tier, "assist");
  const s = field(5, "prayer-of-healing"), c = s.entities.cleric;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -12, r: 0 } }, DM));
  c.hp = 1; c.hd = 1;
  const short = (c.feats ?? []).find((f) => f.uses?.recharge === "short" || f.uses?.short);
  if (short) c.uses[short.id] = 0;
  const clock = s.clock;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "prayer-of-healing", targets: ["cleric"], slot: 2 }, DM));
  assert.equal(s.clock, clock + 10);
  assert.ok(c.hp > 1);
  if (short) assert.ok(c.uses[short.id] > 0, "the feature is back");
  assert.deepEqual(s.restOpen.ids, ["cleric"]);
  c.hp = 1;
  ok(apply(s, { type: "spendHitDie", id: "cleric" }, DM));
  assert.equal(c.hd, 0);
  const slots = s.entities.wizard.slots[2];
  const again = apply(s, { type: "cast", actor: "wizard", spell: "prayer-of-healing", targets: ["cleric"], slot: 2 }, DM);
  assert.equal(again.ok, false);
  assert.match(again.error, /Long Rest/);
  assert.equal(s.entities.wizard.slots[2], slots, "nothing spent");
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(c.prayed, undefined);
  assert.equal(s.restOpen, undefined);
});

test("Blur: Disadvantage for an ordinary attacker, none for one that perceives with Blindsight or Truesight in range", () => {
  assert.equal(SPELLS.blur.def.tier, "auto");
  const s = field(5, "blur"), a = spawn(s, -12, 0), w = s.entities.wizard;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "blur" }, DM));
  const dis = () => modifiers(s, w, "attack.received", { attacker: a, target: w }, "").disadvantage.includes("Blur");
  assert.equal(dis(), true);
  a.senses = { ...(a.senses ?? {}), blindsight: 30 };
  assert.equal(dis(), false);
  a.senses = { ...a.senses, blindsight: 0, truesight: 30 };
  assert.equal(dis(), false);
  a.senses = { ...a.senses, truesight: 0 };
  assert.equal(dis(), true);
});
