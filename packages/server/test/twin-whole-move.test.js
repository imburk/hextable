// #1498 (2), probes only (DEBT T250 (3), found: T260): two moves still asked of the creature where it stands rather than as a whole, played as twins. The hidden thing is `Lurker`, a creature the DM hid, of a side
// of its own (so no goblin takes it for an ally and passes through it), alive, dead, or nobody (the plain world burns its id, DEBT T11). A room not revealed covers every cell from column 4 on.
// (a) A drag's pull asked beforehand (`dragStep`, movement.js `dragCheck`, `forcedStep`'s own default): `Frog`, a Giant Frog the party sees in the yard at 3,0, holds `Held`, a goblin in the room at
//     4,0 that the party does not know of, and walks to 2,1. The pull brings the goblin into the yard, where the party sees it, so the pull itself (`push`, `passedOver` asked the whole move) passes
//     over the hidden creature; the step asked beforehand judges the goblin where it stands, unknown, so on the real map.
// (b) A creature the party does not know of that walks into the party's view (`unknownTo`: it moves on the real map all the way): `Walker`, a goblin in the room at 6,0, is walked by the DM to 1,0
//     through the yard, past the hidden creature on its straight way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun, describe } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const WHO = ["alive", "dead", "nobody"];

const field = (w, party) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  party.forEach((to, i) => { w.must({ type: "place", actor: PARTY[i], to }); s.entities[PARTY[i]].owner = w.ids.Pat; s.entities[PARTY[i]].ownerName = "Pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
};
const lurker = (who, at) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...hex(at), z: 0 };
  o.side = "neutral";
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const turnOf = (name) => (w) => { const id = byName(w, name).id; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const fight = { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } };
const where = (name) => (w) => { (w.where ??= []).push(key(byName(w, name).pos)); };

