// The brains use a Bonus Action a spell lends or a class gives, and Haste's extra action (issue #1123, DEBT T142 (1) and T131 (1)):
//   - a companion that steps away from a foe (`guard`) and a caster that steps to Touch a downed friend Disengage as a Bonus Action first, so no Opportunity Attack is made;
//   - a Cunning Action rogue the AI plays Dashes as a Bonus Action when its movement is spent, and keeps its action for the attack;
//   - a Hasted companion (`guard`, `protect`) uses the extra action: Disengage, or one more attack;
//   - a creature without any of these plays as it did.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { DM, U2, ok, json, spawn, near, cellsNear, turnOf, table, fight, autoTurn, spawned } from "./c7-brain-kit.js";

const A = { str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 10 };
const types = (sent) => sent.map((x) => x.a.type);
const opportunity = (sent) => sent.some((x) => x.r.events.some((e) => e.type === "attack" && e.opportunity));

// ---------- a companion that steps away (`guard`: here a free companion that can't attack, which guards when it has nothing else to do) ----------
function skeleton() {
  const s = table("hex");
  const skel = near(s, "cleric", "skeleton", { name: "Skeleton" }, { min: 2, max: 3 });
  ok(apply(s, { type: "bond", actor: skel, to: "cleric", kind: "undead", noAttack: true }, DM));
  ok(apply(s, { type: "companion", actor: skel, auto: true }, DM));
  const gob = near(s, skel, "goblin-warrior", { name: "Goblin" });
  fight(s, "hex");
  return { s, skel, gob };
}
// A Bonus Action a lasting effect lends: the part Conjure Woodland Beings puts on its caster, put on another creature by hand.
const lend = (s, id, kinds = ["disengage"]) => s.effects.push({ id: "fxL", name: "Lent", spell: "lent", source: id, conc: false, lasts: "1 hour", parts: [{ target: id, bonusActs: kinds }], level: 1, until: { enc: s.encounter.id ?? 1, round: 900, turn: id } });

test("a companion that steps away from a foe that could strike it Disengages as a Bonus Action first: no Opportunity Attack, and its action is still the Dodge", () => {
  const { s, skel, gob } = skeleton();
  lend(s, skel);
  turnOf(s, skel);
  const from = json(s.entities[skel].pos), reactions = s.entities[gob].reactionUsed;
  const sent = autoTurn(s, skel);
  assert.deepEqual(types(sent), ["dodge", "disengage", "move", "endTurn"], json(types(sent)));
  assert.equal(sent[1].a.bonus, true, "it is the Bonus Action");
  assert.ok(s.entities[skel].cond.dodging, "the Dodge was taken as before");
  assert.notEqual(json(s.entities[skel].pos), from, "it stepped away");
  assert.ok(!opportunity(sent), "no Opportunity Attack was made");
  assert.equal(s.entities[gob].reactionUsed, reactions, "the goblin's Reaction is as it was");
});

test("the same companion without the lent Bonus Action stays and Dodges, as before (one pinned comparison)", () => {
  const { s, skel } = skeleton();
  turnOf(s, skel);
  assert.deepEqual(types(autoTurn(s, skel)), ["dodge", "endTurn"]);
  // And with a lent Dash only (nothing to do with stepping away) it plays the same.
  const t = skeleton();
  lend(t.s, t.skel, ["dash"]);
  turnOf(t.s, t.skel);
  assert.deepEqual(types(autoTurn(t.s, t.skel)), ["dodge", "endTurn"]);
});

test("a lent Disengage is not spent when no step is wanted", () => {
  const { s, skel, gob } = skeleton();
  lend(s, skel);
  s.entities[gob].pos = { q: 2, r: 2, z: 0 };
  turnOf(s, skel);
  assert.ok(!types(autoTurn(s, skel)).includes("disengage"));
});

