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
import { CONTENT } from "../../rules/src/content/index.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun } from "./twin.js";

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

// ---------- a creature the party does not know of that sets a plate off (DEBT T274, not fixed here) ----------
// The Fire-Casting Statue's plate at 0,0 is spotted (the party sees it) and Pat's creatures are off it and out of its Cone. Lurker, which the party does not know of, stands on the plate and is in the fight's order (put there by
// the test: the DM's own hiding keeps a creature out of the order, and a monster's walk avoids a plate, so a step onto it by its own move cannot be played). At the start of its turn the trap goes off for it, and the
// reset at the next turn puts the plate back. Nothing about the creature is sent, but the plate going `pressed` and then `found` are `object` events of a thing the party sees, which a world with nobody there does not
// send (the step-on version of this was there before #1523). Fixing it is a ruling about what an unseen creature may change in view (the same family as T253, T265, T266), so it is a todo with its number; `dead` and
// `nobody` pass and guard the rest.
const onPlate = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 0, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else {
    assert.ok(unknown(s, o), "the party does not know of it");
    if (who === "alive") s.encounter.order.push({ id: o.id, init: 1, dex: 10 });
  }
};
for (const who of WHO) test(`a creature the party does not know of that starts its turn on a plate they see (${who}) sends players the same as with none there`, who === "alive" ? { todo: "DEBT T274: the plate's `object` events (pressed, then found at the reset) are sent for a creature the party does not know of" } : {}, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      w.state.entities.fighter.pos = { q: -4, r: 4, z: 0 };                // off the plate, out of the Cone
      w.state.entities.wizard.pos = { q: 0, r: -4, z: 0 };
      w.must({ type: "setting", key: "unseenTurns", value: "quiet" });      // so the turn of a creature they do not know of is not itself told ("someone took a turn"): what is left is the plate
    },
    steps: [
      check,
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      ...Array.from({ length: 8 }, () => (w) => {      // end the turn of a creature the party knows of, and of any the party does not know of that follows (its turn is the engine's to end: the DM does it at once)
        w.must({ type: "endTurn", actor: current(w.state) });
        for (let i = 0; i < 3 && unknown(w.state, w.state.entities[current(w.state)]); i++) w.must({ type: "endTurn", actor: current(w.state) });
      }),
      check,
    ],
  }, { hide: onPlate(who), plain: burn, at: 2 });
  if (who === "alive") assert.ok(res.hidden.w.state.map.objects[0].fired === undefined && told(res.hidden, /triggered/g) > 0, "the hidden case happened: the plate went off for it");
});

// ---------- a plate that fires a statue by a link (#1530), worked by a creature the party does not know of ----------
// The statue stands at 0,0 in the open and faces 3,0; Pat's wizard stands at 2,0, in its Cone. The plate that fires it lies at -6,0 in a vault the party has not been shown. No creature the party does not know of
// can walk onto a plate that fires something (a monster's way goes round every trap, and the DM's own placing sets nothing off), so the plate here is one that fires when it is let go: it is down, Lurker, which the DM
// hid, stands on it, and its link fires the statue when it comes up (`when: found`, `fires: true`). Lurker steps off. By the rules the statue breathes on the wizard. That would tell the table that something moved
// in a room nobody sees, so a creature the party does not know of fires no link (engine/world.js `firer`): the statue is left as it is and the DM alone is told. Each body asserts its hidden case happened (the
// plate came up behind the creature and the DM was told, alive only); the `alive` one fails with the guard out (`firer` returning the creature: the statue's `triggered` and state, and the wizard's save and damage, are sent).
const vault = (w) => {
  field(w);
  const s = w.state, lv = s.map.levels[0];
  s.map.regions.push({ id: "vault", name: "The vault", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) <= -5), revealed: false });
  s.map.objects.push({ id: "plate", def: "pressure-plate", level: lv.id, at: { q: -6, r: 0 }, state: "pressed", links: [{ object: "statue", when: "found", sets: "pressed", fires: true }] });
  s.entities.fighter.pos = { q: 0, r: 4, z: 0 };                          // off the statue's own plate
  delete s.entities[byName(w, "Foe").id];                                 // no fight here
};
const inVault = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: -6, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
const offPlate = { by: "dm", allowError: true, act: (w) => ({ type: "move", actor: byName(w, "Lurker")?.id ?? "nobody", to: { q: -7, r: 0 } }) };
for (const who of WHO) test(`a creature the party does not know of (${who}) that works a plate wired to a statue they see fires nothing, and Pat is sent the same as with none there`, () => {
  const res = twin({ players: ["Pat"], setup: vault, steps: [check, offPlate, check, { by: "Pat", act: { type: "move", actor: "rogue", to: { q: 0, r: 3 } } }, check] }, { hide: inVault(who), plain: burn, at: 1 });
  const s = res.hidden.w.state, plate = s.map.objects.find((x) => x.id === "plate"), statue = s.map.objects.find((x) => x.id === "statue");
  assert.equal(statue.state, "found", "the statue did not go off");
  assert.equal(s.entities.wizard.hp, 300, "and the wizard in its Cone is unhurt");
  assert.equal(plate.state, who === "alive" ? "found" : "pressed", "the hidden case happened: the plate came up behind the creature, and only behind a living one");
  assert.equal(told(res.hidden, /which the party does not know of, set Pressure plate off/g) > 0, who === "alive", "the DM is told that the statue was left, and only then");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.equal(told(res.plain, /is linked to set/g), 0);
});