// ---------- (a) a drag's pull asked beforehand ----------
// The frog's hold reaches 10 ft, so the pull is not into the cell the frog left: the frog at 2,0 holds the goblin at 4,0 and steps to 1,1, and the goblin is pulled one step, to 3,0 or 3,1 (both in the yard).
// `at` is the one the pull takes with nobody there (found by the `nobody` run) and the hidden creature stands there; the other is rock, so the step asked on the real map finds no way for the goblin.
const PULL = { to: "3,0", rock: "3,1" };
const drag = (who, c = PULL) => [{
  players: ["Pat"],
  setup(w) {
    field(w, [{ q: -6, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
    if (c.rock) w.state.map.levels[0].tiles[c.rock] = { t: "rock" };
    w.must({ type: "spawn", monster: "giant-frog", at: { q: 2, r: 0 }, name: "Frog" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Held" });
    const frog = byName(w, "Frog"), held = byName(w, "Held");
    held.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 10 }] };
    assert.ok(!unknown(w.state, frog) && unknown(w.state, held), "the party sees the frog and not the goblin it holds");
  },
  steps: [
    fight, turnOf("Frog"),
    { by: "dm", allowError: true, act: (w) => ({ type: "move", actor: byName(w, "Frog").id, to: hex("1,1") }) },
    where("Frog"), where("Held"),
    check,
  ],
}, { hide: lurker(who, c.to), plain: burn, at: 2 }];

// ---------- (b) a creature the party does not know of walks into its view ----------
// Outside a fight (a creature the DM hid that a foe comes this close to is found by that rule, movement.js `walk`: in `yard` below, as a control of that). `Walker` in the room at 6,0 is walked by the DM
// to 1,0. `room`: the hidden thing stands in the room at 4,0, on the straight way, unknown for where it stands. `yard`: the DM hid it in the yard at 2,0.
const walker = (who, at) => [{
  players: ["Pat"],
  setup(w) {
    field(w, [{ q: -2, r: 3 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" });
    assert.ok(unknown(w.state, byName(w, "Walker")), "the party does not know of the goblin in the room");
  },
  steps: [
    check,
    { by: "dm", allowError: true, act: (w) => ({ type: "move", actor: byName(w, "Walker").id, to: hex("1,0") }) },
    where("Walker"),
    check,
  ],
}, { hide: (w) => { lurker(who, at)(w); const o = byName(w, "Lurker"); if (o && at === "4,0") o.hidden = false; }, plain: burn, at: 1 }];

// What was found (DEBT T260), fixed in #1501 (the lead's ruling: moves asked beforehand plan as if the creatures players are not sent were not there):
// (a) The frog did not step to 1,1: the step asked beforehand found no way for the goblin (the hidden creature on 3,0, rock on 3,1), so its ways led round, by 2,-1 and 1,0, and Pat was sent the frog's
//     longer walk. Now the step is judged with the set the pull itself passes over (world.js `dragStep`, `passedOver`): the same bytes.
// (b) `room`: the walker was turned aside in the room (by 6,-1 to 3,-1), and Pat was sent its whole path once it came into the yard, the cells in the room included. Now it lays its ways out as if the
//     other creatures the party does not know of were not there (world.js `unknownTo`): the same bytes. `yard`: it was turned aside in the room in the same way, before it came near enough to find the
//     creature the DM hid. Now it walks straight on, and the rule that finds a creature lying in wait this close (movement.js `walk`) shows the creature on the way, as it does wherever it stands: that
//     reveal is the one difference, and the path Pat is sent is the same.
// #1506 (DEBT T261 (1)): of a creature not the party's, a player is sent only the steps of a path on ground that player is sent (view-events.js, `moved`), so Pat is told of the walker from where it
// comes into the yard (3,0), and no longer learns that 5,0 and 4,0 are floor of the room. The DM is sent the whole walk.
// The cells a member of the table is sent of a creature's moves.
const walked = (world, who = "Pat", name = "Walker") => world.raw[who].flatMap((m) => m.events ?? []).filter((x) => x.type === "moved" && x.id === byName(world.w, name).id).flatMap((x) => x.path.map(key));
const aCase = (res) => {
  assert.deepEqual(res.hidden.w.where, ["1,1", "3,0"], "the frog ends on 1,1 and the goblin on 3,0");
  assert.deepEqual(res.plain.w.where, ["1,1", "3,0"]);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(walked(world, "Pat", "Held"), ["3,0"], "Pat is sent where the goblin lands in the yard and no cell of the room (a pull's event names only where it ends)");
};
for (const who of ["dead", "nobody"]) test(`a frog the party sees drags a goblin it does not see out of a room, past a creature the DM hid (${who}): as with none there`, () => {
  const res = twin(...drag(who));
  aCase(res);
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
});
test("a frog the party sees drags a goblin it does not see out of a room, past a creature the DM hid (alive): as with none there", () => {
  const res = twinRun(...drag("alive"));
  aCase(res);
  assert.equal(key(byName(res.hidden.w, "Lurker").pos), "3,0", "the hidden case happened: the goblin was pulled onto the creature's cell");
  assert.equal(res.diffs.length, 0, describe(res.diffs));
});
for (const [at, where_] of [["4,0", "in the room"], ["2,0", "in the yard"]]) {
  for (const who of ["dead", "nobody"]) test(`a goblin the party does not know of walks out of a room past a creature ${where_} (${who}): as with none there`, () => {
    const res = twin(...walker(who, at));
    assert.deepEqual(res.hidden.w.where, ["1,0"]);
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  });
  test(`a goblin the party does not know of walks out of a room past a creature ${where_} (alive): as with none there`, () => {
    const res = twinRun(...walker("alive", at));
    assert.deepEqual(res.hidden.w.where, ["1,0"], "the walker ends where it was sent");
    assert.deepEqual(walked(res.hidden), walked(res.plain), "Pat is sent the same path: straight on, not turned aside");
    assert.deepEqual(walked(res.plain), ["3,0", "2,0", "1,0"], "only the steps in the yard: the room's cells 5,0 and 4,0 are not sent");
    for (const world of [res.hidden, res.plain]) assert.deepEqual(walked(world, "dm"), ["5,0", "4,0", "3,0", "2,0", "1,0"], "the DM is sent the whole walk");
    if (at === "4,0") {
      assert.ok(unknown(res.hidden.w.state, byName(res.hidden.w, "Lurker")), "the hidden case happened: the creature in the room is still unknown");
      assert.equal(res.diffs.length, 0, describe(res.diffs));
    } else {
      // The creature the DM hid in the yard is found by the walk's own rule as the walker comes this close: shown, where it stands, as it would be wherever the walker went by.
      assert.ok(!byName(res.hidden.w, "Lurker").hidden, "the rule found it");
      assert.ok(res.diffs.every((d) => d.step === res.diffs[0].step && /revealed/.test(d.hiddenMsg)), describe(res.diffs));
    }
  });
}