// ---------- Haste on a companion ----------
function hasteOn(s, id) {
  const w = s.entities.wizard;
  w.spells.push("haste"); w.slots[3] = (w.slots[3] ?? 0) + 1;
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "haste", target: id }, DM));
}
test("a companion with no command (orders: command) takes only the Dodge action, even with a lent Disengage: the engine would refuse more", () => {
  const { s, skel } = skeleton();
  ok(apply(s, { type: "companion", actor: skel, auto: false }, DM));
  s.entities[skel].bond.orders = "command";
  lend(s, skel);
  turnOf(s, skel);
  assert.deepEqual(types(autoTurn(s, skel)), ["dodge", "endTurn"]);
});

test("a Hasted companion that guards uses the extra action to Disengage and step away, after its Dodge", () => {
  const { s, skel, gob } = skeleton();
  hasteOn(s, skel);
  turnOf(s, skel);
  const sent = autoTurn(s, skel);
  assert.deepEqual(types(sent), ["dodge", "disengage", "move", "endTurn"], json(types(sent)));
  assert.equal(sent[1].a.bonus, undefined, "the extra action, not a Bonus Action");
  assert.ok(!opportunity(sent));
  assert.ok(gob);
});

function steed() {
  const s = table("hex");
  const c = s.entities.cleric;
  c.spells.push("find-steed"); c.slots[2] = 1;
  const at = cellsNear(s, "cleric", "warhorse", { min: 3, max: 4 })[0];
  const id = spawned(ok(apply(s, { type: "cast", actor: "cleric", spell: "find-steed", slot: 2, summon: { type: "celestial", at: [at] } }, U2)));
  const gob = near(s, "cleric", "goblin-warrior", { name: "Goblin" });
  Object.assign(s.entities[gob], { hp: 900, maxHp: 900 });
  fight(s, "hex");
  return { s, id, gob };
}
const strikes = (sent) => sent.filter((x) => x.a.type === "act" && x.r.events.some((e) => e.type === "attack"));
test("a Hasted steed that protects its master makes one more attack with the extra action", () => {
  const plain = steed();
  turnOf(plain.s, "cleric");
  ok(apply(plain.s, { type: "condition", actor: "cleric", condition: "stunned" }, DM));
  ok(apply(plain.s, { type: "endTurn", actor: "cleric" }, DM));
  assert.equal(current(plain.s), plain.id);
  assert.equal(strikes(autoTurn(plain.s, plain.id)).length, 1, "without Haste: one attack");

  const { s, id, gob } = steed();
  hasteOn(s, id);
  turnOf(s, "cleric");
  ok(apply(s, { type: "condition", actor: "cleric", condition: "stunned" }, DM));
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  assert.equal(current(s), id);
  const hit = strikes(autoTurn(s, id));
  assert.equal(hit.length, 2, "with Haste: the attack and one more");
  assert.ok(hit.every((x) => x.a.target === gob));
});

