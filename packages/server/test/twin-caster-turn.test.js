// Zones that go off at their caster's turns (#1115, docs/specs/rules-expansion.md, "Build notes: #1115, caster-turn zones"): twin worlds for Storm of Vengeance and Earthquake.
// The dice are ONE stream (a hidden creature that is hit rolls a save, or its Concentration save, in both worlds), so each pair of worlds has the same number of rolls and differs only in which
// hidden creature it is, its id and its space. The zones are put in as a cast leaves them (a hidden creature cannot cast in a fight without being told of); the party must be sent the same bytes.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { apply, current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const DM = { role: "dm", userId: "dm" };
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const bonus = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };
const burn = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Burnt" }, DM); assert.ok(r.ok, r.error); delete w.state.entities[byName(w, "Burnt").id]; };
// A creature `name` (a `monster`) at `at`: Invisible (the party does not know of it) unless `visible`.
const lurker = (w, name, monster, at, visible = false) => {
  const r = apply(w.state, { type: "spawn", monster, at, name }, DM); assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 }); bonus(g, -50);
  if (!visible) { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  return g;
};
const base = (extra) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 }); bonus(s.entities.fighter, -50);
    if (extra) w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Decoy" });      // a foe in both worlds, so the fight goes on
    if (extra) Object.assign(byName(w, "Decoy"), { hp: 500, maxHp: 500 });
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
  },
});
const until = (who) => (w) => { w.must({ type: "endTurn", actor: current(w.state) }); for (let i = 0; i < 30 && current(w.state) !== who(w); i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), who(w)); };

// ---------- (a) Storm of Vengeance, a hidden caster ----------
const PHASES = (hail = "2d6") => [
  { from: 2, effects: [{ damage: "4d6", type: "acid" }] }, { from: 3, manual: "Storm of Vengeance, turn 3: the caster calls six bolts of lightning." },
  { from: 4, effects: [{ damage: hail, type: "bludgeoning" }] }, { from: 5, to: 10, effects: [{ damage: "1d6", type: "cold" }], terrain: { difficult: true, obscured: "heavy" } }];
const stormOf = (w, name, monster, at, { visible = false, hail } = {}) => {
  const g = lurker(w, name, monster, at, visible);
  bonus(g, 50);                                           // its Concentration holds
  const fx = startEffect(w.state, { name: "Storm of Vengeance", spell: "storm-of-vengeance", source: g.id, conc: true, duration: "1 minute", level: 9 });
  const hexes = H.range({ q: 0, r: 0 }, 20).map(H.col);
  fx.zone = { area: { shape: "cylinder", size: 100, height: 100 }, on: ["casterTurnStart"], atCast: true, phases: PHASES(hail), turn: 1, spare: [], hexes, origin: { q: 0, r: 0, z: 0 }, steps: [{ manual: "x" }], src: { name: "Storm of Vengeance", dc: 14, range: 5280 }, last: {} };
  return g;
};
const stormScenario = () => ({ ...base(false), steps: [until((w) => (byName(w, "Ghost") ?? byName(w, "Other")).id), until((w) => (byName(w, "Ghost") ?? byName(w, "Other")).id), until((w) => (byName(w, "Ghost") ?? byName(w, "Other")).id), until((w) => (byName(w, "Ghost") ?? byName(w, "Other")).id), until((w) => (byName(w, "Ghost") ?? byName(w, "Other")).id)] });
const fxOf = (w, spell) => w.state.effects.find((x) => x.spell === spell);

test("storm of vengeance: a hidden caster's storm, turns 2 to 6 (acid, bolts, hail, cold and the terrain), is sent the same whichever hidden caster it is", () => {
  const r = twin(stormScenario(), {
    hide: (w) => { stormOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); stormOf(w, "Other", "owl", { q: 11, r: 1 }); },
  });
  for (const world of [r.hidden, r.plain]) {
    const fx = fxOf(world.w, "storm-of-vengeance");
    assert.equal(fx.zone.turn, 6, "five caster turn starts, turns 2 to 6");
    assert.deepEqual([fx.terrain?.difficult, fx.terrain?.obscured], [true, "heavy"], "the terrain came at turn 5");
    const g = Object.values(world.w.state.entities).find((e) => e.name === "Ghost" || e.name === "Other");
    assert.ok(g.hp < 500 && world.w.state.entities.fighter.hp < 500 - 4, "the hidden caster, under its own storm, and the party's fighter were hit");
  }
  const dmg = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "damage" && e.target === "fighter"));
  assert.deepEqual(dmg.map((d) => [d.dice.length, d.dtype]), [[4, "acid"], [2, "bludgeoning"], [1, "cold"], [1, "cold"]], "the party was told of its fighter's damage turn by turn (turn 3 has none)");
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "\"owl\"", "six bolts"]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
});

