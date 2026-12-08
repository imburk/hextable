// #1516 (DEBT T218 (4)): a rider the party knows of that falls off its flying mount, Prone, level with a loft in a room not revealed (`engine/resolve.js` `putOff`, and from it `drop`). Since #1513 (DEBT T210)
// a rider that cannot itself fly is known there too (it is held up by a mount that flies, as the state says), so the case #1455 could not reach with a twin is reachable: the twin is tried here.
// The hidden thing is the loft, with a creature the party does not know of on it (alive, dead) or nobody; the plain world has no loft and burns the creature's id (DEBT T11). `Jock` is a goblin, a foe the party
// sees, riding `Eagle`, a Giant Eagle that flies level with the loft, beside the creature on it. Jock cannot make the DC 10 Dexterity save of "Falling Off".
// What the twin found:
//  - The mount knocked Prone: the same bytes. The pair comes down together to the floor players are sent (the gravity pass, `comeDown`), and the rider then falls off beside its mount on the ground. These
//    six fail with `comeDown`'s `through` out (the guard of #1452).
//  - The rider knocked Prone: DEBT T268, accepted by the lead's ruling (V082, as T252's; #1517 adds the DM's note). With no loft there is nothing within 5 feet to land on, so the rider comes off where
//    it is and falls (`drop`). With the loft `putOff` reads the real map: the mount stands on the loft, a space beside it on the loft is free, and the rider is set down there, Prone, on a floor players are
//    not sent (it cannot fall through a floor). It is then a creature the party does not know of, unseen as any creature on such a floor is, so the players are sent nothing of the action at all (not the
//    condition, the save, the dismount or a fall) and the rider is gone from their view. The DM alone is told, naming the rider and where it was set down (`world.js` `floorNote`, with `known`). Six `todo`
//    twins naming T268 as the record of the difference, and a test that holds it and the note.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun } from "./twin.js";

