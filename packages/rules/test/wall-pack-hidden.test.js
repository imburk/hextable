// #1491 (DEBT T256 (3)), a probe that changed no engine code: a strike at a wall (`hitWall`, engine/hitspells.js `strikeWall`) by an attacker with Pack Tactics that the party knows of, or knows of but for its
// Hide action, with an ally of its side that the party does not know of beside it. At a wall the "target" is a stand-in where the attacker stands (world.js `wallActor`); the engine read an ally beside the
// attacker as one beside the target, gave the bite Advantage with an ally the party sees, and told the DM "has Pack Tactics by the rules" of the hider's hidden ally (DEBT T257).
// #1492 (DEBT T257): the SRD's Pack Tactics is "an attack roll against a creature", and a wall is none, so modifiers.js `judge` reads `ally.adjacentToTarget` false at a wall. The control below (the same ally,
// seen) is now one d20 with no Pack Tactics, and no note is owed to the DM in any case: the roll, the dice after it and what a player is sent are those of the table with nobody there.
//   - The party knows of the attacker: modifiers.js `someCounted` leaves the ally out by the lent test (rolls.js), and since #1492 the tag is false at a wall before it asks.
//   - The attacker took the Hide action: `wallLurkers` reads it as one the party does not know of, so the ally is left out of the state the roll is read from, and `wallLost` reads the real state for what it
//     adds: nothing at a wall, so `packNote` is not reached.
// The twins are in packages/server/test/twin-wall-strike.test.js.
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
const notes = (r) => r.events.filter((e) => e.type === "manual").map((e) => e.text);
const told = (r) => notes(r).filter((t) => /Lurker/.test(t));
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id, "the turn"); };
// What a player is sent of an action, and what it left: the events as Pat is sent them, the dice, and where the creatures are.
const sentOf = (s, r) => JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng, at: Object.values(s.entities).filter((e) => e.name !== "Lurker").map((e) => [e.name, e.pos, e.cond]) });

// A Wall of Stone down x = 20 feet (its panels' Armor Class put down so that any roll but a 1 hits), the party far to the west, and Biter, a wolf of the foes at 3,0 that the party sees; Lurker, a wolf of its side
// the DM hid, beside it at 2,0, put in once the fight is on. `how`: "seen" (the party knows of Biter) or "hiding" (Biter took the Hide action: `hiding` put on by hand, as the twins do); `lurkSeen`: the control.
function bitten(who, how, { lurkSeen = false } = {}) {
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
  must(s, { type: "spawn", monster: "wolf", at: { q: 3, r: 0 }, name: "Biter" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: "wolf", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker"), a = byName(s, "Biter");
  Object.assign(l, { pos: { q: 2, r: 0, z: 0 }, side: "foe" });
  Object.assign(a, { side: "foe" });
  if (lurkSeen) delete l.hidden;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.equal(unknown(s, l), !lurkSeen, "the party does not know of the ally (the control: it does)");
  turnOf(s, a.id);
  assert.ok(!unknown(s, a), "the party knows of the attacker");
  if (how === "hiding") { a.hiding = { dc: 30 }; assert.ok(unknown(s, a), "but for its hiding"); }
  const r = apply(s, { type: "hitWall", actor: a.id, at: { x: 20, y: 1 }, attack: "bite" }, DM);
  assert.ok(r.ok, r.error);
  return { s, r, a, roll: r.events.find((e) => e.type === "attack") };
}

for (const how of ["seen", "hiding"]) test(`a wolf the party ${how === "seen" ? "knows of" : "knows of but for its Hide action"} bites a wall panel with a wolf the DM hid beside it (Pack Tactics): one d20, the dice and what Pat is sent as with nobody there`, () => {
  const none = bitten("nobody", how);
  assert.deepEqual([none.roll.mode, none.roll.rolls.length, none.roll.hit, none.roll.why], ["normal", 1, true, []], "the table with nobody there");
  assert.deepEqual(told(none.r), []);
  // The control: the same ally, seen by the party, gives a bite at a wall no Pack Tactics (a wall is no creature: #1492, DEBT T257), one d20, and the DM is told nothing then.
  const seen = bitten("alive", how, { lurkSeen: true });
  assert.ok(!unknown(seen.s, byName(seen.s, "Lurker")), "the control: the party knows of the ally");
  assert.deepEqual([seen.roll.mode, seen.roll.rolls.length, seen.roll.why], ["normal", 1, []], "the control: an ally the party sees beside it gives nothing at a wall");
  assert.deepEqual(told(seen.r), []);
  for (const who of WHO) {
    const { s, r, a, roll } = bitten(who, how);
    assert.equal(JSON.stringify(roll), JSON.stringify(none.roll), `${who}: the roll`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.equal(sentOf(s, r), sentOf(none.s, none.r), `${who}: what Pat is sent`);
    assert.deepEqual(s.map.walls.map((w) => w.hp), none.s.map.walls.map((w) => w.hp), `${who}: what the panels took`);
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "what the DM is told is for the DM alone");
    assert.ok(!unknown(s, a), "the party knows of the attacker after the roll");
    if (how === "hiding") assert.ok(r.events.some((e) => e.type === "unhidden" && e.id === a.id), "the attack ends its hiding");
    // The DM is told nothing: by the rules the ally gives a bite at a wall nothing (#1492, DEBT T257 (2)).
    assert.deepEqual(told(r), [], `${how}, ${who}`);
  }
});
