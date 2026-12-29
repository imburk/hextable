// MUST5 (#2295): the last of the six small vocabulary jobs of docs/PATH-TO-0.2.md, checked against SRD 5.2.1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";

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
