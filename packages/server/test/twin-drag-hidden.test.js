// #1458 (DEBT T222, T220 (2)): two more places where a foe the players are sent read creatures they do not know of, after #1456 (twin-brain-moves.test.js).
// (1) The drag: a seen Giant Frog that holds the wizard was refused ("Frog can't drag Tavin that way"), or pulled the wizard by another cell, with a creature the DM hid in the way of the
// pull; with it dead or gone the drag went, and players were sent the difference. Now what such a foe holds is pulled as if that creature were not there (engine/world.js `dragStep`,
// `forcedStep`), and where the held creature is left in its space the DM alone is told.
// (2) The walker: a seen goblin outside a fight going on, walked into its arena, joins the fight on the first cell of the arena where nobody else stands; on the cell where a hidden creature
// stood it walked on, joined a cell later or not at all, and its Initiative was rolled later or never. Now it joins where it would with that creature gone (engine/movement.js `walk`).
// The hidden thing is the creature itself (alive, dead, or nobody): put in by the DM, hidden, once the fight is on, so it is not in it; the plain world burns its id (DEBT T11).
// Each body asserts its hidden case happened, plays the foes' later turns through the brain (`aiStep`, as the DM's auto-play does) so the dice and the order after are compared (the frog
// bites the wizard and, a round later, drags it off by a move the brain chose), and the `alive` ones fail with the guard out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
// An open field with nothing on it but the party (wizard, fighter, rogue, cleric at `party`), all Pat's.
const field = (w, party) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: party[i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
};
// The creature the party does not know of, on `at`.
const lurker = (who, at) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...at, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
// One turn's step: the brain's action for a foe (the DM's auto-play sends it), the DM's end of turn for a party creature.
const brain = {
  by: "dm", allowError: true,
  act: (w) => {
    const s = w.state, id = s.encounter ? current(s) : null;
    if (!id) return { type: "check", actor: "wizard", skill: "athletics" };
    return (s.entities[id].side === "party" ? null : aiStep(s, id)) ?? { type: "endTurn", actor: id };
  },
};
const turns = (n) => Array.from({ length: n }, () => brain);
// Where `name` and the wizard stand now: kept in both worlds (a step that only reads).
const track = (name) => (w) => { (w.where ??= []).push(`${key(byName(w, name).pos)} ${key(w.state.entities.wizard.pos)}`); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const pathOf = (world, id) => events(world, "Pat").filter((e) => e.type === "moved" && e.id === id).flatMap((e) => e.path).map(key);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;      // in the DM's events, sync and to-do tray (`world`: a world of the result, or `w` while it runs)
function untouched(res, who, at) {
  const s = res.hidden.w.state, o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && key(o.pos) === at && (who === "dead" ? o.dead : o.hp === o.maxHp) && unknown(s, o), "the creature is where it was put, untouched and unknown");
  assert.deepEqual(res.hidden.w.where, res.plain.w.where, "the foe and the wizard are where they are with no such creature");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
}
// A foe rolled to hit after the move, so the dice drawn after it are compared too (the check Pat rolls last compares them in every body).
const struck = (res) => assert.ok(events(res.hidden, "Pat").some((e) => e.type === "attack" && res.hidden.w.state.entities[e.actor]?.side !== "party"), "a foe attacked after the move");

