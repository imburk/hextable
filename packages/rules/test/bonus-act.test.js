// A Bonus Action a spell lends (issue #1099): a `bonusAct` part on the lasting effect (Conjure Woodland Beings), worked out when asked by engine/shared.js `bonusActsOf`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity, current, bonusActsOf } from "../src/engine.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 10 };
const druid = { name: "Dru", class: "druid", level: 7, abilities: A, skills: ["nature", "survival"], spells: ["conjure-woodland-beings"] };
const rogue = { name: "Rae", class: "rogue", level: 5, abilities: A, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"] };

function table() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["dru", druid, 0], ["rae", rogue, 1]].forEach(([id, sheet, q]) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q, r: 3, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 3 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 3 }, radius: 8 }, DM));
  return s;
}
const toTurn = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const cast = (s) => ok(apply(s, { type: "cast", actor: "dru", spell: "conjure-woodland-beings", spare: ["rae"] }, DM));
const fxOf = (s) => s.effects.find((x) => x.name === "Conjure Woodland Beings");

test("Conjure Woodland Beings is automatic: its zone's caster steps carry the bonusAct step", () => {
  const sp = CONTENT.spells["conjure-woodland-beings"];
  assert.equal(sp.tier, "auto");
  assert.deepEqual(sp.zone.caster, [{ bonusAct: ["disengage"] }]);
  assert.ok(!/DM lets/.test(sp.text));
});

test("cast: the part is on the caster, nothing is stored on the creature, and it goes when Concentration breaks", () => {
  const s = table(); toTurn(s, "dru"); cast(s);
  const part = fxOf(s).parts.find((p) => p.bonusActs);
  assert.deepEqual(part, { target: "dru", bonusActs: ["disengage"] });
  assert.equal(s.entities.dru.bonusActs, undefined);
  assert.deepEqual(bonusActsOf(s, s.entities.dru), ["disengage"]);
  assert.deepEqual(bonusActsOf(s, s.entities.rae), s.entities.rae.bonusActs ?? [], "nobody else gets it");
  ok(apply(s, { type: "endEffect", actor: "dru", effect: fxOf(s).id }, DM));
  assert.deepEqual(bonusActsOf(s, s.entities.dru), []);
});

test("while it lasts the caster may Disengage as a Bonus Action, which spends the Bonus Action; after it ends that is refused", () => {
  const s = table(); toTurn(s, "dru"); cast(s);
  const before = s.encounter.budget.action;
  ok(apply(s, { type: "disengage", actor: "dru", bonus: true }, DM));
  assert.equal(s.encounter.budget.bonus, 0);
  assert.equal(s.encounter.budget.action, before, "the action is untouched");
  const again = apply(s, { type: "disengage", actor: "dru", bonus: true }, DM);
  assert.equal(again.ok, false);
  // Next turn the spell is gone: Concentration broken, the same ask is refused and changes nothing.
  toTurn(s, "rae"); toTurn(s, "dru");
  ok(apply(s, { type: "endEffect", actor: "dru", effect: fxOf(s).id }, DM));
  const left = structuredClone(s.encounter.budget);
  const r = apply(s, { type: "disengage", actor: "dru", bonus: true }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /can't take that as a Bonus Action/);
  assert.deepEqual(s.encounter.budget, left);
});

test("only Disengage is lent: Dash and Hide as a Bonus Action are refused", () => {
  const s = table(); toTurn(s, "dru"); cast(s);
  for (const type of ["dash", "hide"]) assert.equal(apply(s, { type, actor: "dru", bonus: true }, DM).ok, false, type);
});

test("a creature with no such effect is refused as before, and Cunning Action is unchanged", () => {
  const s = table(); toTurn(s, "dru");
  assert.equal(apply(s, { type: "disengage", actor: "dru", bonus: true }, DM).ok, false);
  toTurn(s, "rae");
  assert.ok(s.entities.rae.bonusActs?.includes("disengage"), "Cunning Action is on the sheet");
  ok(apply(s, { type: "disengage", actor: "rae", bonus: true }, DM));
  assert.equal(s.encounter.budget.bonus, 0);
});
