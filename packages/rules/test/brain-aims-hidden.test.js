// #1468 (DEBT T219, T234 (2)): for a creature the party knows of that is not the party's, the monster brain (ai.js) plans as if the creatures the party does not know of were not there: it does not
// keep an area off them (`withActions` `aim`, `casterStep`'s area, the burst round Ice Knife's target, `legendaryPick`'s areas), target them or count them among its foes or its own side, or take
// one beside it for an enemy in close combat (`close`). Every read goes through `there`, and who is not there is worked out once for the decision (`planning`). What it then does is applied on
// the real state: an area it lays finds the creature the DM hid in it. A creature the party does not know of plans on the real state as before, and a creature the party knows of is still kept
// out of an area. A party creature the brain plays read `knownTo`'s copy before this and reads it now (T234 (2)'s premise for one: the test is a control).
// Each case is held to the same table with nobody there, and the `alive` ones fail with the guard out (ai.js `there` saying yes to every creature).
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep, legendaryPick } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { counts, unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead"];

// An open field. The party at `party` (fighter, rogue, cleric, wizard) with Hit Points to spare; `foe(s)` makes the creature whose turn it is and gives its id; then the fight, and "Lurker"
// (`monster` at `at`, on `side` if given) put in by the DM, hidden, so it is not in the fight (`joins`: it is in it, hidden by the DM during it); `who`: "alive", "dead", "nobody"; `shown`: the
// party knows of it. Then the foe's turn.
function table({ who = "alive", party, foe, at, monster = "goblin-warrior", side, joins = false, shown = false, hp, sight }) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  if (sight) must(s, { type: "setting", key: "sight", value: sight });
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { must(s, { type: "place", actor: id, to: party[i] }); Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); });
  const id = foe(s);
  must(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 9 });
  must(s, { type: "spawn", monster, at: { q: -9, r: 0 }, name: "Lurker", hidden: !shown });
  const l = byName(s, "Lurker");
  l.pos = { ...at, z: 0 };
  if (side) l.side = side;
  if (hp) l.hp = hp;
  if (joins) s.encounter.order.push({ id: l.id, init: -5 });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.equal(unknown(s, l), !shown);
  for (let i = 0; i < 12 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), id, "the foe's turn");
  return { s, id, lurker: byName(s, "Lurker") };
}
const wyrmling = (s) => { must(s, { type: "spawn", monster: "red-dragon-wyrmling", at: { q: 4, r: 0 }, name: "Wing" }); return byName(s, "Wing").id; };
// A party character put on the foes' side as a caster the brain plays, knowing `spells` alone, with no weapon.
const caster = (id, spells, slots, more = {}) => (s) => { Object.assign(s.entities[id], { side: "foe", owner: null, ownerName: null, spells, slots, attacks: [], ...more }); return id; };
const CONE = { party: [{ q: 2, r: 0 }, { q: 1, r: 1 }, { q: 1, r: 0 }, { q: 2, r: 1 }], foe: wyrmling, at: { q: 2, r: -1 } };
const CASES = {
  "a monster's area (Fire Breath) is aimed": { ...CONE, chose: (a) => a.action === "fire-breath" && a.hex.q === 2 && a.hex.r === 0 },
  "a caster's area (Acid Splash) is aimed": { party: [{ q: 2, r: 0 }, { q: 2, r: 1 }, { q: -3, r: 0 }, { q: 6, r: 0 }], foe: caster("wizard", ["acid-splash"], {}), at: { q: 2, r: -1 }, chose: (a) => a.spell === "acid-splash" && a.hex.q === 2 && a.hex.r === 0 },
  "Ice Knife's target is picked": { party: [{ q: 2, r: 0 }, { q: -2, r: 3 }, { q: -3, r: 0 }, { q: 6, r: 0 }], foe: caster("wizard", ["ice-knife"], { 1: 4 }), at: { q: 2, r: -1 }, chose: (a) => a.spell === "ice-knife" && a.target === "fighter" },
  "a ranged spell is weighed, the creature an enemy beside the caster,": { party: [{ q: 2, r: 0 }, { q: 2, r: 1 }, { q: -3, r: 0 }, { q: 6, r: 0 }], foe: caster("wizard", ["fire-bolt", "acid-splash"], {}), at: { q: 7, r: 0 }, side: "wild", chose: (a) => a.spell === "fire-bolt" && a.target === "fighter" },
  // In the fight, hidden by the DM during it. An enemy of a third side beside a goblin: it is no target, and the goblin goes for the party as with nobody there.
  "a target is picked, the creature an enemy in the fight,": { party: [{ q: -2, r: 0 }, { q: -3, r: 1 }, { q: -3, r: 0 }, { q: -2, r: -1 }], foe: (s) => { must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" }); return byName(s, "Seen").id; }, at: { q: 5, r: 0 }, side: "wild", joins: true, chose: (a) => a.type === "move" || a.type === "hide" },
  // The same for a foe's companion nobody steers (a wolf bonded to a goblin: the companion brain plays it as a monster).
  "a foe's companion picks a target, the creature an enemy in the fight,": { party: [{ q: -2, r: 0 }, { q: -3, r: 1 }, { q: -3, r: 0 }, { q: -2, r: -1 }], foe: (s) => { must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Master" }); must(s, { type: "spawn", monster: "wolf", at: { q: 4, r: 0 }, name: "Pet" }); must(s, { type: "bond", actor: byName(s, "Pet").id, to: byName(s, "Master").id, kind: "pet" }); return byName(s, "Pet").id; }, at: { q: 5, r: 0 }, side: "wild", joins: true, chose: (a) => a.type === "move" },
  // In the fight, hidden by the DM during it, and badly hurt: the foes' healer does not heal it (the cast would name it to the players), and does what it does with nobody there.
  "a healing spell is weighed, the creature one of the caster's side in the fight,": { party: [{ q: 2, r: 0 }, { q: 2, r: 1 }, { q: -3, r: 0 }, { q: -4, r: 0 }], foe: caster("cleric", ["sacred-flame", "healing-word"], { 1: 2 }, { pos: { q: 6, r: 0, z: 0 } }), at: { q: 7, r: 0 }, joins: true, hp: 1, chose: (a) => a.spell === "sacred-flame" },
};
for (const [name, c] of Object.entries(CASES)) for (const who of WHO) test(`when ${name} a creature the party does not know of (${who}) is not there: the choice is the one with nobody`, () => {
  const bare = table({ ...c, who: "nobody" }), t = table({ ...c, who });
  const want = aiStep(bare.s, bare.id), got = aiStep(t.s, t.id);
  assert.ok(c.chose(want), `with nobody there: ${JSON.stringify(want)}`);
  assert.deepEqual(got, want);
  assert.ok(apply(t.s, got, DM).ok, "and the engine takes it");
});

test("the area is laid on the real state: the fire finds the creature the DM hid in it, which saves as anyone caught does", () => {
  const t = table(CONE), a = aiStep(t.s, t.id), r = must(t.s, a);
  assert.ok(r.events.some((e) => e.type === "revealed" && e.id === t.lurker.id) && r.events.some((e) => e.type === "save" && e.id === t.lurker.id));
  assert.ok(!t.lurker.hidden);
});
test("a foe the party does not know of plans on the real state: it keeps its fire off its own", () => {
  const t = table(CONE);
  t.s.entities[t.id].hidden = true;
  assert.ok(unknown(t.s, t.s.entities[t.id]));
  const a = aiStep(t.s, t.id);
  assert.deepEqual([a.action, a.hex.q, a.hex.r], ["fire-breath", 2, 1]);
});
test("a creature of its side the party knows of is kept out of the fire as before", () => {
  const t = table({ ...CONE, shown: true }), a = aiStep(t.s, t.id);
  assert.deepEqual([a.action, a.hex.q, a.hex.r], ["fire-breath", 2, 1]);
});
test("the choice is made on the creatures the party knows of under the `los` rule too, with the party's view worked out once for the decision", () => {
  const c = CASES["a ranged spell is weighed, the creature an enemy beside the caster,"];
  const bare = table({ ...c, who: "nobody", sight: "los" }), t = table({ ...c, sight: "los" });
  const before = counts.signatures, got = aiStep(t.s, t.id);
  assert.ok(counts.signatures - before <= 1, `the party's view was asked for ${counts.signatures - before} times in one decision`);
  assert.deepEqual(got, aiStep(bare.s, bare.id));
});

// A legendary creature's area (the green dragon's Noxious Miasma, a 20-foot sphere within 90 feet) is aimed as if a goblin the DM hid beside the party were not there.
for (const who of WHO) test(`a legendary action's area is aimed as if a creature the party does not know of (${who}) were not there`, () => {
  const make = (who) => {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    const lv = s.map.levels[0];
    for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
    s.map.walls = []; s.map.objects = [];
    must(s, { type: "setting", key: "autoEngage", value: false });
    must(s, { type: "setting", key: "legendaryWindows", value: true });
    [["fighter", { q: -2, r: 0 }], ["rogue", { q: -2, r: 1 }], ["cleric", { q: -3, r: 1 }], ["wizard", { q: -3, r: 0 }]].forEach(([id, to]) => { must(s, { type: "place", actor: id, to }); Object.assign(s.entities[id], { hp: 900, maxHp: 900 }); });
    must(s, { type: "spawn", monster: "adult-green-dragon", at: { q: 7, r: 0 }, name: "Verdigris" });
    must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 12 });
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Lurker", hidden: true });
    const l = byName(s, "Lurker");
    l.pos = { q: -1, r: 0, z: 0 };
    if (who === "dead") { l.hp = 0; l.dead = true; }
    if (who === "nobody") delete s.entities[l.id];
    for (let i = 0; i < 30 && s.encounter && !s.encounter.between; i++) must(s, { type: "endTurn", actor: current(s) });
    assert.ok(s.encounter?.between, "a window is open");
    return { s, id: byName(s, "Verdigris").id };
  };
  const bare = make("nobody"), t = make(who);
  const want = legendaryPick(bare.s, bare.id), got = legendaryPick(t.s, t.id);
  assert.equal(want?.option, "noxious-miasma", JSON.stringify(want));
  assert.deepEqual(got, want);
});

// And its targets: with Noxious Miasma taken, the attack is left; an enemy of a third side in the fight, hidden by the DM beside the dragon, is no target, and it goes for the party.
for (const who of WHO) test(`a legendary action's target is picked as if a creature the party does not know of (${who}) were not there`, () => {
  const make = (who) => {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    const lv = s.map.levels[0];
    for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
    s.map.walls = []; s.map.objects = [];
    must(s, { type: "setting", key: "autoEngage", value: false });
    must(s, { type: "setting", key: "legendaryWindows", value: true });
    [["fighter", { q: 3, r: 0 }], ["rogue", { q: -2, r: 1 }], ["cleric", { q: -3, r: 1 }], ["wizard", { q: -3, r: 0 }]].forEach(([id, to]) => { must(s, { type: "place", actor: id, to }); Object.assign(s.entities[id], { hp: 900, maxHp: 900 }); });
    must(s, { type: "spawn", monster: "adult-green-dragon", at: { q: 7, r: 0 }, name: "Verdigris" });
    must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 12 });
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Lurker", hidden: true });
    const l = byName(s, "Lurker"), d = byName(s, "Verdigris");
    Object.assign(l, { pos: { q: 7, r: 2, z: 0 }, side: "wild", hp: 900, maxHp: 900 });
    s.encounter.order.push({ id: l.id, init: -5 });
    if (who === "dead") { l.hp = 0; l.dead = true; }
    if (who === "nobody") delete s.entities[l.id];
    for (let i = 0; i < 30 && s.encounter && !s.encounter.between; i++) must(s, { type: "endTurn", actor: current(s) });
    assert.ok(s.encounter?.between, "a window is open");
    d.legend.again["noxious-miasma"] = true;
    return { s, id: d.id };
  };
  const bare = make("nobody"), t = make(who);
  const want = legendaryPick(bare.s, bare.id), got = legendaryPick(t.s, t.id);
  assert.equal(want?.target, "fighter", JSON.stringify(want));
  assert.deepEqual(got, want);
});

