// #1487 (DEBT T254, and the strike at a wall of T253 (5)): two reads of "a roll is made as if the creatures the party does not know of were not there; the DM alone is told".
//   (1) A mount the party sees, pushed (Shove), that carries a rider the DM hid: the push asked the rider for the DC 10 Dexterity save to stay on (SRD "Falling Off") for a creature players cannot see, which moved the
//       table's dice and put the rider off beside the mount. Now nothing is rolled, the rider is carried along and the DM alone is told (engine/resolve.js `push`: `hiddenRider`, `pushNote`).
//       The other way about, a rider the party sees on a mount it does not know of, is a probe that finds nothing to fix: an area that catches such a mount finds it first (`revealed`), so the rider's save is
//       rolled as for a known mount; no other push of an unknown mount was found (the party cannot aim a Shove at one).
//   (2) A strike at a wall (`hitWall`, engine/hitspells.js `strikeWall`) by an attacker the party does not know of (in the dark under `light`, hidden by the DM) asked the real state for its Advantage and Disadvantage:
//       a creature beside it (also unknown) drew a second d20. Now it is read as at a creature the party knows of: as if those creatures were not there, and the DM alone is told what they give.
// Each case is held to the same table with the creature dead and with nobody there (the events a player is sent, the dice left in the seed), and the `alive` ones fail with the fix out. The twins are
// packages/server/test/twin-pushed-mount.test.js and twin-wall-strike.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead", "nobody"];
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const notes = (r) => r.events.filter((e) => e.type === "manual").map((e) => e.text);
const one = (re) => (list) => { assert.equal(list.length, 1, `one note: ${JSON.stringify(list)}`); assert.match(list[0], re); };
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id, "the turn"); };
// What a player is sent of an action, and what it left: the events as Pat is sent them, the dice, and where the creatures are.
const sentOf = (s, r) => JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng, at: Object.values(s.entities).filter((e) => e.name !== "Lurker").map((e) => [e.name, e.pos, e.cond]) });