test("storm of vengeance, control: a caster the party sees, or another storm, is not the same bytes (so the twin above is not empty)", () => {
  const seen = twinRun(stormScenario(), {
    hide: (w) => { stormOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); stormOf(w, "Other", "owl", { q: 11, r: 1 }, { visible: true }); },
  });
  assert.ok(seen.diffs.length > 0, "a visible caster is told of");
  const hail = twinRun(stormScenario(), {
    hide: (w) => { stormOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); stormOf(w, "Other", "owl", { q: 11, r: 1 }, { hail: "3d6" }); },
  });
  assert.ok(hail.diffs.length > 0, "the phase's damage is in what the party is sent");
});

// ---------- (b) Earthquake, a hidden creature in the circle ----------
const quake = (w) => {
  const fx = startEffect(w.state, { name: "Earthquake", spell: "earthquake", source: "wizard", conc: true, duration: "1 minute", level: 8 });
  const hexes = H.range({ q: 0, r: 0 }, 20).map(H.col);
  fx.zone = { area: { shape: "cylinder", size: 100, height: 5 }, on: ["casterTurnEnd"], atCast: true, spare: [], hexes, origin: { q: 0, r: 0, z: 0 }, steps: [{ save: "dex", onFail: [{ condition: "prone" }, { endConcentration: true }] }], src: { name: "Earthquake", dc: 14, range: 500 }, last: {} };
  fx.terrain = { area: { shape: "cylinder", size: 100, height: 5 }, hexes: [...hexes], origin: { q: 0, r: 0, z: 0 }, difficult: true };
  bonus(w.state.entities.wizard, 50);
};
const quakeScenario = () => {
  const sc = base(true), setup = sc.setup;
  sc.setup = (w) => { setup(w); quake(w); };
  const toWizard = (w) => { for (let i = 0; i < 30 && current(w.state) !== "wizard"; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), "wizard"); w.must({ type: "endTurn", actor: "wizard" }); };
  sc.steps = [toWizard, toWizard, toWizard];
  return sc;
};

test("earthquake: a hidden creature in the circle rolls its save at each of the caster's turn ends and is not told to the party", () => {
  const r = twin(quakeScenario(), { hide: (w) => { lurker(w, "Lurker", "goblin-warrior", { q: 6, r: -2 }); }, plain: (w) => { lurker(w, "Other", "owl", { q: 7, r: 3 }); } });
  // What the DM was told (the DM's stream is recorded): the tremor's save failed and knocked down each creature, the hidden one too, at each of the caster's turn ends (they stand on their own turns in between).
  const dmEv = (world) => world.raw.dm.flatMap((m) => m.events ?? []);
  for (const [world, name] of [[r.hidden, "Lurker"], [r.plain, "Other"]]) {
    const id = byName(world.w, name).id, ev = dmEv(world);
    const fails = ev.filter((e) => e.type === "save" && e.id === id && e.success === false).length;
    assert.ok(fails >= 3, `the hidden creature (${name}) rolled and failed its save at each turn end (the one dice stream): ${fails}`);
    assert.ok(ev.some((e) => e.type === "cond" && e.id === id && e.cond === "prone"), `${name} was knocked Prone`);
  }
  assert.ok(dmEv(r.hidden).filter((e) => e.type === "cond" && e.id === "fighter" && e.cond === "prone").length >= 1, "the party's fighter was knocked Prone");
  const saves = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "save" && e.id === "fighter"));
  assert.ok(saves.length >= 3, "the party was told of its fighter's saves at each of the caster's turn ends");
  for (const k of ["Lurker", "Other", "\"owl\""]) assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes(k), `nothing of it: ${k}`);
});

test("earthquake, control: the same creature in sight is told to the party (so the twin above is not empty)", () => {
  const r = twinRun(quakeScenario(), { hide: (w) => { lurker(w, "Lurker", "goblin-warrior", { q: 6, r: -2 }); }, plain: (w) => { lurker(w, "Other", "owl", { q: 7, r: 3 }, true); } });
  assert.ok(r.diffs.length > 0);
});