// ---------- the drag ----------
// `Frog` at 0,0 holds the wizard (Tavin) at 1,0; on its turn the DM sends it to `to`. `ends`: the pull leaves the wizard in the creature's space; otherwise the drag only goes by it.
const DRAGS = [
  { at: "-1,0", to: "-3,0" },                    // the issue's example: refused with the creature alive, a full drag with it gone
  { at: "-2,0", to: "-3,0", ends: true },        // refused likewise; now the wizard is left in its space
  { at: "1,-1", to: "0,-1", ends: true },        // one step: the pull went by another cell
];
const SHARED_DRAG = /Tavin, which Frog holds and drags, is in the space where Lurker stands/g;
for (const c of DRAGS) for (const who of WHO) test(`a seen frog sent to ${c.to} drags the wizard by the cell ${c.at} where a creature the DM hid stands (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, [{ q: 1, r: 0 }, { q: 5, r: 1 }, { q: 4, r: 3 }, { q: 3, r: 4 }]);      // the others in the arena, out of the drag's way: the fight goes on whatever becomes of the wizard
      w.must({ type: "spawn", monster: "giant-frog", at: { q: 0, r: 0 }, name: "Frog" });
      const frog = byName(w, "Frog");
      assert.ok(!unknown(w.state, frog), "the party knows of the frog");
      w.state.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
    },
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      (w) => { const id = byName(w, "Frog").id; for (let i = 0; i < 10 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the frog's turn"); },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Frog").id, to: hex(c.to) }) },
      track("Frog"),
      (w) => { w.toldThen = told(w, SHARED_DRAG); },
      ...turns(12),
      track("Frog"),
      check,
    ],
  }, { hide: lurker(who, hex(c.at)), plain: burn, at: 2 });
  untouched(res, who, c.at);
  const frog = byName(res.hidden.w, "Frog").id, dragged = pathOf(res.hidden, "wizard");
  assert.equal(res.hidden.w.where[0].split(" ")[0], c.to, "the frog went where it was sent");
  assert.ok(dragged.includes(c.at) || pathOf(res.hidden, frog).includes(c.at), "the hidden case happened: the drag went by the creature's cell");
  assert.equal(res.hidden.w.where[0].split(" ")[1] === c.at, !!c.ends, c.ends ? "the wizard was left in the creature's space" : "the wizard was pulled on");
  assert.equal(res.hidden.w.toldThen > 0, who === "alive" && !!c.ends, "the DM is told of a shared space, only where the wizard is left in a living creature's");
  // The frog's later turns are the brain's: it bit the wizard, and on a later turn dragged it off by a move of its own choosing (the same `move`, planned on the same ways).
  struck(res);
  assert.notEqual(res.hidden.w.where[1], res.hidden.w.where[0], "the brain dragged the wizard on a later turn");
  const later = res.hidden.w.where[1].split(" ")[1] === c.at;                     // the brain's drag left the wizard in the creature's space (the first case does)
  assert.equal(told(res.hidden, SHARED_DRAG) > 0, who === "alive" && (!!c.ends || later), "and the DM is told of that too");
  assert.equal(told(res.plain, SHARED_DRAG), 0);
});

// ---------- the walker that joins a fight ----------
// A fight round 0,0 (radius 3) between the party and `Foe`, a goblin at 2,0. `Walker`, a goblin the party sees, comes in at 6,0 once it is on: outside the arena, so not in the fight.
// The DM walks it to `to`; the first cell of the arena on its way is 3,0, where the creature stands.
const SHARED_WALK = /Walker ended its move in the space where Lurker stands/g;
for (const to of ["3,0", "2,1"]) for (const who of WHO) test(`a seen goblin walked to ${to} joins the fight on the arena's cell where a creature the DM hid stands (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, [{ q: 0, r: 0 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: -1 }]);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Foe" });
    },
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 } },
      { by: "dm", act: { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" } },
      (w) => { const o = byName(w, "Walker"); assert.ok(!unknown(w.state, o) && !w.state.encounter.order.some((x) => x.id === o.id), "the party knows of the walker, and it is not in the fight"); },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Walker").id, to: hex(to) }) },
      track("Walker"),
      (w) => { w.joined = w.state.encounter.order.some((x) => x.id === byName(w, "Walker").id); },
      ...turns(9),
      track("Walker"),
      check,
    ],
  }, { hide: lurker(who, hex("3,0")), plain: burn, at: 4 });
  untouched(res, who, "3,0");
  assert.equal(res.hidden.w.where[0].split(" ")[0], "3,0", "the hidden case happened: the walker stopped in the creature's space");
  assert.ok(res.hidden.w.joined && res.plain.w.joined, "and joined the fight there");
  assert.equal(told(res.hidden, SHARED_WALK) > 0, who === "alive", "the DM is told of a shared space, only with the creature there alive");
  assert.equal(told(res.plain, SHARED_WALK), 0);
  struck(res);
});