// ---------- (1) a mount the party sees, pushed, with a rider the DM hid ----------
// The party's fighter (at 3,0) shoves a wolf the party sees (Seen, at 4,0), which cannot make the save; on it rides a goblin the DM hid (Lurker) whose Dexterity save cannot succeed either.
function shoved(who, { hideRider = true } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [{ q: -6, r: 0 }, { q: 3, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }].forEach((to, i) => must(s, { type: "place", actor: PARTY[i], to }));
  must(s, { type: "spawn", monster: "wolf", at: { q: 4, r: 0 }, name: "Seen" });
  Object.assign(byName(s, "Seen"), { hp: 500, maxHp: 500, side: "foe", saveBonus: { str: -40, dex: -40 } });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const g = byName(s, "Lurker"), m = byName(s, "Seen");
  Object.assign(g, { pos: { ...m.pos }, side: "foe", hp: 500, maxHp: 500, saveBonus: { dex: -40 } });
  if (!hideRider) delete g.hidden;
  if (who === "dead") { g.hp = 0; g.dead = true; }
  if (who === "nobody") delete s.entities[g.id];
  else if (who === "alive") { g.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = g.id; }
  turnOf(s, "fighter");
  const r = must(s, { type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: m.id });
  return { s, r, g: byName(s, "Lurker"), m: byName(s, "Seen") };
}
test("a mount the party sees is shoved with a rider the DM hid on it: no save to stay on is rolled, the rider is carried along, and the DM alone is told", () => {
  const none = shoved("nobody");
  for (const who of WHO) {
    const { s, r, g, m } = shoved(who);
    assert.equal(r.events.some((e) => e.type === "save" && e.against === "Falling Off"), false, `${who}: no save to stay on`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent, the dice and where everyone is, as with nobody there`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.deepEqual(m.pos, { q: 5, r: 0, z: 0 }, `${who}: the wolf is pushed`);
    assert.deepEqual(r.events.filter((e) => e.type !== "manual" && !(g && JSON.stringify(e).includes(`"${g.id}"`))), none.r.events, `${who}: every event not about the rider`);
    if (who !== "alive") { assert.deepEqual(notes(r), [], who); continue; }
    assert.equal(g.riding?.on, m.id, "it stays on");
    assert.deepEqual(g.pos, m.pos, "carried along");
    assert.ok(!g.cond.prone, "not Prone");
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
    one(/^Seen is pushed 5 ft while Lurker rides it, which the party does not know of: by the rules Lurker makes a DC 10 Dexterity saving throw first, and on a failure falls off, landing Prone in an unoccupied space within 5 feet of where Seen stood\. The engine rolled nothing/)(notes(r));
  }
});
test("a mount carrying a rider the party knows of, shoved: the rider's save to stay on is rolled, as before", () => {
  const { r, g } = shoved("alive", { hideRider: false });
  const save = r.events.find((e) => e.type === "save" && e.against === "Falling Off");
  assert.ok(save && save.id === g.id && save.dc === 10, JSON.stringify(r.events));
  assert.ok(r.events.some((e) => e.type === "dismounted" && e.id === g.id), "it failed it and fell off");
  assert.deepEqual(notes(r), []);
});

// The other way about, a probe: a rider the party sees on a wolf the DM hid. Pat's wizard casts Thunderwave at both: an area finds a creature the DM hid before the saves (`revealed`), so the mount is known when the
// rider's save is rolled, and it is rolled as for a known mount (the engine's rule for an area, DEBT T240 (1)); the rider is pushed itself and the mount carries it along or lets it fall as the save goes.
test("a rider the party sees on a mount the DM hid, caught by Thunderwave: the mount is found first and the rider's save to stay on is rolled as for a known mount", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [{ q: 2, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }, { q: -6, r: -2 }].forEach((to, i) => must(s, { type: "place", actor: PARTY[i], to }));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("thunderwave");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: "wolf", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const g = byName(s, "Seen"), m = byName(s, "Lurker");
  Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { con: -40, dex: -40 } });
  Object.assign(m, { pos: { q: 4, r: 0, z: 0 }, side: "foe", hp: 500, maxHp: 500, saveBonus: { con: -40 } });
  g.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = g.id;
  assert.ok(unknown(s, m) && !unknown(s, g), "the party knows of the rider, not of the mount");
  turnOf(s, "wizard");
  const r = must(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 3, r: 0 } });
  const at = (type, f = () => true) => r.events.findIndex((e) => e.type === type && f(e));
  assert.ok(at("revealed", (e) => e.id === m.id) >= 0 && at("revealed", (e) => e.id === m.id) < at("save", (e) => e.against === "Falling Off"), "the mount is found before the save");
  const save = r.events.find((e) => e.type === "save" && e.against === "Falling Off");
  assert.ok(save && save.id === g.id && save.dc === 10, "the save to stay on is rolled");
  assert.ok(!unknown(s, m), "and the party knows of the mount");
  assert.deepEqual(notes(r).filter((t) => /Mounted combat|rides/.test(t) && /does not know of/.test(t)), []);
});

// ---------- (2) a strike at a wall by an attacker the party does not know of ----------
// A Wall of Stone down x = 20 feet (its panels' Armor Class put down so that any roll but a 1 hits), the party far to the west, and Archer, a foe at 0,0 the party does not know of (the DM hid it, or it
// stands in the dark under `light`); Lurker, a creature of a third side the DM hid, beside it at 1,0. `how`: "dm" or "dark"; `weapon`: the attack, `foe`: the monster.
function struck(who, how, { weapon = "shortbow", monster = "goblin-warrior", mate = null, lurkSeen = false, at = { q: 0, r: 0 }, beside = { q: 1, r: 0 } } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w of s.map.walls) if (Number.isInteger(w.ac)) w.ac = -100;
  [["wizard", -6, -2], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  if (how === "dark") {
    must(s, { type: "setting", key: "sight", value: "light" });
    s.map.levels[0].light = "dark";
    for (const id of PARTY) { s.entities[id].senses = {}; delete s.entities[id].light; }
  }
  must(s, { type: "spawn", monster, at, name: "Archer" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: mate?.monster ?? "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker"), a = byName(s, "Archer");
  Object.assign(l, { pos: { ...beside, z: 0 }, side: mate?.side ?? "wild" });
  Object.assign(a, { side: "foe" });
  if (how === "dm") a.hidden = true;
  if (lurkSeen) delete l.hidden;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else if (!lurkSeen) assert.ok(unknown(s, l), "the party does not know of the creature");
  assert.ok(unknown(s, a), "the party does not know of the attacker");
  turnOf(s, a.id);
  const r = apply(s, { type: "hitWall", actor: a.id, at: { x: 20, y: 1 }, attack: weapon }, DM);
  assert.ok(r.ok, r.error);
  return { s, r, roll: r.events.find((e) => e.type === "attack") };
}
const told = (r) => notes(r).filter((t) => /Lurker/.test(t));
for (const how of ["dark", "dm"]) test(`an archer the party does not know of (${how === "dark" ? "in the dark" : "the DM hid it"}) shoots a wall panel with a creature beside it: one d20, as with nobody there, and the DM alone is told`, () => {
  const none = struck("nobody", how);
  assert.deepEqual([none.roll.mode, none.roll.rolls.length, none.roll.hit], ["normal", 1, true], "the table with nobody there");
  for (const who of WHO) {
    const { s, r, roll } = struck(who, how);
    assert.equal(JSON.stringify(roll), JSON.stringify(none.roll), `${who}: the roll`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent, and the dice`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.deepEqual(s.map.walls.map((w) => w.hp), none.s.map.walls.map((w) => w.hp), `${who}: what the panels took`);
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
    if (who === "alive") one(/^Archer's Shortbow is a ranged attack roll with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\./)(told(r));
    else assert.deepEqual(told(r), [], who);
  }
});
test("a strike at a wall by an attacker the party does not know of with a creature the party sees beside it (the DM hid the attacker): Disadvantage as by the rules, two d20s, as before", () => {
  const a = struck("alive", "dm", { lurkSeen: true });
  assert.equal(a.roll.mode, "dis");
  assert.equal(a.roll.rolls.length, 2);
  assert.deepEqual(a.roll.why, ["enemy within 5 ft"]);
  assert.deepEqual(told(a.r), []);
});
// Pack Tactics: a wolf the party does not know of bites a panel with a second wolf (a creature of its side the DM hid) beside it. At a wall the "target" stands where the wolf does, so the ally is beside it: by the
// rules Advantage (two d20s). Read as with nobody there it is a normal roll, and the DM alone is told that it would have had Advantage.
test("a wolf the party does not know of bites a wall panel with a second wolf beside it (Pack Tactics): rolled as with nobody there, and the DM alone is told", () => {
  const opts = { weapon: "bite", monster: "wolf", mate: { monster: "wolf", side: "foe" }, at: { q: 3, r: 0 }, beside: { q: 2, r: 0 } };
  const none = struck("nobody", "dark", opts);
  assert.deepEqual([none.roll.mode, none.roll.rolls.length], ["normal", 1]);
  for (const who of WHO) {
    const { s, r, roll } = struck(who, "dark", opts);
    assert.equal(JSON.stringify(roll), JSON.stringify(none.roll), `${who}: the roll`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent`);
    if (who === "alive") one(/^Archer's Bite against the wall has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage\./)(told(r));
    else assert.deepEqual(told(r), [], who);
  }
});