// T234 (2)'s other half: a party creature the DM's auto-play plays (a character set aside under `standIn`) with an enemy the party does not know of beside it. It read `knownTo`'s copy,
// which leaves such a creature out, before this change too: a control.
test("a party caster the brain plays, with an enemy the party does not know of beside it, chooses as with nobody there (as before)", () => {
  const make = (who) => {
    const t = table({ who, party: [{ q: -3, r: 1 }, { q: -3, r: 0 }, { q: -4, r: 0 }, { q: 6, r: 0 }], at: { q: 7, r: 0 },
      foe: (s) => { must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Near" }); must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 1 }, name: "Next" }); Object.assign(s.entities.wizard, { spells: ["fire-bolt", "acid-splash"], slots: {}, attacks: [] }); return "wizard"; } });
    must(t.s, { type: "setting", key: "away", value: "standIn" });
    must(t.s, { type: "stepAway", actor: "wizard" });
    for (let i = 0; i < 12 && current(t.s) !== "wizard"; i++) must(t.s, { type: "endTurn", actor: current(t.s) });
    assert.equal(current(t.s), "wizard");
    return aiStep(t.s, "wizard");
  };
  const want = make("nobody");
  assert.equal(want?.spell, "fire-bolt", JSON.stringify(want));
  assert.deepEqual(make("alive"), want);
});