// The same wiring with the plate in the open, where the party sees it: its own `object` event (it comes up) is sent for a creature the party does not know of, which is DEBT T274 as it stands (the statue is left by the guard above).
for (const who of WHO) test(`a creature the party does not know of (${who}) that works a wired plate they see sends players the same as with none there`, who === "alive" ? { todo: "DEBT T274: the plate's own `object` event is sent for a creature the party does not know of (the linked statue is left)" } : {}, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { vault(w); w.state.map.regions.length = 0; },
    steps: [check, offPlate, check],
  }, { hide: inVault(who), plain: burn, at: 1 });
  if (who === "alive") assert.equal(res.hidden.w.state.map.objects.find((x) => x.id === "plate").state, "found", "the hidden case happened");
});

// ---------- darts in a Cone: each creature's own count (#1577) ----------
// Poisoned Darts rolls its count of darts for each creature the steps reach, when that creature's damage is rolled (effects.js `rollDamage`), where it used to roll one count before anyone's save. A creature in the Cone that the party
// does not know of is left out (`coneTargets`, as above), so it neither saves nor rolls a count, and the dice of every roll after are the same in every world. The SRD's darts have no path to lay a Cone in, so the trap here
// is the darts' own steps with a 15-foot Cone, put in the pack for the test. Pat's fighter steps onto the plate at 0,0, which faces 3,0; the wizard at 2,0 is in the Cone, and so is Lurker (alive, dead, or never there). Each
// body asserts its hidden case happened (the fighter and the wizard were struck, the DM told of a living creature left out, alive only); the `alive` one fails with the guard out (`coneTargets` keeping a creature the party does not know of).
// A dice `times` is refused in a trigger with an `area` (the linter, trap-darts.test.js), since an area reaches a creature the party does not know of, and its count would be drawn on the one stream of dice.
function withFan(run) {
  const def = structuredClone(CONTENT.objects["poisoned-darts"]);
  def.id = "test-dart-fan";
  def.triggers[0] = { ...def.triggers[0], cone: 15, effects: def.triggers[0].effects.filter((x) => !x.manual) };
  CONTENT.objects[def.id] = def;
  try { return run(); } finally { delete CONTENT.objects[def.id]; }
}
for (const who of WHO) test(`darts' Cone with a creature the party does not know of in it (${who}): no count is rolled for it, and everything Pat is sent is the same as with none there`, () => withFan(() => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      const s = w.state;
      delete s.entities[byName(w, "Foe").id];
      s.map.objects = [{ id: "fan", def: "test-dart-fan", level: s.map.levels[0].id, at: { q: 0, r: 0 }, state: "found", dc: { save: 40 }, aim: { q: 3, r: 0 } }];
      s.entities.fighter.pos = { q: -1, r: 0, z: 0 };
    },
    steps: [check, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0 } } }, check],
  }, { hide: lurker(who), plain: burn, at: 1 });
  const s = res.hidden.w.state, o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && (who === "dead" ? o.dead : o.hp === o.maxHp) && unknown(s, o), "the creature is where it was put, untouched and unknown");
  const saved = events(res.hidden, "Pat").filter((e) => e.type === "save").map((e) => e.id).sort();
  assert.deepEqual(saved, ["fighter", "wizard"], "the hidden case happened: the darts flew, and the two the party knows of each rolled a save");
  assert.equal(events(res.hidden, "Pat").filter((e) => e.type === "damage").length, 2, "each was struck, by a count of its own");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  assert.equal(told(res.hidden, /the engine left it out/g) > 0, who === "alive", "the DM is told of a living creature in the Cone, and only of that");
}));

