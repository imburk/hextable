// DEBT T334 and T335 (1)-(5), #1602 (follow-up of #1597, hidden information). A `save` event names the creature whose Difficulty Class it is (`by`) so that `view-events.js` can leave that DC out of what players are
// sent when the creature is one the party does not know of. A save whose DC is not a creature's own (a map object going off, a Concentration check, a feat's, a fixed number) names no source and keeps its DC.
// The twin cases are in packages/server/test/twin-worlds.test.js ("a lasting zone's fissure save ...", "a hidden caster's no-cast save ..."); these are the rules-level ones. Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { byOf } from "../src/effects.js";
import { savedBy } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { lintMap } from "../src/map.js";
import { viewEvents } from "../src/view.js";
import { classify } from "../src/view-seen.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const saves = (events, pred = () => true) => events.filter((e) => e.type === "save" && pred(e));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const grass = (s) => { for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" }; };

// ---- the helpers ----
test("savedBy and byOf: a creature's own DC names it, gone from the game or not (#1615); a map object's and a source that is no creature name none", () => {
  const s = { entities: { wizard: { id: "wizard" } } };
  assert.deepEqual(savedBy(s, { source: "wizard" }), { by: "wizard" });
  assert.deepEqual(savedBy(s, { source: "wizard" }, { name: "Earthquake" }), { by: "wizard" });
  assert.deepEqual(savedBy(s, { source: "wizard" }, { object: "o1" }), {}, "a map object set it off");
  assert.deepEqual(savedBy(s, { source: "wizard", byObject: "o1" }), {}, "what an object put on a creature");
  assert.deepEqual(savedBy(s, { source: "gone" }), { by: "gone" }, "the source is gone from the game: it is still named, so that view-events.js reads it as a creature the party does not know of and leaves the DC out (#1615; it was named by nothing, and the DC was sent)");
  assert.deepEqual(savedBy(s, { source: null }), {});
  assert.deepEqual(byOf({ actor: "wizard", src: {} }), { by: "wizard" });
  assert.deepEqual(byOf({ actor: "wizard", src: { object: "o1" } }), {});
  assert.deepEqual(byOf({ actor: null, src: {} }), {});
});

// ---- T334: the fissure save ----
const SIZE = 30;
function quake(seed) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -SIZE; q <= SIZE; q++) for (let r = -SIZE; r <= SIZE; r++) if (Math.abs(q + r) <= SIZE) tiles[`${q},${r}`] = { t: "grass" };
  const level = s.map.levels[0];
  s.map = { ...s.map, levels: [{ id: level.id, name: level.name, z: 0, tiles }], walls: [], objects: [], regions: [], starts: [] };
  delete s.map.entries; delete s.map.areas; delete s.map.seen;
  assert.deepEqual(lintMap(s.map), []);
  s.settings.autoEngage = false; s.settings.strikeFirst = "all";      // a cast outside a fight lands and then starts one
  for (const [id, [q, r]] of Object.entries({ wizard: [0, -5], fighter: [5, 0], rogue: [-9, 12], cleric: [26, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 2 }, slotsMax: { 8: 2 } });
  s.entities.wizard.spells.push("earthquake");
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: -12 }, name: "Bait" }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.saveBonus = { dex: -50 }; }
  s.entities.wizard.saveBonus = { dex: 50, con: 50 };      // its Concentration holds through the tremor
  return s;
}
test("T334: the fissure save of a lasting zone names the caster whose DC it is", () => {
  for (let seed = 1; seed <= 80; seed++) {
    const s = quake(seed);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: SIZE }, DM));
    turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -20, r: 0 }, to: { q: 20, r: 0 } }] }, DM));
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    const fissure = saves(r.events, (e) => e.against === "Earthquake");
    if (!fissure.length) continue;
    assert.equal(fissure[0].id, "fighter");
    assert.equal(fissure[0].by, "wizard", "it names its caster");
    assert.equal(typeof fissure[0].dc, "number");
    // the tremor's own save (the zone's step) already did
    assert.ok(saves(r.events, (e) => e.id === "fighter" && e.against === undefined).every((e) => e.by === "wizard"));
    return;
  }
  assert.fail("no seed opened a fissure under the fighter");
});

