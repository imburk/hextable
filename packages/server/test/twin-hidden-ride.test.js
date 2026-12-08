// #1491 (2), DEBT T238's named case (found by the review of #1489): a rider and a mount that the party both does not know of. `settleRide` (engine/resolve.js) rolls nothing where the party knows of one of the
// two and not of the other (`hiddenMount`, #1486; `hiddenRider`, #1489); where it knows of neither it still rolls the rider's DC 10 Dexterity save to stay on (SRD "Falling Off") when the mount is knocked Prone.
// Players are sent nothing of it, but the d20 is drawn from the table's seed, so every roll after it differs from the same table with no rider there: the class of T238 (a roll players are not sent moves the
// table's dice), which waits on the ruling on the dice stream. Nothing was changed.
// The twin: a wolf the DM hid (Mount, in both worlds) stands at 4,0, put in once the fight is on, so it is not in it; the DM knocks it Prone with his own tool (`condition`), which rolls nothing of its own. What
// differs is its rider, a goblin the DM hid: alive on it, dead where it stands (riding nothing), or gone (the plain world burns its id, DEBT T11). Through the DM's tool Pat is sent the same bytes in every case.
// With the rolls after it that Pat is sent (a check of the cleric), the rider alive is the `todo`: the first of them is the first difference.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const pass = { by: "dm", allowError: true, act: (w) => (w.state.encounter ? { type: "endTurn", actor: current(w.state) } : { type: "check", actor: "cleric", skill: "athletics" }) };

const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: -6, r: -2 }], ["wizard", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
};
// The mount the DM hid, in both worlds, and (the hidden world) its rider. The rider's Dexterity save cannot succeed: by the rules it falls off.
const mount = (w) => {
  w.must({ type: "spawn", monster: "wolf", at: AWAY, name: "Mount", hidden: true });
  const m = byName(w, "Mount");
  Object.assign(m, { pos: { q: 4, r: 0, z: 0 }, side: "foe", hp: 500, maxHp: 500 });
  assert.ok(unknown(w.state, m) && !w.state.encounter?.order.some((x) => x.id === m.id), "the party does not know of the mount, and it is not in the fight");
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  return m;
};
const rider = (who) => (w) => {
  const s = w.state, m = mount(w), g = byName(w, "Lurker");
  Object.assign(g, { pos: { ...m.pos }, side: "foe", hp: 500, maxHp: 500, saveBonus: { dex: -40 } });
  if (who === "dead") { g.hp = 0; g.dead = true; }
  if (who === "nobody") delete s.entities[g.id];
  else {
    assert.ok(unknown(s, g) && !s.encounter?.order.some((x) => x.id === g.id), "the party does not know of the rider, and it is not in the fight");
    if (who === "alive") { g.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = g.id; }
  }
};
const none = (w) => { mount(w); delete w.state.entities[byName(w, "Lurker").id]; };

const script = (who, after) => [{
  players: ["Pat"],
  setup: field,
  steps: [
    check,
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
    (w) => { w.dmBefore = events(w, "dm").length; w.rider = byName(w, "Lurker"); w.rode = !!w.rider && w.rider.riding?.on === byName(w, "Mount").id; },
    { by: "dm", act: (w) => ({ type: "condition", actor: byName(w, "Mount").id, condition: "prone" }) },
    (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.prone = !!byName(w, "Mount").cond.prone; w.hid = unknown(w.state, byName(w, "Mount")) && (!w.rider || unknown(w.state, w.rider)); },
    ...(after ? [pass, pass, pass, pass, check] : []),
  ],
}, { hide: rider(who), plain: none, at: 2 }];
// The hidden case happened: the mount the DM hid was knocked Prone in both worlds, the party knows of neither creature after it, Pat is told of neither, and with the rider alive on it the save to stay on
// was rolled unseen (the DM's stream has it, and the fall).
function happened(who, res) {
  const hidden = res.hidden, plain = res.plain;
  for (const name of ["Lurker", "Mount"]) assert.ok(!JSON.stringify(hidden.raw.Pat).includes(name), `Pat is told nothing of ${name}`);
  assert.equal(hidden.w.prone, true, "the mount is Prone");
  assert.equal(plain.w.prone, true);
  assert.equal(hidden.w.hid, true, "the party knows of neither after it");
  assert.equal(hidden.w.rode, who === "alive", "the rider was on the mount");
  const saved = (w) => w.dm.filter((e) => e.type === "save" && e.against === "Falling Off");
  assert.deepEqual(saved(plain.w), []);
  if (who === "alive") {
    assert.equal(saved(hidden.w).length, 1, "the save to stay on is rolled for a rider nobody at the table sees");
    assert.equal(saved(hidden.w)[0].id, hidden.w.rider.id);
    assert.ok(hidden.w.dm.some((e) => e.type === "dismounted" && e.id === hidden.w.rider.id), "and it falls off");
  } else assert.deepEqual(saved(hidden.w), []);
}

for (const who of WHO) {
  test(`the DM knocks a mount he hid Prone with a rider he hid on it (${who}), as with no rider there, through the DM's tool`, () => happened(who, twin(...script(who, false))));
  // DEBT T238: the rider's save is drawn from the table's seed, so the next roll Pat is sent differs.
  test(`the DM knocks a mount he hid Prone with a rider he hid on it (${who}), as with no rider there, and the rolls after it`, { todo: who === "alive" ? "DEBT T238: a roll players are not sent draws from the table's seed" : false }, () => happened(who, twin(...script(who, true))));
}