const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };
const WHO = ["alive", "dead", "nobody"];
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
// An open field, the ground under the loft's cells revealed, the party Pat's and well away.
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["5,0", "6,0", "4,0", "3,0", "5,1", "4,1", "5,-1", "6,-1", "4,-1", "3,1"], revealed: true });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 5, 5], ["rogue", -4, 4], ["cleric", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].owner = w.ids.Pat, s.entities[id].ownerName = "Pat";
};
// The pair, level with the loft (`lz` feet up over 4,0, a cell of the loft): a Giant Eagle and on it a goblin that cannot fly and cannot make the save to stay on.
const pair = (lz) => (w) => {
  w.must({ type: "spawn", monster: "giant-eagle", at: { q: 2, r: -3 }, name: "Eagle" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: -5 }, name: "Jock" });
  const eagle = byName(w, "Eagle"), rider = byName(w, "Jock");
  eagle.pos = { q: 4, r: 0, z: lz };
  Object.assign(rider, { pos: { q: 4, r: 0, z: lz }, hp: 500, maxHp: 500, saveBonus: { dex: -40 } });
  Object.assign(eagle, { hp: 500, maxHp: 500 });
  rider.riding = { on: eagle.id, controlled: false, size: eagle.size };
  eagle.rider = rider.id;
};
// The hidden world: a loft `lz` feet up over 5,0 and its neighbours, in a room not revealed, and on it at 5,0 a creature the party does not know of, or nobody.
const loftWith = (who, lz) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of around(5, 0)) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: lz, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker");
  foe.pos = { q: 5, r: 0, z: lz };
  delete foe.hidden;      // the room not revealed is what hides it
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
  else assert.ok(unknown(s, foe), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
// The pair is known to the party before the fall, in both worlds (#1513: the rider is held up by its mount).
const known = (w) => {
  const s = w.state, rider = byName(w, "Jock"), eagle = byName(w, "Eagle");
  assert.ok(!unknown(s, rider) && !unknown(s, eagle) && rider.riding?.on === eagle.id, "the party knows of the rider and of its mount, level with the loft");
};
const knock = (name) => ({ by: "dm", act: (w) => ({ type: "condition", actor: byName(w, name).id, condition: "prone", on: true }) });
const loftThere = (res, who, lz) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  const foe = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(foe, undefined);
  else assert.ok(foe && foe.pos.z === lz && unknown(s, foe), "the creature is on the loft, unknown");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("has not made out"), "Pat is told nothing of the level");
};
// The rider came off, Prone, having failed the save, and is on the ground in both worlds, known, after a fall of `lz` feet that Pat was sent.
const happened = (res, who, lz) => {
  loftThere(res, who, lz);
  const a = byName(res.hidden.w, "Jock"), b = byName(res.plain.w, "Jock");
  assert.equal(a.id, b.id, "the same creature in both worlds");
  for (const world of [res.hidden, res.plain]) {
    const rider = byName(world.w, "Jock");
    assert.ok(events(world, "dm").some((e) => e.type === "save" && e.against === "Falling Off" && e.id === rider.id && e.success === false), "the rider failed the save to stay on");
    assert.ok(events(world, "dm").some((e) => e.type === "dismounted" && e.id === rider.id && e.fell === true), "and came off its mount");
    assert.equal(rider.riding, undefined, "it rides no more");
    assert.ok(rider.cond.prone, "it is Prone");
    assert.equal(rider.pos.z, 0, "on the ground");
    assert.ok(!unknown(world.w.state, rider), "and the party still knows of it");
    assert.ok(events(world, "Pat").some((e) => e.type === "dismounted" && e.id === rider.id), "Pat was sent the rider coming off");
    assert.ok(events(world, "Pat").some((e) => e.type === "fell" && e.id === rider.id && e.feet === lz), `and its fall of ${lz} feet`);
    assert.equal(events(world, "Pat").filter((e) => e.type === "check").length, 2, "and a roll before the fall and one after it");
  }
  assert.deepEqual(a.pos, b.pos, "the rider is where it is with no loft");
  assert.deepEqual(res.hidden.w.state.rng, res.plain.w.state.rng, "the same dice in both worlds");
};
const scenario = (lz, whom) => ({
  players: ["Pat"],
  setup(w) { field(w); pair(lz)(w); w.putIn(); },
  steps: [known, check, knock(whom), check],
});

// The mount knocked Prone: the pair comes down together, and the rider falls off on the ground.
for (const who of WHO) for (const lz of [8, 30]) test(`a rider the party knows of whose flying mount is knocked Prone level with a loft ${lz} feet up and not revealed (${who} on it) comes down and falls off as over bare ground`, () => {
  const res = twin(scenario(lz, "Eagle"), { hide: loftWith(who, lz), plain: burn });
  happened(res, who, lz);
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("has not made out"), "the DM is told of the level");
  assert.ok(!JSON.stringify(res.plain.raw.dm).includes("has not made out"));
});

