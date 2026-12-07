// #1448 (DEBT T207, found by #1445's shell twin): a foe in the air over a loft in a room not revealed was not sent at all (space.js `concealed` read the surface under it, which is the loft), where with no loft
// it is sent: the loft's existence was told by a creature's absence. Now a creature in the air is judged by the level under it on the tiles players are sent (`unseenCreature`), so it is sent as it is
// over the ground; one standing on the loft stays concealed. The hidden thing is the loft, with a creature the party does not know of on it (alive, dead) or nobody; the plain world has no loft and burns
// the creature's id (DEBT T11). `Wing` is a foe the party sees, flying over the loft at 10 and then 30 feet; every body here fails with `concealed` reading `unseenAt` again, at the step its name says.
import assert from "node:assert/strict";
import { test } from "node:test";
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
// A foe the party sees, in the air at `z` over 5,0.
const wing = (z) => (w) => {
  w.must({ type: "spawn", monster: "animated-flying-sword", at: { q: 5, r: 0 }, name: "Wing" });
  byName(w, "Wing").pos = { q: 5, r: 0, z };
};
// The hidden world: a loft 8 feet up over 5,0 and its neighbours, in a room not revealed, and on it at 5,0 a creature the party does not know of (`who`: "alive", "dead") or nobody.
const loftWith = (who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of around(5, 0)) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker");
  foe.pos = { q: 5, r: 0, z: 8 };
  delete foe.hidden;      // the room not revealed is what hides it
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
  else assert.ok(unknown(s, foe), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const WHO = ["alive", "dead", "nobody"];
const happened = (res, who) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  const foe = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(foe, undefined);
  else assert.ok(foe && foe.pos.z === 8 && (who === "dead" ? foe.dead : foe.hp === foe.maxHp), "the creature is on the loft, untouched");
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

// A fight begins with the flyer over the loft. `startEncounter` (engine/resolve.js, `unseenAt` on a creature's position) still leaves a foe in the air over a loft not revealed out of the fight, so the order
// of initiative the players are sent has one more name in the plain world than in the hidden one. Left to DEBT T209 (an engine file #1448 may not touch); the body passes once resolve.js asks `unseenCreature`.
for (const who of ["alive", "nobody"]) test(`a fight begun with a foe flying over a loft not revealed (${who} on it) is sent the same as over bare ground`, { todo: "#1449 (DEBT T209)" }, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); wing(18)(w); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 4, r: 0 }, radius: 7 } },
      check,
    ],
  }, { hide: loftWith(who), plain: burn });
  happened(res, who);
});
