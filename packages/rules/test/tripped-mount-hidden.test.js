// #1489 (DEBT T255 (1), (3)): two more reads of "a roll is made as if the creatures the party does not know of were not there; the DM alone is told".
//   (1) A mount the party sees, knocked Prone (the party's Shove), that carries a rider the DM hid: `settleRide` rolled the rider's DC 10 Dexterity save to stay on (SRD "Falling Off") for a creature players cannot see, which
//       moved the table's dice and put the rider off beside the mount. Now nothing is rolled, the rider stays on and the DM alone is told (engine/resolve.js `settleRide`: `hiddenRider`, `riderNote`), as #1487's push does.
//   (2) A strike at a wall (`hitWall`, engine/hitspells.js `strikeWall`) by an attacker the party does not know of, where a creature the party does not know of takes a reason away from the roll: the roll is made as with nobody
//       there (#1487), and the DM was not told that by the rules it is another mode. Now it is, as resolve.js `rollToHit` tells it (`odd`). No SRD route was found (in a strike at a wall only the attacker's own modifiers and
//       Ranged Attacks in Close Combat are read, and a light changes neither); the test gives the creature the DM hid an aura of the shape Aura of Courage has (`aura.immune`), against Poisoned, as a homebrew feature would.
// Each case is held to the same table with the creature dead and with nobody there (the events a player is sent, the dice left in the seed), and the `alive` ones fail with the fix out. The twins are
// packages/server/test/twin-tripped-mount.test.js and twin-wall-strike.test.js.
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
const sentOf = (s, r) => JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng, at: Object.values(s.entities).filter((e) => e.name !== "Lurker").map((e) => [e.name, e.pos, e.cond]) });
const open = () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  return s;
};

// ---------- (1) a mount the party sees, knocked Prone, with a rider the DM hid ----------
// The party's fighter (at 3,0) shoves a wolf the party sees (Seen, at 4,0) Prone; the wolf cannot make the save, nor can the goblin the DM hid on it (Lurker) make its Dexterity save.
function tripped(who, { hideRider = true } = {}) {
  const s = open();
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
  if (who === "alive" && hideRider) assert.ok(unknown(s, g) && !unknown(s, m), "the party knows of the mount, not of the rider");
  turnOf(s, "fighter");
  const r = must(s, { type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "prone", target: m.id });
  return { s, r, g: byName(s, "Lurker"), m: byName(s, "Seen") };
}
test("a mount the party sees is knocked Prone with a rider the DM hid on it: no save to stay on is rolled, the rider stays on, and the DM alone is told", () => {
  const none = tripped("nobody");
  assert.ok(none.m.cond.prone, "the wolf is knocked Prone");
  for (const who of WHO) {
    const { s, r, g, m } = tripped(who);
    assert.equal(r.events.some((e) => e.type === "save" && e.against === "Falling Off"), false, `${who}: no save to stay on`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent, the dice and where everyone is, as with nobody there`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.ok(m.cond.prone, `${who}: the wolf is Prone`);
    assert.deepEqual(r.events.filter((e) => e.type !== "manual"), none.r.events, `${who}: every other event`);
    if (who !== "alive") { assert.deepEqual(notes(r), [], who); continue; }
    assert.equal(g.riding?.on, m.id, "it stays on");
    assert.deepEqual(g.pos, m.pos, "where the wolf is");
    assert.ok(!g.cond.prone, "not Prone");
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
    one(/^Seen is knocked Prone while Lurker rides Seen, and the party does not know of Lurker: by the rules Lurker makes a DC 10 Dexterity saving throw or falls off, landing Prone in an unoccupied space within 5 feet of Seen\. The engine rolled nothing and left Lurker on/)(notes(r));
    // Told once: a later action with the wolf still Prone rolls nothing and says nothing again (`riding.told`).
    const again = must(s, { type: "check", actor: "cleric", skill: "athletics" });
    assert.deepEqual(notes(again), [], "told once");
    assert.equal(g.riding?.on, m.id);
  }
});
test("a mount carrying a rider the party knows of, knocked Prone: the rider's save to stay on is rolled, as before", () => {
  const { r, g } = tripped("alive", { hideRider: false });
  const save = r.events.find((e) => e.type === "save" && e.against === "Falling Off");
  assert.ok(save && save.id === g.id && save.dc === 10, JSON.stringify(r.events));
  assert.ok(r.events.some((e) => e.type === "dismounted" && e.id === g.id), "it failed it and fell off");
  assert.deepEqual(notes(r), []);
});

// ---------- (2) a strike at a wall, where a creature the party does not know of takes a reason away ----------
// A Wall of Stone down x = 20 feet (its panels' Armor Class put down so that any roll but a 1 hits), the party far to the west, and Archer, a Poisoned foe at 0,0 the DM hid; Lurker, a creature of its side the DM hid, at -1,0,
// holds an aura (10 feet) that makes its allies immune to Poisoned. By the rules the shot is a normal roll; as with nobody there it has Disadvantage (Poisoned).
function struck(who, { lurkSeen = false } = {}) {
  const s = open();
  [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w of s.map.walls) if (Number.isInteger(w.ac)) w.ac = -100;
  [["wizard", -6, -2], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Archer" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker"), a = byName(s, "Archer");
  Object.assign(l, { pos: { q: -1, r: 0, z: 0 }, side: "foe", feats: [{ id: "clean-air", name: "Aura of Clean Air", aura: { range: 10, immune: ["poisoned"] } }] });
  Object.assign(a, { side: "foe", hidden: true });
  a.cond.poisoned = {};
  if (lurkSeen) delete l.hidden;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else if (!lurkSeen) assert.ok(unknown(s, l), "the party does not know of the creature");
  assert.ok(unknown(s, a), "the party does not know of the attacker");
  turnOf(s, a.id);
  const r = must(s, { type: "hitWall", actor: a.id, at: { x: 20, y: 1 }, attack: "shortbow" });
  return { s, r, roll: r.events.find((e) => e.type === "attack") };
}
const told = (r) => notes(r).filter((t) => /Lurker/.test(t));
test("an archer the DM hid shoots a wall panel, and a creature the DM hid takes its Disadvantage away (an aura): rolled as with nobody there, and the DM alone is told the mode by the rules", () => {
  const none = struck("nobody");
  assert.deepEqual([none.roll.mode, none.roll.rolls.length, none.roll.why], ["dis", 2, ["attacker poisoned"]], "the table with nobody there");
  for (const who of WHO) {
    const { s, r, roll } = struck(who);
    assert.equal(JSON.stringify(roll), JSON.stringify(none.roll), `${who}: the roll`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent, and the dice`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
    if (who === "alive") one(new RegExp(`^Archer's Shortbow against the wall is a normal roll by the rules, with Lurker counted, which the party does not know of\\. The engine rolled two d20s \\(${roll.rolls.join(" and ")}\\) for Disadvantage, as if that creature were not there, and the total was ${roll.total} against Armor Class -100`))(told(r));
    else assert.deepEqual(told(r), [], who);
  }
});
test("the same with the aura's holder one the party knows of: a normal roll, as before, and nothing to tell", () => {
  const { r, roll } = struck("alive", { lurkSeen: true });
  assert.deepEqual([roll.mode, roll.rolls.length], ["normal", 1]);
  assert.deepEqual(told(r), []);
});
