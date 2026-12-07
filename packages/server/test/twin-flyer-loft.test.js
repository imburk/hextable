// #1448 (DEBT T207, found by #1445's shell twin): a foe in the air over a loft in a room not revealed was not sent at all (space.js `concealed` read the surface under it, which is the loft), where with no loft
// it is sent: the loft's existence was told by a creature's absence. Now a creature in the air is judged by the level under it on the tiles players are sent (`unseenCreature`), so it is sent as it is
// over the ground; one standing on the loft stays concealed. The hidden thing is the loft, with a creature the party does not know of on it (alive, dead) or nobody; the plain world has no loft and burns
// the creature's id (DEBT T11). `Wing` is a foe the party sees, flying over the loft at 10 and then 30 feet; every body here fails with `concealed` reading `unseenAt` again, at the step its name says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../../rules/src/content/index.js";
import { lintPack } from "../../rules/src/content/schema.js";
import { spellProfile } from "../../rules/src/effects.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };      // outside any arena
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["5,0", "6,0", "4,0", "3,0", "5,1", "4,1"], revealed: true });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 5, 5], ["rogue", -4, 4], ["cleric", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].owner = w.ids.Pat, s.entities[id].ownerName = "Pat";
};
// A foe the party sees, in the air at `z` over 5,0 (or `q`,`r`).
const wing = (z, q = 5, r = 0) => (w) => {
  w.must({ type: "spawn", monster: "animated-flying-sword", at: { q, r }, name: "Wing" });
  byName(w, "Wing").pos = { q, r, z };
};
// The hidden world: a loft 8 feet up over 5,0 and its neighbours, in a room not revealed, and on it at 5,0 a creature the party does not know of (`who`: "alive", "dead") or nobody.
// `who` may also be "prone flyer" or "dead flyer" (#1452): a flying sword lying on the loft, Prone or dead, which the room hides as it hides the goblin (one that could fly there would be told, #1448).
// `lz`: how high the loft is (#1455: 30 feet, where a fall from its height draws dice).
const loftWith = (who, lz = 8) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of around(5, 0)) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: lz, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  const flyer = who.endsWith("flyer");
  w.must({ type: "spawn", monster: flyer ? "animated-flying-sword" : "goblin-warrior", at: FAR, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker");
  foe.pos = { q: 5, r: 0, z: lz };
  delete foe.hidden;      // the room not revealed is what hides it
  if (flyer) delete foe.hover;
  if (who === "prone flyer") foe.cond.prone = {};
  if (who.startsWith("dead")) { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
  else assert.ok(unknown(s, foe), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const WHO = ["alive", "dead", "nobody"];
const happened = (res, who, lz = 8) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  const foe = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(foe, undefined);
  else assert.ok(foe && foe.pos.z === lz && (who.startsWith("dead") ? foe.dead : foe.hp === foe.maxHp) && unknown(s, foe), "the creature is on the loft, untouched and unknown");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("has not made out"), "Pat is told nothing of the level");
};

for (const who of WHO) test(`a foe flying over a loft not revealed (${who} on it), at 10 and at 30 feet over it, is sent the same as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18)(w); w.putIn(); },
    steps: [
      check,
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 5, r: 0, z: 38 } }, allowError: true },
      check,
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 6, r: 0, z: 18 } }, allowError: true },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
  const wingId = byName(res.hidden.w, "Wing").id;
  assert.equal(byName(res.plain.w, "Wing").id, wingId, "the same creature in both worlds");
  for (const world of [res.hidden, res.plain]) assert.ok(JSON.stringify(world.raw.Pat).includes(`"${wingId}"`), "Pat is sent the flyer in both worlds");
});

// A flyer level with the loft (z 8, beside the creature on it): in the air there, as with no loft, so it is sent; the creature on the loft is not.
for (const who of WHO) test(`a foe flying level with a loft not revealed (${who} on it) is sent the same as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18)(w); w.putIn(); },
    steps: [
      check,
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 4, r: 0, z: 8 } }, allowError: true },
      check,
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 6, r: 0, z: 8 } }, allowError: true },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
  const wingId = byName(res.hidden.w, "Wing").id;
  assert.equal(byName(res.hidden.w, "Wing").pos.z, 8, "the flyer is level with the loft");
  for (const world of [res.hidden, res.plain]) assert.ok(JSON.stringify(world.raw.Pat).includes(`"${wingId}"`), "Pat is sent the flyer in both worlds");
});

