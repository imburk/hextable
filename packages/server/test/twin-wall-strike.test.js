// #1487 (DEBT T253 (5)): a strike at a wall by an attacker the party does not know of. `strikeWall` (engine/hitspells.js) asked the real state, so an archer out of the party's sight (in the dark under `light`, or hidden
// by the DM) shooting a Wall of Stone the party sees, with a second creature the party does not know of beside it, drew two d20s (Disadvantage: Ranged Attacks in Close Combat) where the table with nobody there draws
// one: every die after it, and whether the panel was hit, differed. Now the roll is read as at a creature the party knows of (#1483): as if the other such creatures were not there, and the DM alone is told.
// The twin plays the DM's strike (the foes' archer, Archer, at 0,0; the creature at 1,0) through the table server with the second creature alive, dead and gone (put in once the fight is on, so it is not in it; the plain
// world burns its id, DEBT T11), then four turns ended by the DM and Pat's check, so that the dice after it are compared. It asserts the hidden case (by the rules the creature gives the roll Disadvantage, and the archer is
// not known to the party as the roll is made), that the roll is the one of the table with nobody there, and that the DM is told only with the creature alive. The `alive` twins fail with the fix out; `dead` and `nobody` pass then too.
// The rules tests are packages/rules/test/push-ride-hidden.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const PARTY = [["wizard", { q: -6, r: -2 }], ["fighter", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]];
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const pass = { by: "dm", allowError: true, act: (w) => (w.state.encounter ? { type: "endTurn", actor: current(w.state) } : { type: "check", actor: "cleric", skill: "athletics" }) };
const turnOf = (name) => (w) => { const id = byName(w, name).id; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };

// Open grass with a Wall of Stone down x = 20 feet (the panels hit by anything), the party far to the west, the foes' archer at 0,0. `sight`: "dark" (the `light` rule on a map with no light and a party with no
// Darkvision: the party does not see the archer) or "dm" (the DM hid the archer once the fight is on).
const field = (sight) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["wizard", { q: 0, r: 0 }], ["fighter", { q: 3, r: 0 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -1, r: 1 }]].forEach(([id, to]) => w.must({ type: "place", actor: id, to }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  w.must({ type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w_ of s.map.walls) if (Number.isInteger(w_.ac)) w_.ac = -100;                   // every roll but a 1 hits
  PARTY.forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); });
  if (sight === "dark") {
    w.must({ type: "setting", key: "sight", value: "light" });
    s.map.levels[0].light = "dark";
    for (const id of PARTY.map(([x]) => x)) { s.entities[id].senses = {}; delete s.entities[id].light; }
  }
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Archer" });
  Object.assign(byName(w, "Archer"), { side: "foe", hp: 500, maxHp: 500 });
};
// The second creature, at 1,0 beside the archer, a creature of a third side the DM hid, put in once the fight is on.
const lurker = (who, sight) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const l = byName(w, "Lurker");
  Object.assign(l, { pos: { q: 1, r: 0, z: 0 }, side: "wild" });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((x) => x.id === l.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

for (const sight of ["dark", "dm"]) for (const who of WHO) test(`the foes' archer ${sight === "dark" ? "in the dark" : "the DM hid"} shoots a wall panel, with a creature the DM hid beside it (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field(sight),
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("Archer"),
      (w) => { if (sight === "dm") byName(w, "Archer").hidden = true; },
      (w) => { w.known = !unknown(w.state, byName(w, "Archer")); w.dmBefore = events(w, "dm").length; w.hpBefore = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp); },
      { by: "dm", act: (w) => ({ type: "hitWall", actor: byName(w, "Archer").id, at: { x: 20, y: 1 }, attack: "shortbow" }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.hpAfter = w.state.map.walls.filter((x) => x.hp !== undefined).map((x) => x.hp); },
      pass, pass, pass, pass, check,
    ],
  }, { hide: lurker(who, sight), plain: burn, at: 2 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  // The hidden case happened: the party does not know of the archer, and the roll is the one of the table with nobody there: one d20, a normal roll, and a hit on the panel.
  assert.equal(hidden.w.known, false, "the party does not know of the archer");
  const roll = hidden.w.dm.find((e) => e.type === "attack");
  assert.ok(roll && roll.wall && roll.mode === "normal" && roll.rolls.length === 1 && roll.hit, JSON.stringify(roll));
  assert.deepEqual(roll, plain.w.dm.find((e) => e.type === "attack"), "the DM's own event of the roll is the same in both worlds");
  assert.notDeepEqual(hidden.w.hpAfter, hidden.w.hpBefore, "the panel took the hit");
  assert.deepEqual(hidden.w.hpAfter, plain.w.hpAfter);
  // The DM alone is told, with the creature alive: by the rules it gives Disadvantage (Ranged Attacks in Close Combat).
  const told = (w) => w.dm.filter((e) => e.type === "manual" && /Lurker/.test(e.text)).map((e) => e.text);
  assert.deepEqual(told(plain.w), []);
  if (who === "alive") {
    assert.equal(told(hidden.w).length, 1, JSON.stringify(told(hidden.w)));
    assert.match(told(hidden.w)[0], /^Archer's Shortbow is a ranged attack roll with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\./);
  } else assert.deepEqual(told(hidden.w), []);
});
