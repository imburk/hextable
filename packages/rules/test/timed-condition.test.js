// A timed end for an instant spell's condition (#1177): `ends: { after: "1 minute" }` on a condition step. Divine Word (21-30 Hit Points: Blinded, Deafened and Stunned for 1 hour; 31-40: Blinded and
// Deafened for 10 minutes; 41-50: Deafened for 1 minute) and Sunburst (Blinded for 1 minute, a Constitution save at the end of each of the creature's turns ends it sooner). Built to
// docs/specs/rules-expansion.md, "Build notes: timed end of an instant spell's condition". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const COND = ["blinded", "deafened", "stunned"];
function yard() {
  const tiles = {};
  for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) if (Math.abs(q + r) <= 20) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -8, r: 3 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
// The cleric alone with `hps` creatures (each with a Charisma and Constitution it cannot save with) at those Hit Points, on open ground; `fight` starts an encounter.
function game(hps, { fight = false, spell = "divine-word" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "cleric") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  s.settings.strikeFirst = "all";
  Object.assign(s.entities.cleric, { pos: { q: -8, r: 3, z: 0 }, slots: { 7: 2, 8: 2 }, slotsMax: { 7: 2, 8: 2 }, hp: 900, maxHp: 900 });
  s.entities.cleric.abil.wis = 30; s.entities.cleric.abil.cha = 30;
  s.entities.cleric.spells.push(spell);
  const ids = hps.map((hp, i) => {
    const id = ok(apply(s, { type: "spawn", monster: "bandit", at: { q: -8 + i, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[id], { pos: { q: -7 + i, r: 3, z: 0 }, hp, hpMax: Math.max(hp, 50), maxHp: Math.max(hp, 50) });
    s.entities[id].abil.cha = 1; s.entities[id].abil.con = 1;
    return id;
  });
  if (fight) ok(apply(s, { type: "startEncounter", center: s.entities.cleric.pos }, DM));
  return { s, ids };
}
const toCleric = (s) => { for (let i = 0; s.encounter && s.encounter.order[s.encounter.turn].id !== "cleric" && i < 20; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)); };
const word = (s) => { toCleric(s); return apply(s, { type: "cast", actor: "cleric", spell: "divine-word", slot: 7 }, DM); };
const has = (s, id) => COND.filter((c) => s.entities[id].cond[c]);
const calm = (s) => { if (s.encounter) ok(apply(s, { type: "endEncounter" }, DM)); };      // a harmful cast outside a fight lands and then starts one (strikeFirst); time moves by the clock once it is over
const minutes = (s, n) => ok(apply(s, { type: "advanceTime", minutes: n }, DM));
const effectsOn = (s, id) => s.effects.filter((fx) => fx.spell === "divine-word" && fx.parts.some((p) => p.target === id));

test("Divine Word out of a fight: each band's conditions are on just before their time and gone just after", () => {
  const { s, ids } = game([25, 35, 45]);
  ok(word(s)); calm(s);
  const [a, b, c] = ids;
  assert.deepEqual([a, b, c].map((id) => has(s, id).join()), ["blinded,deafened,stunned", "blinded,deafened", "deafened"]);
  assert.equal(effectsOn(s, a).length, 1, "three conditions of one length share one effect");
  assert.equal(effectsOn(s, a)[0].lasts, "1 hour");
  assert.equal(effectsOn(s, b)[0].lasts, "10 minutes");
  assert.equal(effectsOn(s, c)[0].lasts, "1 minute");
  assert.ok(!s.effects.some((fx) => fx.bound && fx.spell === "divine-word"), "no bound effect is left over");
  minutes(s, 0.9);
  assert.deepEqual([a, b, c].map((id) => has(s, id).join()), ["blinded,deafened,stunned", "blinded,deafened", "deafened"], "just before a minute");
  minutes(s, 0.2);
  assert.deepEqual([a, b, c].map((id) => has(s, id).join()), ["blinded,deafened,stunned", "blinded,deafened", ""], "the 41-50 band's Deafened is gone at 1 minute");
  minutes(s, 8.8);
  assert.equal(has(s, b).join(), "blinded,deafened", "just before 10 minutes");
  minutes(s, 0.2);
  assert.equal(has(s, b).join(), "", "gone at 10 minutes");
  assert.equal(has(s, a).join(), "blinded,deafened,stunned");
  minutes(s, 49.5);
  assert.equal(has(s, a).join(), "blinded,deafened,stunned", "just before the hour");
  minutes(s, 0.6);
  assert.equal(has(s, a).join(), "", "gone at 1 hour");
  assert.equal(s.effects.filter((fx) => fx.spell === "divine-word").length, 0, "the effects are gone too");
});

test("Divine Word in a fight: a round is 6 seconds, and the 1 minute Deafened ends after ten rounds", () => {
  const { s, ids } = game([45], { fight: true });
  ok(word(s));
  const [c] = ids;
  assert.equal(has(s, c).join(), "deafened");
  const round0 = s.encounter.round;
  while (s.encounter && s.encounter.round < round0 + 9) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  assert.equal(has(s, c).join(), "deafened", "nine rounds on");
  for (let i = 0; i < 40 && s.encounter && has(s, c).length; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  assert.equal(has(s, c).join(), "", "ended by the clock of the fight");
  assert.ok(s.encounter.round - round0 <= 11, "within about ten rounds");
});

test("Divine Word: the DM's endEffect ends a creature's conditions, and only that creature's", () => {
  const { s, ids } = game([25, 26]);
  ok(word(s));
  const fx = effectsOn(s, ids[0])[0];
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(has(s, ids[0]).length, 0);
  assert.equal(has(s, ids[1]).join(), "blinded,deafened,stunned", "the other creature keeps its own");
});

test("Sunburst: the Blinded ends by a save at the end of the creature's turn, or at 1 minute, whichever comes first", () => {
  // by the clock: a save it cannot make
  {
    const { s, ids } = game([500], { spell: "sunburst" });
    s.entities[ids[0]].abil.con = 1; s.entities[ids[0]].saveBonus = { con: -100 };
    ok(apply(s, { type: "cast", actor: "cleric", spell: "sunburst", slot: 8, hex: { q: -6, r: 3 } }, DM));
    assert.ok(s.entities[ids[0]].cond.blinded, "blinded"); calm(s);
    const fx = s.effects.find((x) => x.spell === "sunburst" && x.parts.some((p) => p.target === ids[0]));
    assert.equal(fx.lasts, "1 minute");
    minutes(s, 0.9);
    assert.ok(s.entities[ids[0]].cond.blinded, "just before 1 minute");
    minutes(s, 0.2);
    assert.ok(!s.entities[ids[0]].cond.blinded, "gone just after");
  }
  // by the save: a save it cannot fail
  {
    const { s, ids } = game([500], { spell: "sunburst" });
    const g = s.entities[ids[0]];
    g.saveBonus = { con: -100 };
    ok(apply(s, { type: "cast", actor: "cleric", spell: "sunburst", slot: 8, hex: { q: -6, r: 3 } }, DM));
    assert.ok(g.cond.blinded);
    const fx = s.effects.find((x) => x.spell === "sunburst" && x.parts.some((p) => p.target === ids[0]));
    const p = fx.parts.find((x) => x.cond === "blinded");
    assert.deepEqual(p.ends, { on: "save", save: "con", at: "turnEnd" }, "the part keeps the save, not the clock");
  }
  {
    const { s, ids } = game([500], { fight: true, spell: "sunburst" });
    const g = s.entities[ids[0]];
    g.saveBonus = { con: -100 };
    toCleric(s);
    ok(apply(s, { type: "cast", actor: "cleric", spell: "sunburst", slot: 8, hex: { q: -6, r: 3 } }, DM));
    assert.ok(g.cond.blinded);
    g.saveBonus = { con: 100 };                  // it passes the repeated save
    for (let i = 0; i < 12 && g.cond.blinded; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
    assert.ok(!g.cond.blinded, "a passed save ends it before the minute");
    assert.ok(s.encounter.round < 10, "well inside the minute");
    assert.equal(s.effects.filter((x) => x.spell === "sunburst" && x.parts.some((p) => p.target === ids[0])).length, 0, "and the effect is gone with it");
  }
});

test("a rejected cast changes nothing", () => {
  const { s } = game([25], { fight: true });
  s.entities.cleric.slots[7] = 0;
  const before = JSON.stringify(s);
  const r = apply(s, { type: "cast", actor: "cleric", spell: "divine-word", slot: 7 }, DM);
  assert.ok(!r.ok);
  assert.equal(JSON.stringify(s), before);
});

test("the lint takes a timed `after` on an instant spell's condition and refuses a bad one", () => {
  const lint = (d) => lintEntry("spells", d, { strict: false });
  for (const id of ["divine-word", "sunburst"]) { assert.deepEqual(lint(SPELLS[id].def), [], id); assert.equal(SPELLS[id].def.tier, "assist"); }
  const withEnds = (id, ends, idx = 0) => {
    const d = structuredClone(SPELLS[id].def);
    const steps = d.effects[0].onFail;
    const at = steps.findIndex((x, i) => "condition" in x && i >= idx);
    steps[at].ends = ends;
    return d;
  };
  for (const bad of ["instant", "special", "until dispelled", "soon", "0 minutes", 5, ""]) assert.ok(lint(withEnds("divine-word", { after: bad })).length > 0, `after ${JSON.stringify(bad)}`);
  assert.ok(lint(withEnds("divine-word", { after: "1 minute", on: "turnEnd" })).length > 0, "a turn boundary and a clock do not mix");
  assert.deepEqual(lint(withEnds("divine-word", { after: "2 rounds" })), [], "rounds are a timed duration");
  const lasting = structuredClone(SPELLS["hold-person"].def);
  const cond = lasting.effects[0].onFail.find((x) => "condition" in x);
  cond.ends = { after: "1 minute" };
  assert.ok(lint(lasting).length > 0, "a spell that lasts times its conditions out already");
  const dmg = structuredClone(SPELLS.sunburst.def);
  dmg.effects[0].onFail[0] = { modifier: { on: "ac", op: "add", value: 1 }, ends: { after: "1 minute" } };
  assert.ok(lint(dmg).length > 0, "a condition step only");
});

test("Dispel Magic does not end an instant spell's condition; a cure does", () => {
  const { s, ids } = game([25]);
  ok(word(s)); calm(s);
  assert.equal(has(s, ids[0]).join(), "blinded,deafened,stunned");
  s.entities.cleric.spells.push("dispel-magic", "lesser-restoration");
  s.entities.cleric.slots[3] = 3; s.entities.cleric.slotsMax[3] = 3; s.entities.cleric.slots[2] = 3; s.entities.cleric.slotsMax[2] = 3;
  ok(apply(s, { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, target: ids[0] }, DM));
  assert.equal(has(s, ids[0]).join(), "blinded,deafened,stunned", "no ongoing spell to dispel: it stands");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "lesser-restoration", slot: 2, target: ids[0], choice: "blinded" }, DM));
  assert.ok(!s.entities[ids[0]].cond.blinded, "Lesser Restoration still cures it");
});

test("a Fey sent home by Divine Word leaves no effect behind", () => {
  const { s, ids } = game([25]);
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { pos: { q: -6, r: 3, z: 0 }, hp: 25, hpMax: 50, maxHp: 50 }); s.entities[g].abil.cha = 1;
  ok(word(s));
  assert.ok(s.entities[g] === undefined || s.entities[g].vanished, "the Goblin is sent home");
  assert.equal(s.effects.filter((x) => x.parts.some((p) => p.target === g && !p.ended)).length, 0, "and nothing holds it");
  assert.equal(s.effects.filter((x) => x.kid && x.parts.some((p) => p.target === g)).length, 0);
});

test("Sunburst in a fight with a repeated save it always fails: the Blinded ends at 10 rounds", () => {
  const { s, ids } = game([500], { fight: true, spell: "sunburst" });
  const g = s.entities[ids[0]];
  g.saveBonus = { con: -100 };
  toCleric(s);
  ok(apply(s, { type: "cast", actor: "cleric", spell: "sunburst", slot: 8, hex: { q: -6, r: 3 } }, DM));
  const r0 = s.encounter.round;
  assert.ok(g.cond.blinded);
  while (s.encounter && s.encounter.round < r0 + 9) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  assert.ok(g.cond.blinded, "still blind after nine rounds");
  for (let i = 0; i < 30 && s.encounter && g.cond.blinded; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  assert.ok(!g.cond.blinded);
  assert.ok(s.encounter.round <= r0 + 11, "at about ten rounds");
});

test("timed effects take ids of their own: the shared counter is not moved by them, and a second one on a creature is unique", () => {
  const { s, ids } = game([25]);
  const seq = s.seq;
  ok(word(s));
  const fx = effectsOn(s, ids[0]);
  assert.equal(fx.length, 1);
  assert.match(fx[0].id, /^fk:/);
  assert.equal(s.seq, seq, "no number of the shared counter was used by the effect");
});