// ---------- a caster's step to Touch a downed friend ----------
const druid = { name: "Dru", class: "druid", level: 7, abilities: A, skills: ["nature", "survival"], spells: ["conjure-woodland-beings", "cure-wounds"] };
const rogue = { name: "Rae", class: "rogue", level: 5, abilities: A, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"], weapons: ["shortsword"] };
function healer(lent) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["dru", druid, 3], ["rae", rogue, 7]].forEach(([id, sheet, q]) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q, r: 3, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  const gob = spawned(ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 3 } }, DM)));
  Object.assign(s.entities[gob], { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 4, r: 3 }, radius: 8 }, DM));
  if (lent) { turnOf(s, "dru"); ok(apply(s, { type: "cast", actor: "dru", spell: "conjure-woodland-beings" }, DM)); }
  return { s, gob };
}
function downedRogue(s) { turnOf(s, "dru"); Object.assign(s.entities.rae, { hp: 0, cond: { ...s.entities.rae.cond, prone: {}, unconscious: {} } }); }
test("a druid the AI plays steps to Touch a downed friend, and Disengages as a lent Bonus Action first", () => {
  const { s } = healer(true);
  // Her turn comes round again: the spell still lasts, and now a friend is down.
  for (let i = 0; i < 6; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  turnOf(s, "dru");
  Object.assign(s.entities.rae, { hp: 0 });
  const sent = autoTurn(s, "dru");
  const t = types(sent);
  assert.ok(t.indexOf("disengage") >= 0 && t.indexOf("disengage") < t.indexOf("move"), json(t));
  assert.equal(sent[t.indexOf("disengage")].a.bonus, true);
  assert.ok(!opportunity(sent), "no Opportunity Attack on the way");
  assert.ok(sent.some((x) => x.a.type === "cast" && x.a.spell === "cure-wounds"), `she heals: ${json(t)}`);
});
test("the same druid with no lent Bonus Action simply walks (and may be struck): nothing is Disengaged", () => {
  const { s } = healer(false);
  turnOf(s, "dru");
  Object.assign(s.entities.rae, { hp: 0 });
  const sent = autoTurn(s, "dru"), t = types(sent);
  assert.ok(!t.includes("disengage"), json(t));
  assert.ok(opportunity(sent), "the walk away from the goblin provoked its Opportunity Attack (so the test above is a real comparison)");
  assert.ok(t.includes("move"), json(t));
});

// ---------- Cunning Action ----------
function runner(cunning) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  const e = makeEntity(derive(rogue).record, { id: "rae", kind: "pc", side: "party", pos: { q: -3, r: 3, z: 0 } });
  e.sheet = structuredClone(rogue);
  e.attacks = e.attacks.filter((a) => a.type === "melee");          // no bow: it has to walk in
  if (!cunning) delete e.bonusActs;
  s.entities.rae = e;
  const gob = spawn(s, "goblin-warrior", { q: 5, r: 3 });
  Object.assign(s.entities[gob], { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 3 }, radius: 10 }, DM));
  return { s, gob, e };
}
test("a Cunning Action rogue the AI plays Dashes as a Bonus Action when its movement is spent, and still attacks with its action", () => {
  const { s, gob, e } = runner(true);
  assert.ok(e.bonusActs.includes("dash"), "Cunning Action is on the sheet");
  turnOf(s, "rae");
  const sent = autoTurn(s, "rae");
  const t = types(sent);
  assert.ok(t.includes("dash"), json(t));
  assert.equal(sent[t.indexOf("dash")].a.bonus, true);
  assert.ok(sent.some((x) => x.a.type === "attack" && x.a.target === gob), `it attacked: ${json(t)}`);
});
test("the same rogue without Cunning Action Dashes with its action and cannot attack (as before)", () => {
  const { s, gob } = runner(false);
  turnOf(s, "rae");
  const sent = autoTurn(s, "rae");
  const dash = sent.find((x) => x.a.type === "dash");
  assert.ok(dash && dash.a.bonus === undefined);
  assert.ok(!sent.some((x) => x.a.type === "attack" && x.a.target === gob));
});

// ---------- a failed Hide is not tried again with the action ----------
function hider(how) {
  const { s, gob, e } = runner(true);
  e.pos = { q: 4, r: 3, z: 0 };                                     // the foe is in reach: it attacks if it still has its action
  e.skillBonus = { stealth: -50 };                                  // the check fails
  if (how === "nimble") { e.features = { ...e.features, nimbleEscape: true }; delete e.bonusActs; }
  if (how === "lent") { delete e.bonusActs; lend(s, "rae", ["hide"]); }
  e.cond = { ...e.cond, blinded: {} };                                // it sees no enemy, so nothing stops it trying (hideProblem)
  return { s, gob };
}
for (const how of ["cunning", "nimble", "lent"]) {
  test(`${how}: a failed Hide taken as a Bonus Action is not retried with the action, which makes the attack`, () => {
    const { s, gob } = hider(how);
    turnOf(s, "rae");
    const sent = autoTurn(s, "rae");
    const t = types(sent);
    assert.equal(t.filter((x) => x === "hide").length, 1, json(t));
    assert.ok(!s.entities.rae.hiding, "the check failed");
    assert.ok(sent.some((x) => x.a.type === "attack" && x.a.target === gob), `it attacked: ${json(t)}`);
  });
}