// The foe on the loft walks about it, and the flyer passes over it: what is sent of the one standing on the loft is nothing, whoever stands there, and the flyer is sent over every cell.
for (const who of ["alive", "dead", "nobody"]) test(`a foe standing on a loft not revealed (${who} on it) stays concealed while a foe flies over it`, () => {
  const lurker = (to) => (w) => ({ type: "place", actor: byName(w, "Lurker")?.id ?? "none", to });
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18)(w); w.putIn(); },
    steps: [
      check,
      { by: "dm", act: lurker({ q: 6, r: 0, z: 8 }), allowError: true },
      check,
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 6, r: 0, z: 18 } }, allowError: true },
      check,
      { by: "dm", act: lurker({ q: 4, r: 0, z: 8 }), allowError: true },
      { by: "dm", act: { type: "place", actor: "m11", to: { q: 4, r: 0, z: 18 } }, allowError: true },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who === "alive" || who === "dead" ? who : "nobody");
  assert.ok(JSON.stringify(res.hidden.raw.Pat).includes(`"${byName(res.hidden.w, "Wing").id}"`), "the flyer is sent");
  if (who !== "nobody") assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes(byName(res.hidden.w, "Lurker").id), "the creature on the loft is not");
});

// #1449 (DEBT T209): the engine's readers of a foe's own position ask what `concealed` asks of it (`unseenCreature`), so a foe the players are sent flying over, or level with, a loft not revealed is in
// what they judge as it is over bare ground: who is in a fight that begins (`startEncounter`), the foe a walker stops short of (`autoEngage`), and the foe a party member brought up to a fight is placed
// away from (`catchUp`, `bringIn`). Each body below fails with its caller reading `unseenAt` of the position again: the flyer is then out of the order of initiative, the walker walks on, or the one brought
// up lands on another cell, in the hidden world alone. The creature standing on the loft stays out of all of it.
const inOrder = (w, name) => !!w.state.encounter?.order.some((o) => o.id === byName(w, name)?.id);
const fought = (res, who) => {
  happened(res, who);
  for (const world of [res.hidden, res.plain]) assert.ok(inOrder(world.w, "Wing"), "the flyer is in the fight in both worlds");
  assert.ok(!inOrder(res.hidden.w, "Lurker"), "the creature on the loft is not");
};
const endTurn = { by: "dm", act: (w) => ({ type: "endTurn", actor: w.state.encounter?.order[w.state.encounter.turn]?.id ?? "none" }), allowError: true };
// The flyer `z` feet up at `at`: 10 and 30 feet over the loft, and level with it beside the creature on it.
const ALOFT = [[18, 5, 0], [38, 5, 0], [8, 4, 0]];

for (const who of WHO) for (const [z, q, r] of ALOFT) test(`a fight begun with a foe flying at ${z} feet by a loft not revealed (${who} on it) is sent the same as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(z, q, r)(w); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 7 } },
      check,
      endTurn,
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  fought(res, who);
});

// A walker comes within the table's engage distance of the flyer and stops there as the fight starts: at the default distance (the fight is round the walker) and at 30 and 60 feet (round both, `engage`).
for (const who of WHO) for (const [z, feet] of [[10, 10], [8, 10], [18, 30], [38, 60]]) test(`a walker stops short of a foe flying at ${z} feet over a loft not revealed (${who} on it), engaging at ${feet} feet, as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(z)(w); w.must({ type: "setting", key: "engageRange", value: feet }); w.putIn(); w.must({ type: "setting", key: "autoEngage", value: true }); },
    steps: [
      check,
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 3, r: 0 } } },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  fought(res, who);
  assert.notDeepEqual(res.hidden.w.state.entities.wizard.pos, { q: 0, r: 0, z: 0 }, "the walker set off");
});

