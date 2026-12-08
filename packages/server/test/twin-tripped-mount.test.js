// #1489 (DEBT T255 (1)): a mount the party sees, knocked Prone by Pat's own Shove, that carries a rider the DM hid. By the rules the rider makes the DC 10 Dexterity save to stay on (SRD "Falling Off"); the engine
// (`settleRide`) rolled it for a creature players cannot see, which moved the table's dice and, on a failure, put the rider off beside the mount: so every roll after it differed from the same table with nobody there.
// Now nothing is rolled, the rider stays on and the DM alone is told (engine/resolve.js `settleRide`, `hiddenRider`, `riderNote`), as #1487's push does.
// The twin plays the Shove through the table server with the rider alive (riding the wolf), dead (lying where it was, riding nothing) and gone (put in once the fight is on, so it is not in it; the plain world burns
// its id, DEBT T11), then four turns ended by the DM and Pat's check, so that the dice after it are compared. It asserts that the hidden case happened (the wolf was knocked Prone with the rider on it, and by the rules
// the rider would have failed the save), that no save to stay on was rolled, and the DM's note only with the rider alive. The `alive` twin fails with the guard out (the save is rolled); `dead` and `nobody` pass then too.
// The rules tests are packages/rules/test/tripped-mount-hidden.test.js.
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
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };

// An open field: Pat's fighter at 3,0 beside a wolf the party sees (Seen, a foe at 4,0) that cannot make the save against the Shove; the rest of the party far off.
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: 3, r: 0 }], ["wizard", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  w.must({ type: "spawn", monster: "wolf", at: { q: 4, r: 0 }, name: "Seen" });
  const m = byName(w, "Seen");
  Object.assign(m, { hp: 500, maxHp: 500, side: "foe", saveBonus: { str: -40, dex: -40 } });
};
// The rider the DM hid: a goblin at 4,0 on the wolf (alive), lying there (dead), or nobody.
const rider = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const g = byName(w, "Lurker"), m = byName(w, "Seen");
  Object.assign(g, { pos: { ...m.pos }, side: "foe", hp: 500, maxHp: 500, saveBonus: { dex: -40 } });
  if (who === "dead") { g.hp = 0; g.dead = true; }
  if (who === "nobody") delete s.entities[g.id];
  else {
    assert.ok(unknown(s, g) && !unknown(s, m) && !s.encounter?.order.some((x) => x.id === g.id), "the party knows of the mount, not of the rider, and the rider is not in the fight");
    if (who === "alive") { g.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = g.id; }
  }
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

for (const who of WHO) test(`Pat's fighter shoves a wolf the party sees Prone with a rider the DM hid on it (${who}), as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: field,
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      turnOf("fighter"),
      (w) => { w.dmBefore = events(w, "dm").length; },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "prone", target: byName(w, "Seen").id }) },
      (w) => { w.dm = events(w, "dm").slice(w.dmBefore); w.at = { ...byName(w, "Seen").pos }; w.prone = !!byName(w, "Seen").cond.prone; w.rider = byName(w, "Lurker"); w.ride = !!w.rider && w.rider.riding?.on === byName(w, "Seen").id; },
      pass, pass, pass, pass, check,
    ],
  }, { hide: rider(who), plain: burn, at: 2 });
  const hidden = res.hidden, plain = res.plain;
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the rider");
  // The hidden case happened: the wolf was knocked Prone where it stands, as with nobody there, with the rider on it where there is one (its Dexterity save cannot succeed: by the rules it falls off).
  assert.deepEqual(hidden.w.at, { q: 4, r: 0, z: 0 });
  assert.deepEqual(hidden.w.at, plain.w.at);
  assert.equal(hidden.w.prone, true, "the wolf is Prone");
  assert.equal(plain.w.prone, true);
  assert.equal(hidden.w.ride, who === "alive", "the rider is on the wolf");
  if (who === "alive") { assert.deepEqual(hidden.w.rider.pos, hidden.w.at, "it stays on"); assert.ok(!hidden.w.rider.cond.prone, "not Prone"); }
  // No save to stay on is rolled; the DM alone is told, with the rider alive.
  assert.equal(hidden.w.dm.some((e) => e.type === "save" && e.against === "Falling Off"), false, "no save to stay on");
  const told = hidden.w.dm.filter((e) => e.type === "manual").map((e) => e.text);
  assert.equal(plain.w.dm.some((e) => e.type === "manual"), false, "nothing to tell with nobody there");
  if (who === "alive") {
    assert.equal(told.length, 1, JSON.stringify(told));
    assert.match(told[0], /^Seen is knocked Prone while Lurker rides Seen, and the party does not know of Lurker: by the rules Lurker makes a DC 10 Dexterity saving throw or falls off/);
  } else assert.deepEqual(told, []);
});