// ---- T334: the no-cast save and the cure save ----
function bar() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  grass(s);
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const w = s.entities.wizard, c = s.entities.cleric;
  Object.assign(w, { slots: { 1: 4, 2: 2, 5: 2, 8: 2 }, slotsMax: { 1: 4, 2: 2, 5: 2, 8: 2 } }); w.abil.int = 30; w.spells.push("befuddlement", "contagion", "lesser-restoration");
  c.abil.int = -20;
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM));
  return s;
}
test("T334: the no-cast save (Befuddlement's repeated save) names the caster whose DC it is", () => {
  const s = bar();
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "befuddlement", target: "cleric", slot: 8 }, DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  const r = ok(apply(s, { type: "advanceTime", minutes: 30 * 1440 }, DM));
  const sv = saves(r.events, (e) => e.against === "Befuddlement");
  assert.equal(sv.length >= 1, true, "the bar's save was rolled");
  assert.equal(sv[0].id, "cleric");
  assert.equal(sv[0].by, "wizard");
  assert.equal(typeof sv[0].dc, "number");
});
test("T334: the cure save (Lesser Restoration against Contagion) names the caster of the Contagion", () => {
  const s = bar();
  const id = ok(apply(s, { type: "spawn", monster: "dire-wolf", at: { q: -1, r: 0 } }, DM)).events[0].id, wolf = s.entities[id];
  wolf.hp = wolf.maxHp = 400; wolf.abil.con = 1;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "contagion", slot: 5, targets: [id], target: id, choice: "wis" }, DM));
  assert.ok(wolf.cond.poisoned, "poisoned by the failed save");
  const fx = s.effects.find((x) => x.name === "Contagion");
  fx.parts.find((p) => p.cond === "poisoned").cdc = 99;
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");      // one spell slot a turn
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "lesser-restoration", slot: 2, targets: [id], target: id, choice: "poisoned" }, DM));
  const sv = saves(r.events, (e) => e.id === id);
  assert.equal(sv.length, 1);
  assert.equal(sv[0].against, "Contagion");
  assert.equal(sv[0].by, "wizard");
  assert.equal(sv[0].dc, 99);
});

// ---- T335 (1): a reaction's own save names the reactor; a target's own save it causes does not ----
test("T335 (1): a Reaction spell's save names the reactor, and Relentless Rage's save of the creature it brings to 0 keeps its own DC and names no one", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  grass(s);
  s.settings.autoEngage = false;
  const wz = s.entities.wizard;
  wz.spells.push("hellish-rebuke");
  wz.slots = { 1: 2, 2: 1 }; wz.slotsMax = { 1: 2, 2: 1 };
  wz.reactions = { shield: "never", "hellish-rebuke": "always" };
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  const foe = s.entities.m1;
  foe.hp = 1; foe.saveBonus = { dex: -100 };       // the Rebuke's damage takes it to 0 whatever it rolls
  foe.feats = [{ id: "relentless-rage", name: "Relentless Rage", relentless: { while: "rage", dc: 10, step: 5, hp: 22 } }];
  s.effects.push({ id: "fxRage", name: "Rage", source: "m1", feature: "rage", conc: false, lasts: "1 minute", until: null, parts: [] });
  s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "m1");
  s.encounter.budget.action = 1;
  const r = ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM));
  assert.ok(r.events.some((e) => e.type === "reaction" && e.reaction === "hellish-rebuke"), "the wizard took its Reaction");
  const rebuke = saves(r.events, (e) => e.id === "m1" && e.against === undefined), relentless = saves(r.events, (e) => e.against === "Relentless Rage");
  assert.equal(rebuke.length, 1, "the Rebuke's Dexterity save");
  assert.equal(rebuke[0].by, "wizard", "names the reactor, whose DC it is");
  assert.equal(relentless.length, 1, "and the target's own save, brought on by the damage");
  assert.equal("by" in relentless[0], false, "names no one");
  assert.equal(relentless[0].dc, 10, "and keeps its DC");
});