// One following the party's leader is brought up as the fight starts, to the trail that leads away from the nearest foe: the flyer. It comes from the north, so with the flyer left out of the foes it would
// land north of the leader (2,-1), and with it behind the leader on the line away from the flyer (1,0).
const behind = (w) => {
  w.must({ type: "place", actor: "wizard", to: { q: 2, r: 0 } });
  w.must({ type: "place", actor: "fighter", to: { q: 2, r: -4 } });
};
for (const who of WHO) for (const [z, q, r] of ALOFT) test(`a follower brought up to a fight with a foe flying at ${z} feet by a loft not revealed (${who} on it) lands as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(z, q, r)(w); behind(w); w.must({ type: "follow", actor: "fighter", leader: "wizard" }); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 3 } },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  fought(res, who);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities.fighter.pos, { q: 1, r: 0, z: 0 }, "behind the leader, away from the flyer");
});

// The same for one the DM brings into a fight that is running (`joinFight`).
for (const who of WHO) for (const [z, q, r] of ALOFT) test(`a party member brought into a fight with a foe flying at ${z} feet by a loft not revealed (${who} on it) lands as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(z, q, r)(w); behind(w); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 3 } },
      check,
      { by: "dm", act: { type: "joinFight", who: ["fighter"] } },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  fought(res, who);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities.fighter.pos, { q: 1, r: 0, z: 0 }, "behind the party, away from the flyer");
});

