// #1523 (Cliff Keep traps): a trap that goes off at the start of a turn, with a Cone, and a creature the party does not know of in the Cone. Played through the real table server with the creature alive, dead
// and gone (put in once the fight is on, so it is not in the order; the plain world burns its id, DEBT T11).
//   The Fire-Casting Statue stands on a plate at 0,0 and faces 3,0 (`aim`); Pat's fighter was put on the plate, and Pat's wizard stands at 2,0, in its 15-foot Cone. At the start of the fighter's turn the trap has
//   reset and goes off for it: the fighter and the wizard make the save and take the fire. The creature the DM hid at 3,0 is in the Cone too. By the rules it saves as well; the engine leaves it out (as a player's
//   area leaves one out, DEBT W104) and tells the DM alone, since rolling its save would draw dice and tell the table that something is there. So the dice of the fire, and of every roll after it, are the same
//   in every world. Each body asserts its hidden case happened (the DM was told of it, alive only), that the creature is untouched, and that Pat is told nothing of it; the `alive` ones fail with the guard
//   out (engine/objectsteps.js `coneTargets`: the `unknown` filter).
// What this does not cover: a creature the party does not know of that is itself the one who starts its turn on the plate (its own save and damage are rolled on the one stream of dice). DEBT T272 (5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
// An open field with the statue's plate at 0,0 and nothing else on it but the party (all Pat's): the fighter on the plate, the wizard in the Cone, the rogue and the cleric out of it.
function field(w) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [{ id: "statue", def: "fire-casting-statue", level: lv.id, at: { q: 0, r: 0 }, state: "found", aim: { q: 3, r: 0 } }];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: 0, r: 0 }], ["wizard", { q: 2, r: 0 }], ["rogue", { q: 0, r: 4 }], ["cleric", { q: -3, r: 3 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; s.entities[id].hp = s.entities[id].maxHp = 300; });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: -1 }, name: "Foe" });      // keeps the fight on
}
const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 3, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const endTurn = { by: "dm", allowError: true, act: (w) => ({ type: "endTurn", actor: current(w.state) }) };
const turns = (n) => Array.from({ length: n }, () => endTurn);
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;

for (const who of WHO) test(`the statue's Cone at the start of a turn leaves out a creature the party does not know of (${who}), and everything Pat is sent is the same as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field,
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      ...turns(8),
      check,
    ],
  }, { hide: lurker(who), plain: burn, at: 2 });
  const o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && (who === "dead" ? o.dead : o.hp === o.maxHp) && unknown(res.hidden.w.state, o), "the creature is where it was put, untouched and unknown");
  const fire = events(res.hidden, "Pat").filter((e) => e.type === "triggered" && e.object === "statue");
  assert.ok(fire.length >= 2, "the hidden case happened: the statue went off at the start of the fighter's turns (the Cone, with the creature in it)");
  assert.ok(events(res.hidden, "Pat").some((e) => e.type === "save" && e.id === "wizard"), "the wizard in the Cone saved");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.equal(told(res.hidden, /the engine left it out/g) > 0, who === "alive", "the DM is told of a living creature in the Cone, and only of that");
  assert.equal(told(res.plain, /the engine left it out/g), 0);
});