// ---- T335 (3): the pick branch's clause ----
test("T335 (3): a seen monster's save against a hidden creature's lasting effect is sent without its DC, though the cast before it was a party creature's (the `!hiddenBy` clause of `view-events.js` is reached)", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  grass(s);
  s.settings.autoEngage = false; s.settings.sight = "light"; s.map.levels[0].light = "dark";      // in the dark the party makes out only what its torch lights
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, 0], cleric: [-8, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const goblin = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 0 }, name: "Seen" }, DM)).events[0].id;
  const ghost = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 }, name: "Ghost", hidden: true }, DM)).events[0].id;
  Object.assign(s.entities[goblin], { hp: 500, maxHp: 500, saveBonus: { wis: -100 } });
  s.entities.wizard.spells.push("fire-bolt");
  ok(apply(s, { type: "setLight", actor: "wizard", item: "torch" }, DM));
  // The ghost's lasting effect on the goblin: a Wisdom save, repeated whenever the goblin is damaged (the way Dominate Monster is), with the ghost's own DC.
  s.effects.push({ id: "fxDom", name: "Dominate Monster", spell: "dominate-monster", source: ghost, conc: false, lasts: "1 hour", until: null, parts: [{ target: goblin, cond: "charmed", dc: 17, ends: { on: "save", at: "damaged", save: "wis" } }] });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: goblin }, DM));
  const raw = saves(r.events, (e) => e.id === goblin);
  assert.equal(classify(s, ghost), "hidden", "the party does not know of the ghost"); assert.equal(classify(s, goblin), "seen", "and sees the goblin");
  assert.equal(raw.length, 1, "the goblin repeated its save when it was damaged");
  assert.equal(raw[0].by, ghost, "against the ghost's DC");
  assert.equal(raw[0].dc, 17);
  assert.ok(r.events.some((e) => e.type === "cast" && e.actor === "wizard"), "after the wizard's cast");
  const sent = saves(viewEvents(r.events, s, PAT), (e) => e.id === goblin);
  assert.equal(sent.length, 1, "Pat is told of it");
  assert.equal("dc" in sent[0], false, "without the DC of a creature the party does not know of");
  assert.equal("by" in sent[0], false);
});

// ---- T335 (4): a glyph's Symbol child effect ----
test("T335 (4): what a Symbol's Sphere put on a creature repeats its save as the Sphere's first did: the object's DC, told as it is, naming no creature", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  grass(s);
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", -7, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", 10, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 7: 2 }, slotsMax: { 7: 2 }, level: 13 });
  s.entities.wizard.spells.push("symbol");
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 300; e.abil.wis = e.abil.con = 1; }
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 13, r: 0 } }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "fear", at: { q: -6, r: 0 } }, DM));
  const go = ok(apply(s, { type: "move", actor: "fighter", to: { q: -6, r: 0 } }, DM));
  const first = saves(go.events, (e) => e.id === "fighter");
  assert.equal(first.length, 1, "the Sphere's first save of the fighter");
  assert.equal("by" in first[0], false, "an object set it off: no creature named");
  assert.equal(typeof first[0].dc, "number", "and its DC kept");
  const kid = s.effects.find((x) => x.kid && x.spell === "symbol" && x.parts.some((p) => p.target === "fighter"));
  assert.ok(kid, "the Frightened it put on the fighter is an effect of its own");
  assert.equal(kid.source, "wizard", "which still holds the inscriber as its source");
  assert.equal(kid.byObject !== undefined, true, "and says an object put it there");
  // None of the six Symbols repeats a save today (the data has no `ends` on what a failure puts on a creature); a part that does is read as the Sphere's first save is.
  const part = kid.parts.find((p) => p.cond === "frightened");
  Object.assign(part, { ends: { on: "save", at: "turnEnd", save: "wis" }, dc: first[0].dc });
  s.entities.fighter.saveBonus = { wis: -100 };      // it fails, so the part stays
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 24 }, DM));
  turnOf(s, "fighter");
  const end = ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
  const again = saves(end.events, (e) => e.id === "fighter" && e.against === "Symbol");
  assert.equal(again.length, 1, "the repeated save was rolled");
  assert.equal("by" in again[0], false, "and reads as the first did");
  assert.equal(again[0].dc, first[0].dc);
  // The control: the same part on an effect that no object put there names its caster, as every other lasting effect's repeated save does.
  delete kid.byObject;
  turnOf(s, "fighter");
  const control = saves(ok(apply(s, { type: "endTurn", actor: "fighter" }, DM)).events, (e) => e.id === "fighter" && e.against === "Symbol");
  assert.equal(control.length, 1);
  assert.equal(control[0].by, "wizard");
});