// Found by #1449, settled by #1451 (DEBT T211, `engine/resolve.js` `fall`): a foe the players are sent that cannot hover is knocked Prone over the loft. It fell to the loft (10 feet, and on a level not sent, so it was
// sent no more) where with no loft it falls to the ground (18 feet, still sent): the `fell` event's distance, its damage and the creature's absence told of the loft, in a fight and out of one. Now the fall of a
// creature the party knows of is read on the floors players are sent; by the rules it lands on the loft, and the DM alone is told and settles where it ends up. Each body fails with `fall` reading the real map again.
const dropped = (z) => (w) => { wing(z)(w); delete byName(w, "Wing").hover; };
const knock = { by: "dm", act: (w) => ({ type: "condition", actor: byName(w, "Wing").id, condition: "prone", on: true }) };
for (const who of WHO) for (const fight of [false, true]) test(`a foe knocked Prone in the air over a loft not revealed (${who} on it)${fight ? ", in a fight," : ""} falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); dropped(18)(w); w.putIn(); },
    steps: [
      ...(fight ? [{ by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 7 } }] : []),
      check,
      knock,
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
  // The fall was worked out on the floor players are sent (18 feet, not 10 onto the loft): the foe is on the ground in both worlds and is sent with its fall; only the DM is told of the loft.
  const wingId = byName(res.hidden.w, "Wing").id;
  for (const world of [res.hidden, res.plain]) {
    assert.equal(byName(world.w, "Wing").pos.z, 0, "the foe is on the ground");
    assert.ok(JSON.stringify(world.raw.Pat).includes(`"feet":18`), "Pat is sent a fall of 18 feet");
    assert.ok(JSON.stringify(world.raw.Pat).includes(`"${wingId}"`), "and the foe");
  }
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("has not made out"), "the DM is told of the level");
  assert.ok(!JSON.stringify(res.plain.raw.dm).includes("has not made out"));
});

// #1452 (DEBT T213, found by #1451): the gravity pass that follows every action (`engine.js` `gravity`) and a rider's drop (`engine/resolve.js` `drop`) read the real map for what holds a creature up and where it
// comes to rest, before `fall` was asked. A foe level with the loft (8 feet up, over bare ground with no loft) that could no longer fly stood on the loft by the real map: it did not fall and, standing there, was
// sent no more. A foe that died in the air was put on the loft (a body is not dropped by `fall`) and was sent no more. Now both ask `comeDown`, which reads the floors players are sent for a creature the party
// knows of: by the rules it rests on the loft, and the DM alone is told and settles it. Each body fails with `comeDown` reading the real map again (the guard each names).
// The guard must not itself tell (a flyer knocked Prone level with the loft, and one that has lain there unknown, are one state afterwards; `comeDown` asks the game as the action found it), so the creature
// on the loft is also a flyer lying there, Prone or dead: with the guard asking the state as it is, that one came down through the loft and was sent.
const LYING = [...WHO, "prone flyer", "dead flyer"];
const down = (res, who, feet = null) => {
  happened(res, who);
  const wingId = byName(res.hidden.w, "Wing").id;
  assert.equal(byName(res.plain.w, "Wing").id, wingId, "the same creature in both worlds");
  for (const world of [res.hidden, res.plain]) {
    const foe = byName(world.w, "Wing");
    assert.equal(foe.pos.z, 0, "the foe is on the ground");
    assert.ok(!unknown(world.w.state, foe), "and the party still knows of it");
    if (feet) assert.ok(JSON.stringify(world.raw.Pat).includes(`"feet":${feet}`), `Pat is sent a fall of ${feet} feet`);
    else assert.ok(!JSON.stringify(world.raw.Pat).includes('"type":"fell"'), "a body comes down with no fall told");
  }
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("has not made out"), "the DM is told of the level");
  assert.ok(!JSON.stringify(res.plain.raw.dm).includes("has not made out"));
};
const begin = { by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 7 } };
const beside = (w) => { byName(w, "Wing").pos = { q: 4, r: 0, z: 8 }; };      // level with the loft, beside the creature on it
const wingAct = (a) => ({ by: "dm", act: (w) => ({ ...a, actor: byName(w, "Wing").id }) });
const slay = wingAct({ type: "harm", amount: 99 });
// The guard: `comeDown`'s `through` (a creature the party was told of as in the air, now level with a floor not sent and unable to stay up, falls to the floor they are sent).
for (const who of LYING) for (const fight of [false, true]) test(`a foe knocked Prone level with a loft not revealed (${who} on it)${fight ? ", in a fight," : ""} falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); dropped(8)(w); beside(w); w.putIn(); },
    steps: [...(fight ? [begin] : []), check, knock, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who, 8);
});
// The same of a flyer that is Incapacitated and not Prone: it cannot stay up (`aloft`), though its record still reads as a flyer's (space.js `flier`), so it was sent in the air where with no loft it falls.
for (const who of LYING) test(`a foe Incapacitated level with a loft not revealed (${who} on it) falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); dropped(8)(w); beside(w); w.putIn(); },
    steps: [check, wingAct({ type: "condition", condition: "incapacitated", on: true }), check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who, 8);
});
// The guard: `comeDown`'s reading of `sentUnder` for a creature the party knows of, which a body now gets as a faller does.
for (const who of LYING) for (const fight of [false, true]) test(`a foe that dies in the air over a loft not revealed (${who} on it)${fight ? ", in a fight," : ""} comes down as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18)(w); w.putIn(); },
    steps: [...(fight ? [begin] : []), check, slay, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who);
  assert.ok(byName(res.hidden.w, "Wing").dead, "it died");
});
// Both guards: a flyer that dies level with the loft.
for (const who of LYING) test(`a foe that dies level with a loft not revealed (${who} on it) comes down as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(8)(w); beside(w); w.putIn(); },
    steps: [check, slay, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who);
  assert.ok(byName(res.hidden.w, "Wing").dead, "it died");
});
// A rider left in the air (`drop`): a foe on a flying mount 18 feet up over the loft (the pair set by hand, as riding-c6b.test.js sets one: the mount is the DM's to fly). Its mount is taken away and it
// falls 18 feet, or it dies in the saddle and its body comes down; the mount stays up.
const pair = (w) => {
  w.must({ type: "spawn", monster: "giant-eagle", at: { q: 5, r: 0 }, name: "Eagle" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Wing" });
  const eagle = byName(w, "Eagle"), rider = byName(w, "Wing");
  eagle.pos = { q: 5, r: 0, z: 18 };
  rider.pos = { q: 5, r: 0, z: 18 };
  rider.riding = { on: eagle.id, controlled: false, size: eagle.size };
  eagle.rider = rider.id;
};
for (const who of LYING) test(`a rider whose flying mount is taken away over a loft not revealed (${who} on it) falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); pair(w); w.putIn(); },
    steps: [check, { by: "dm", act: (w) => ({ type: "remove", actor: byName(w, "Eagle").id }) }, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who, 18);
  assert.equal(byName(res.hidden.w, "Wing").riding, undefined, "it rides no more");
});
for (const who of LYING) test(`a rider that dies on a flying mount over a loft not revealed (${who} on it) comes down as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); pair(w); w.putIn(); },
    steps: [check, slay, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who);
  assert.ok(byName(res.hidden.w, "Wing").dead && byName(res.hidden.w, "Eagle").pos.z === 18, "it died, and its mount flies on");
});

// #1455 (DEBT T215, found by #1452; the lead's ruling): a creature the party does not know of falls on the real map, and nothing of it is sent, but the dice are one stream. A foe the DM hid, 20 feet up over
// the loft, knocked Prone, fell 12 feet (1d6) where with no loft it falls 20 (2d6): the dice after it differed, and so did the next roll a player is sent. Now every creature's fall is rolled on the floors
// players are sent (`engine/resolve.js` `rolledOnSent`): the hidden foe still comes to rest on the loft, the dice are those of the fall with no loft, and the DM alone is told the real distance and settles
// the damage and Prone. `Shade` is that foe: the DM hid it, in both worlds. The hidden thing is the loft, with a creature on it (alive, dead), nobody, or a flyer lying there Prone or dead; each world
// rolls a check for a player before and after the fall. Each body here whose foe falls alive fails with `rolledOnSent` giving the real distance back (the roll after the fall differs).
const shade = (z, q = 4, r = 0) => (w) => {
  w.must({ type: "spawn", monster: "animated-flying-sword", at: FAR, name: "Shade", hidden: true });
  const e = byName(w, "Shade");
  e.pos = { q, r, z };
  delete e.hover;
};
const shadeAct = (a) => ({ by: "dm", act: (w) => ({ ...a, actor: byName(w, "Shade")?.id ?? "none" }), allowError: true });
const knockShade = shadeAct({ type: "condition", condition: "prone", on: true });
const checks = (world) => world.raw.Pat.flatMap((m) => m.events ?? []).filter((e) => e.type === "check");
// The fall was rolled as with no loft: the same dice drawn in both worlds, the same harm done, and a roll a player was sent after it; the foe rests on the loft (`at`) in the hidden world, and only the DM is told.
const rolled = (res, who, at, lz = 8) => {
  happened(res, who, lz);
  const a = byName(res.hidden.w, "Shade"), b = byName(res.plain.w, "Shade");
  assert.equal(a.id, b.id, "the same creature in both worlds");
  assert.equal(a.pos.z, at, "the hidden case happened: it came to rest on the loft, the real map");
  assert.equal(b.pos.z, 0, "and on the ground with no loft");
  assert.ok(a.hp < a.maxHp || a.dead, "the fall hurt it");
  assert.equal(a.hp, b.hp, "as much as with no loft");
  assert.deepEqual(res.hidden.w.state.rng, res.plain.w.state.rng, "the dice drawn are the same");
  for (const world of [res.hidden, res.plain]) {
    assert.ok(!JSON.stringify(world.raw.Pat).includes(`"${a.id}"`), "Pat is sent nothing of the foe");
    assert.equal(checks(world).length, 2, "Pat was sent a roll before the fall and one after it");
  }
  assert.deepEqual(checks(res.hidden), checks(res.plain));
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("rolled the fall as far as the floor players are sent"), "the DM is told the real distance");
  assert.ok(!JSON.stringify(res.plain.raw.dm).includes("has not made out"));
};
// 20, 12 and 30 feet up: 1d6, no dice and 2d6 onto the loft, where with no loft it is 2d6, 1d6 and 3d6.
for (const who of LYING) for (const z of [20, 12, 30]) test(`a foe the DM hid, knocked Prone ${z} feet up over a loft not revealed (${who} on it), draws the dice of the fall over bare ground, and the roll after it is the same`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); shade(z)(w); w.putIn(); },
    steps: [check, knockShade, check],
  }, { hide: loftWith(who), plain: burn });
  rolled(res, who, 8);
});
// While a fight is on elsewhere (a fight shows every creature in it, `nobody fights unseen`, so the hidden foe is outside its arena).
for (const who of WHO) test(`the same while a fight is on: a foe the DM hid, knocked Prone 20 feet up over a loft not revealed (${who} on it)`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18, -2, 1)(w); shade(20)(w); w.putIn(); },
    steps: [{ by: "dm", act: { type: "startEncounter", center: { q: -2, r: 1 }, radius: 3 } }, check, knockShade, check],
  }, { hide: loftWith(who), plain: burn });
  rolled(res, who, 8);
  for (const world of [res.hidden, res.plain]) assert.ok(world.w.state.encounter && byName(world.w, "Shade").hidden && !inOrder(world.w, "Shade"), "the fight is on, and the hidden foe is not in it");
});
// Level with a loft 30 feet up: by the real map it comes to rest there without a fall, where with no loft it falls 30 feet (3d6). The dice of that fall are drawn; it stays on the loft. The guard reads the
// game as the action found it (`wasUp`: it was held up), so the flyer lying on that loft, which never was, must draw nothing: with the guard out (`comeDown` leaving such a creature alone) these fail.
for (const who of LYING) test(`a foe the DM hid, flying level with a loft 30 feet up and not revealed (${who} on it) and knocked Prone, draws the dice of the fall over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); shade(30)(w); w.putIn(); },
    steps: [check, knockShade, check],
  }, { hide: loftWith(who, 30), plain: burn });
  rolled(res, who, 30, 30);
});
// The hidden foe itself, dead and gone: one that dies in the air (its body lies on the loft, or on the ground: no dice either way), and one that is not there (the DM's action is refused in both worlds).
// These hold with and without the ruling's guard: no dice fall.
for (const who of WHO) for (const state of ["dead", "gone"]) test(`a foe the DM hid over a loft not revealed (${who} on it), ${state === "dead" ? "killed in the air" : "gone when it is knocked Prone"}: the roll after is the same`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); shade(20)(w); if (state === "gone") delete w.state.entities[byName(w, "Shade").id]; w.putIn(); },
    steps: [check, state === "dead" ? shadeAct({ type: "harm", amount: 99 }) : knockShade, check],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
  const a = byName(res.hidden.w, "Shade"), b = byName(res.plain.w, "Shade");
  if (state === "gone") assert.ok(!a && !b);
  else assert.ok(a.dead && a.pos.z === 8 && b.dead && b.pos.z === 0, "its body lies on the loft, and on the ground with no loft");
  assert.deepEqual(res.hidden.w.state.rng, res.plain.w.state.rng);
  for (const world of [res.hidden, res.plain]) assert.equal(checks(world).length, 2, "Pat was sent a roll before and one after");
});