// ---------- a creature the party does not know of that works the Poisoned Needle they see (#1577) ----------
// The needle at 0,0 is found (the party sees it). Lurker, which the party does not know of and the DM works, stands beside it and tries to disarm it: a failed check now sets the needle off, so its save, its damage and
// the Poisoned condition are rolled on the one stream of dice, and the needle changes state in a room the party sees. Both are what a creature the party does not know of must not change (DEBT T272 (5), T274: the `object`
// event of a thing the party sees is sent whoever worked it, and the dice are one stream), so `alive` is a todo with those numbers (it was so before #1577: the failed-disarm check's dice already differed on main, the same family; the failure branch adds a save and damage); `dead` and `nobody` pass and guard the rest. The check fails on every seed here (DC 15 is
// raised to 40 on the placed object), so the failed branch is what is played.
const needle = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 1, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
for (const who of WHO) test(`a creature the party does not know of (${who}) that fails to disarm a needle they see sends players the same as with none there`, who === "alive" ? { todo: "DEBT T272 (5), T274: the needle's `object` event, and the dice of the creature's save and damage, are sent or drawn for a creature the party does not know of" } : {}, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      const s = w.state;
      delete s.entities[byName(w, "Foe").id];
      s.map.objects = [{ id: "n", def: "poisoned-needle", level: s.map.levels[0].id, at: { q: 0, r: 0 }, state: "found", dc: { disarm: 40 } }];
    },
    steps: [check, { by: "dm", allowError: true, act: (w) => ({ type: "use", actor: byName(w, "Lurker")?.id ?? "nobody", object: "n", verb: "disarm" }) }, check],
  }, { hide: needle(who), plain: burn, at: 1 });
  if (who === "alive") assert.equal(res.hidden.w.state.map.objects[0].state, "sprung", "the hidden case happened: its failed check set the needle off");
});

// ---------- a creature the party does not know of that picks a lock with a needle in it, which the party sees (#1585) ----------
// The chest at 1,-1 is locked, and the needle at 3,0 (found: the party sees both) is linked to it: `uses: ["pick"]`. Lurker, which the party does not know of and the DM works, stands beside the chest and picks the lock (DC 1).
// By the rules the needle springs on it; the engine fires no link for a creature the party does not know of (engine/world.js `firer`: the needle's save, damage and Poisoned condition would be rolled on the one stream of dice, and its
// `triggered` and `object` events are sent), and tells the DM alone. So the needle must not change between worlds. What a pick already sends is the family of T272 (5), T274: the chest's own `object` event (it is a thing the party
// sees, sent whoever worked it) and the check's dice are on the one stream, so `alive` is a todo with those, under the new id T326; `dead` and `nobody` pass and guard the rest. The body asserts the needle was left alone
// (what this change owns) before the twin's verdict is read.
const lockWith = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 1, r: 0, z: 0 };
  o.gear = ["Thieves' Tools"];
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
for (const who of WHO) test(`a creature the party does not know of (${who}) that picks a lock with a needle in it sends players the same as with none there`, who === "alive" ? { todo: "DEBT T326: the chest's `object` event, and the dice of the creature's check, are sent or drawn for a creature the party does not know of (T272 (5), T274); the needle is left alone" } : {}, () => {
  const res = twinRun({
    players: ["Pat"],
    setup(w) {
      field(w);
      const s = w.state;
      delete s.entities[byName(w, "Foe").id];
      const level = s.map.levels[0].id;
      s.map.objects = [
        { id: "c", def: "chest", level, at: { q: 1, r: -1 }, state: "locked", key: "k", dc: { pick: 1 }, links: [{ object: "n", when: "closed", sets: "sprung", fires: true, uses: ["pick"] }] },
        { id: "n", def: "poisoned-needle", level, at: { q: 3, r: 0 }, state: "found" },
      ];
    },
    steps: [check, { by: "dm", allowError: true, act: (w) => ({ type: "use", actor: byName(w, "Lurker")?.id ?? "nobody", object: "c", verb: "pick" }) }, check],
  }, { hide: lockWith(who), plain: burn, at: 1 });
  // What this change owns is asserted before the twin's verdict, so the todo still guards it: the needle is left alone, the DM is told, and no dice are drawn for it.
  const n = res.hidden.w.state.map.objects.find((o) => o.id === "n");
  assert.equal(n.state, "found", "the needle was left alone");
  if (who === "alive") {
    assert.equal(res.hidden.w.state.map.objects.find((o) => o.id === "c").state, "closed", "the hidden case happened: the creature picked the lock");
    assert.ok(told(res.hidden, /which the party does not know of, worked Chest/) > 0, "the DM is told the needle was left");
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes('"triggered"'), "and nothing went off for the table");
  }
  assert.deepEqual(res.diffs, [], "Pat was sent the same in both worlds");
});