// ---- T343 (1): the invalid-target saves name the caster ----
// A spell with a `types` limit cast on a creature of the wrong type shows no roll: the target appears to have made its save, with the caster's DC (SRD, "Invalid Targets"). That save is the caster's own number, so it names
// the caster as any other does, and a hidden caster's DC is left out of what players are sent (view-events.js). Two places make it: the cast (`engine/casting.js`) and a later action of its own (`againSpell`).
const spawnId = (s, monster, at, more = {}) => { const before = new Set(Object.keys(s.entities)); ok(apply(s, { type: "spawn", monster, at, ...more }, DM)); return Object.keys(s.entities).find((i) => !before.has(i)); };
function invalids() {
  const s = bar();
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4, 2: 2, 5: 2, 8: 2 }, slotsMax: { 1: 4, 2: 2, 5: 2, 8: 2 } });
  w.spells.push("hold-person", "dispel-evil-and-good");
  return s;
}
test("T343 (1): a spell cast on a creature of the wrong type shows a save that names its caster", () => {
  const s = invalids();
  const id = spawnId(s, "wolf", { q: 0, r: 0 });
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "hold-person", slot: 2, target: id }, DM));
  const sv = saves(r.events, (e) => e.id === id);
  assert.equal(sv.length, 1);
  assert.equal(sv[0].invalid, true, "no die was rolled: the target was no Humanoid");
  assert.equal(sv[0].by, "wizard");
  assert.equal(typeof sv[0].dc, "number");
});
test("T343 (1): a later action on a creature of the wrong type shows a save that names its caster", () => {
  const s = invalids();
  const id = spawnId(s, "wolf", { q: -3, r: 1 });      // a Beast: not Celestial, Elemental, Fey, Fiend or Undead
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "dispel-evil-and-good", slot: 5 }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");      // the later action is an action of its own
  const fx = s.effects.find((x) => x.spell === "dispel-evil-and-good");
  assert.ok(fx, "the spell is up");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: id }, DM));
  const sv = saves(r.events, (e) => e.id === id);
  assert.equal(sv.length, 1, JSON.stringify(cast.events.map((e) => e.type)));
  assert.equal(sv[0].invalid, true);
  assert.equal(sv[0].by, "wizard");
  assert.equal(typeof sv[0].dc, "number");
});
test("T343 (1): what players are sent of such a save of a caster the party does not know of: the outcome, without its DC or its caster", () => {
  const s = invalids();
  const ghost = spawnId(s, "goblin-warrior", { q: 6, r: 0 }, { hidden: true });
  assert.equal(classify(s, ghost), "hidden");
  const ev = [{ type: "save", id: "wizard", abil: "wis", dc: 17, success: true, invalid: true, by: ghost }];
  const sent = viewEvents(ev, s, PAT).filter((e) => e.type === "save");
  assert.equal(sent.length, 1);
  assert.ok(!("dc" in sent[0]) && !("by" in sent[0]), JSON.stringify(sent[0]));
  const open = viewEvents([{ ...ev[0], by: "cleric" }], s, PAT).filter((e) => e.type === "save");
  assert.equal(open[0].dc, 17, "a caster the party knows of: its DC is told");
});

// ---- T343 (3): `dcBy` only where there is a creature; since #1631 (DEBT T344 (2)) the caster is on the bar's part (`noCast.by`), not on the effect ----
test("T343 (3), T344 (2): a bar on casting names its caster on its part (`noCast.by`), and the effect keeps no `dcBy`", () => {
  const s = bar();
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "befuddlement", target: "cleric", slot: 8 }, DM));
  const fx = s.effects.find((x) => x.spell === "befuddlement");
  assert.equal(fx.parts.find((p) => p.noCast).noCast.by, "wizard");
  assert.ok(!("dcBy" in fx), "moved onto the part");
  // No creature named (`byOf` gives none for a map object): the key is not written.
  assert.deepEqual(byOf({ actor: null, src: {} }), {});
});