// #1455 (DEBT T214, left by #1452): the fall to the surface below (`fall(…, "surface")`, an effect step) and a rider's `drop` had no copy of the game as the action found it, so a flyer the players were sent
// that an action left unable to fly level with the loft was read as it is: standing on a level not sent, and so not known. The step said it stands on a surface (a note players are sent) and the gravity
// pass brought it down afterwards, where with no loft the step drops it; a rider's body stayed on the loft and was sent no more. Now both read the copy `apply` keeps for the length of the action
// (`engine/shared.js` `FOUND`). Each body fails with its reader handed no copy.
// A spell invented for these twins (no SRD spell knocks Prone and drops to the surface at once), checked by the pack linter and put in the lookups as the rules tests do.
const KNOCK = { id: "hb-tw-knock", name: "Tw knock", source: "homebrew:tw", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 120, components: ["v", "s"], duration: "instant", concentration: false,
  ritual: false, target: { creature: { count: 1 } }, effects: [{ condition: "prone" }, { fall: "surface" }], tier: "auto", checked: false, text: "Invented for a test." };
assert.deepEqual(lintPack({ pack: { id: "tw", name: "tw", license: "x", attribution: "x" }, spells: [KNOCK] }), []);
SPELLS[KNOCK.id] = spellProfile(KNOCK);
const armed = (w) => { const c = w.state.entities.wizard; c.spells.push(KNOCK.id); Object.assign(c, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); };
// The DM ends turns until it is the wizard's.
const toWizard = (w) => { for (let i = 0; i < 30 && w.state.encounter?.order[w.state.encounter.turn]?.id !== "wizard"; i++) w.must({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id }); };
const castKnock = { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: KNOCK.id, target: byName(w, "Wing").id }) };
for (const who of LYING) for (const lz of [8, 30]) test(`a foe level with a loft ${lz} feet up and not revealed (${who} on it), knocked Prone by a spell that drops it to the surface, falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); dropped(lz)(w); byName(w, "Wing").pos = { q: 4, r: 0, z: lz }; armed(w); w.putIn(); },
    steps: [begin, toWizard, check, castKnock, check],
  }, { hide: loftWith(who, lz), plain: burn });
  happened(res, who, lz);
  const wingId = byName(res.hidden.w, "Wing").id;
  for (const world of [res.hidden, res.plain]) {
    const foe = byName(world.w, "Wing");
    assert.ok(foe.pos.z === 0 && !unknown(world.w.state, foe), "the foe is on the ground, and the party still knows of it");
    assert.ok(JSON.stringify(world.raw.Pat).includes(`"feet":${lz}`), `Pat is sent a fall of ${lz} feet`);
    assert.ok(JSON.stringify(world.raw.Pat).includes(`"${wingId}"`), "and the foe");
    assert.equal(checks(world).length, 2, "and a roll before the fall and one after it");
  }
  assert.ok(JSON.stringify(res.hidden.raw.dm).includes("has not made out"), "the DM is told of the level");
  assert.ok(!JSON.stringify(res.plain.raw.dm).includes("has not made out"));
});
// The step alone, at a foe that can still fly level with the loft: it is in the air there, as players are told, so the step says it flies (to the DM alone), as over bare ground. It read the loft as the
// floor under it and said, in a note players are sent, that the foe stands on a surface. Each fails with the step asking `sentUnder` as before (not `through`) for a creature known as it is.
const DROP = { ...KNOCK, id: "hb-tw-drop", name: "Tw drop", effects: [{ fall: "surface" }] };
assert.deepEqual(lintPack({ pack: { id: "tw", name: "tw", license: "x", attribution: "x" }, spells: [DROP] }), []);
SPELLS[DROP.id] = spellProfile(DROP);
for (const who of LYING) test(`a foe flying level with a loft not revealed (${who} on it) that a spell would drop to the surface flies on, as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); dropped(8)(w); beside(w); armed(w); w.state.entities.wizard.spells.push(DROP.id); w.putIn(); },
    steps: [begin, toWizard, check, { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: DROP.id, target: byName(w, "Wing").id }) }, check],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
  for (const world of [res.hidden, res.plain]) {
    const foe = byName(world.w, "Wing");
    assert.ok(foe.pos.z === 8 && !unknown(world.w.state, foe), "the foe flies where it was, and the party knows of it");
    assert.ok(JSON.stringify(world.raw.Pat).includes(`"spell":"${DROP.id}"`), "Pat is sent the cast");
    assert.ok(!JSON.stringify(world.raw.Pat).includes("standing on a surface"), "and no word that it stands on a surface");
    assert.ok(JSON.stringify(world.raw.dm).includes("flying or hovering by its own Speed"), "the DM is told it flies");
  }
});
// A rider that can itself fly (so the party knows of it level with the loft: space.js `flier`, DEBT T210) on a flying mount level with the loft. It dies in the saddle and its body comes down (`drop`:
// these five fail with `drop` handed no copy); or it is Incapacitated (it rides on) and then its mount is taken away, and it falls 8 feet (the gravity pass reaches that one first, with its own copy
// since #1452, so these five hold with `drop`'s guard out and fail with `comeDown`'s `through` out: kept as the same rider's other way down).
const pairLevel = (w) => {
  w.must({ type: "spawn", monster: "giant-eagle", at: { q: 2, r: -3 }, name: "Eagle" });
  w.must({ type: "spawn", monster: "animated-flying-sword", at: { q: 3, r: 0 }, name: "Wing" });
  const eagle = byName(w, "Eagle"), rider = byName(w, "Wing");
  eagle.pos = { q: 4, r: 0, z: 8 };
  rider.pos = { q: 4, r: 0, z: 8 };
  delete rider.hover;
  rider.riding = { on: eagle.id, controlled: false, size: eagle.size };
  eagle.rider = rider.id;
};
for (const who of LYING) test(`a rider that dies on a flying mount level with a loft not revealed (${who} on it) comes down as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); pairLevel(w); w.putIn(); },
    steps: [check, slay, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who);
  assert.ok(byName(res.hidden.w, "Wing").dead && byName(res.hidden.w, "Eagle").pos.z === 8, "it died, and its mount flies on");
});
for (const who of LYING) test(`a rider, Incapacitated, whose flying mount is taken away level with a loft not revealed (${who} on it) falls as over bare ground`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); pairLevel(w); w.putIn(); },
    steps: [check, wingAct({ type: "condition", condition: "incapacitated", on: true }), check, { by: "dm", act: (w) => ({ type: "remove", actor: byName(w, "Eagle").id }) }, check],
  }, { hide: loftWith(who), plain: burn });
  down(res, who, 8);
  assert.equal(byName(res.hidden.w, "Wing").riding, undefined, "it rides no more");
});
