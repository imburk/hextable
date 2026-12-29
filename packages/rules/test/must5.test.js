// MUST5 (#2295): the last of the six small vocabulary jobs of docs/PATH-TO-0.2.md, checked against SRD 5.2.1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { derive } from "../src/derive.js";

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