// The rider knocked Prone: T218 (4)'s own case (DEBT T268). The difference is accepted by the lead's ruling; the `todo` twins are its record.
const T268 = "T268: the difference is accepted by the lead's ruling (V082, as T252's): with the loft `putOff` sets the rider down on it, Prone, beside its mount (the real map: the mount stands on the loft, and a creature cannot fall through a floor), where it is unseen to the players as any creature on such a floor is, and they are sent nothing of the action; with no loft it comes off where it is and falls (`drop`). The DM alone is told (world.js `floorNote`, #1517); the test below holds the difference and the note";
for (const who of WHO) for (const lz of [8, 30]) test(`a rider the party knows of that is knocked Prone and falls off its flying mount level with a loft ${lz} feet up and not revealed (${who} on it) falls as over bare ground`, { todo: T268 }, () => {
  const res = twin(scenario(lz, "Jock"), { hide: loftWith(who, lz), plain: burn });
  happened(res, who, lz);
});
// The difference the ruling accepts, so that a change to it is seen: the knock is the first thing Pat is sent differently; with the loft the rider is on it, unknown, and Pat was sent no event of the action,
// where with no loft Pat is sent the rider coming off and its fall. At 30 feet the fall's dice are drawn in the plain world alone. The DM alone is told, once, naming the rider and where it was set down (#1517).
const NOTE = /^Jock, which the party saw, fell off Eagle and was set down, Prone, at (-?\d+),(-?\d+) on a floor the party has not made out \(Loft, (\d+) feet up\)\. The engine put it where the real map has it, so standing there it is unseen to the players, as any creature on a floor they are not sent is, and they are sent nothing more of it; the DM settles what they are told of it\.$/;
for (const who of WHO) for (const lz of [8, 30]) test(`T268, accepted by the ruling: a rider knocked Prone on a flying mount level with a loft ${lz} feet up and not revealed (${who} on it) is set down on the loft, the players are sent no more of it, and the DM alone is told`, () => {
  const res = twinRun(scenario(lz, "Jock"), { hide: loftWith(who, lz), plain: burn });
  loftThere(res, who, lz);
  assert.ok(res.diffs.length > 0, "the leak is there (if this fails it has been closed: take the `todo` off the twins over this test and strike T268)");
  assert.equal(res.diffs[0].who, "Pat");
  assert.match(res.diffs[0].step, /"condition":"prone"/, "the knock is the first thing sent differently");
  const a = byName(res.hidden.w, "Jock"), b = byName(res.plain.w, "Jock"), eagle = byName(res.hidden.w, "Eagle");
  for (const world of [res.hidden, res.plain]) {
    assert.ok(events(world, "dm").some((e) => e.type === "dismounted" && e.id === a.id && e.fell === true), "the rider came off its mount in both worlds");
    assert.deepEqual(byName(world.w, "Eagle").pos, { q: 4, r: 0, z: lz }, "and its mount flies on where it was");
  }
  assert.ok(a.pos.z === lz && a.cond.prone && !a.riding && (a.pos.q !== eagle.pos.q || a.pos.r !== eagle.pos.r), "with the loft it lies on it, beside its mount");
  assert.ok(unknown(res.hidden.w.state, a), "and the party knows of it no more");
  assert.equal(events(res.hidden, "dm").some((e) => e.type === "fell"), false, "nothing fell");
  assert.equal(events(res.hidden, "Pat").some((e) => e.id === a.id && ["cond", "save", "dismounted", "fell"].includes(e.type)), false, "Pat was sent no event of the action");
  assert.ok(b.pos.z === 0 && !unknown(res.plain.w.state, b), "with no loft it is on the ground, known");
  assert.ok(events(res.plain, "Pat").some((e) => e.type === "fell" && e.id === b.id && e.feet === lz), `and Pat was sent its fall of ${lz} feet`);
  assert.equal(JSON.stringify(res.hidden.w.state.rng) === JSON.stringify(res.plain.w.state.rng), lz < 10, "a fall of 10 feet or more draws dice in the plain world alone");
  // The DM's word (#1517): one note in the hidden world, for the DM alone, naming the rider and the cell and floor it was set down on; none in the plain world; Pat is told nothing of it.
  const told = events(res.hidden, "dm").filter((e) => e.type === "manual" && NOTE.test(e.text));
  assert.equal(told.length, 1, "the DM is told once");
  assert.deepEqual({ ...told[0], text: null }, { type: "manual", actor: a.id, name: "Jock", partial: true, text: null });
  const [, q, r, z] = told[0].text.match(NOTE);
  assert.deepEqual([+q, +r, +z], [a.pos.q, a.pos.r, lz], "where it was set down");
  assert.equal(events(res.plain, "dm").some((e) => e.type === "manual" && /which the party saw/.test(e.text)), false, "with no loft there is nothing to tell");
  for (const world of [res.hidden, res.plain]) assert.equal(JSON.stringify(world.raw.Pat).includes("which the party saw"), false, "Pat is told nothing of it");
});