// ---------- a glyph nobody has found (#1665: the statue's second find) ----------
// The Fire-Casting Statue's plate at 0,0 is found (the party sees it as `found`), its glyph is not. Lurker, which the party does not know of, stands beside the plate and Searches for the glyph, tries to read it and to
// deface it; Pat's fighter, 10 feet off, searches twice (the glyph is looked for within 5 feet, so Pat finds nothing, in both worlds). A creature the party does not know of rolls nothing for its Search (the DM alone is told
// what lay within its reach, the glyph and its DC with it) and has no glyph to read or deface (the use is refused, to the DM), so the dice Pat rolls, the state of the plate and everything Pat is sent are the same as with no
// one there. Each body asserts its hidden case happened (alive: the DM was told, the glyph still unfound) and that nothing of a second stage ever reaches Pat. The alive case fails with the guard of the Search out
// (engine/features.js `search`: `unknown`).
const searcher = (w) => ({ type: "search", actor: byName(w, "Lurker")?.id ?? "nobody" });
const reader = (verb) => (w) => ({ type: "use", actor: byName(w, "Lurker")?.id ?? "nobody", object: "statue", verb });
const beside = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 1, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
for (const who of WHO) test(`a creature the party does not know of (${who}) that searches for, reads and defaces a glyph nobody has found sends Pat the same as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      w.state.map.objects[0].dc = { find: 1 };
      w.state.entities.fighter.pos = { q: -2, r: 0, z: 0 };
      w.state.entities.wizard.pos = { q: 0, r: -4, z: 0 };
      w.state.entities.rogue.pos = { q: 3, r: 3, z: 0 };
    },
    steps: [
      { by: "dm", allowError: true, act: searcher },
      { by: "Pat", act: { type: "search", actor: "fighter" } },
      { by: "dm", allowError: true, act: reader("read") },
      { by: "dm", allowError: true, act: reader("deface") },
      { by: "Pat", act: { type: "search", actor: "fighter" } },
      { by: "dm", allowError: true, act: searcher },
      check,
    ],
  }, { hide: beside(who), plain: burn, at: 0 });
  const s = res.hidden.w.state;
  assert.equal(s.map.objects[0].state, "found", "the glyph is still unfound");
  assert.ok(events(res.hidden, "Pat").filter((e) => e.type === "check" && e.search).every((e) => e.found === 0), "Pat's searches found nothing: the glyph is out of reach");
  const text = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/traced|glyph|"deface"|Lurker/.test(text), "Pat is sent nothing of a second stage, nor of the creature");
  if (who === "alive") {
    assert.ok(unknown(s, byName(res.hidden.w, "Lurker")), "the creature is where it was put and still unknown");
    assert.ok(told(res.hidden, /does not know of, takes the Search action/g) >= 2 && told(res.hidden, /Fire-Casting Statue \(DC 10\)/g) >= 2, "the hidden case happened: the DM was told what lay within its reach");
  }
  assert.equal(told(res.plain, /does not know of, takes the Search action/g), 0);
});
