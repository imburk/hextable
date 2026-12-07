// #1447 (DEBT W109): a cloud's drift, a party caster's, read as players are sent the ground. Under the default `rooms` sight rule a strip of the field is a room the DM has not revealed, in both worlds.
// In the hidden world a creature stands in it, which the party cannot know of (alive, dead, or nobody); the plain world burns its id. The cloud drifts so that its area comes to cover the creature's
// space, and the place it is moved to and the cells of its way are ground players are sent.
//   A player's chosen drift (Pat's wizard's Incendiary Cloud) and the automatic drift of the party's Cloudkill (at the start of the wizard's turn): before #1447 the cloud caught the creature, its
//   save was rolled (the dice after differ) and it was revealed. Now the cloud spares it until the spell ends (`zone.spare`, never sent to a player), and the DM alone is told.
//   The automatic drift's height: the ground east of column 0 lies 10 feet down, all of it sent, and in the hidden world a floor at the height of the rest of the field covers part of it, in a room
//   not revealed. Before #1447 the party's Cloudkill drifted onto that floor (the surface nearest its height on the real map), where with no floor it went down; now it goes down in both.
// Each alive case fails with its guard taken out (`driftMove`'s `party`: the spare, the height read on what players are sent); the dead and nobody cases pass without it (a dead creature is in no zone):
// they are the controls of the same scenario.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id); };
// What a hidden creature costs a world that has none: the ids come from one counter, so the plain world makes one and drops it.
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 };
const WHO = ["alive", "dead", "nobody"];
const said = (who) => (who === "nobody" ? "nobody" : `a creature ${who}`);
const WEST = [["wizard", -8, 0], ["fighter", -8, 1], ["rogue", -8, 2], ["cleric", -7, -1]];

// An open field of grass in daylight, the party alone on it, Pat playing the wizard. Columns 4 to 7 are a room the DM has not revealed, in both worlds. `tile(q, r)` gives a cell another ground.
const field = (w, tile = () => null) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) { const [q, r] = k.split(",").map(Number); lv.tiles[k] = tile(q, r) ?? { t: "grass" }; }
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  s.map.regions.push({ id: "shut", name: "Shut", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => { const q = Number(k.split(",")[0]); return q >= 4 && q <= 7; }), revealed: false });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of WEST) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, "incendiary-cloud", "cloudkill"], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 5 }, name: "Seen" });      // a foe in both worlds, so the fight goes on
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
};
// The creature in the room not revealed, at (5, 0): five cells from the cloud's centre at (0, 0), three from (2, 0), where it drifts to. It fails every save it makes.
const lurker = (who, at = { q: 5, r: 0 }) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Lurker" });
  const foe = byName(w, "Lurker");
  Object.assign(foe, { hp: 500, maxHp: 500, saveBonus: { dex: -50, con: -50 } });
  assert.ok(unknown(w.state, foe), "the party does not know of the creature");
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete w.state.entities[foe.id];
};
const cloudOf = (w, spell) => w.state.effects.find((x) => x.spell === spell);
const dmTold = (res, re) => res.hidden.raw.dm.some((m) => re.test(JSON.stringify(m)));
const happened = (res, who, spell, q = 2) => {
  const s = res.hidden.w.state, foe = byName(res.hidden.w, "Lurker");
  assert.equal(s.map.regions.find((r) => r.id === "shut").revealed, false, "no player was sent the room");
  if (who === "nobody") assert.equal(foe, undefined, "nobody is there");
  else {
    assert.ok(foe && unknown(s, foe), "the hidden case happened: the creature is there, still one the party does not know of");
    if (who === "alive") {
      assert.ok(cloudOf(res.hidden.w, spell).zone.spare.includes(foe.id), "the cloud came to cover it and spares it");
      assert.equal(foe.hp, 500, "it was not caught");
      assert.ok(dmTold(res, /stands in the area on ground the party has not made out/), "the DM is told");
    }
  }
  assert.ok(!/has not made out/.test(JSON.stringify(res.hidden.raw.Pat)), "only the DM is told");
  for (const world of [res.hidden, res.plain]) { const o = cloudOf(world.w, spell).zone.origin; assert.deepEqual([o.q, o.r], [q, 0], `the cloud drifted to column ${q} in both worlds`); }
};

// A player's chosen drift. Pat's wizard casts Incendiary Cloud at (0, 0) on one turn; on the next its move is due and Pat names (2, 0).
for (const who of WHO) test(`a player's chosen drift: ${said(who)} on ground not revealed that the drifted cloud covers is sent the same as nobody`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      w.putIn();
      w.must({ type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
      w.must({ type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 0, r: 0 } });
      w.must({ type: "endTurn", actor: "wizard" });
      turnOf(w, "wizard");
    },
    steps: [
      (w) => assert.ok(cloudOf(w, "incendiary-cloud").zone.due, "the cloud's move is due"),
      { by: "Pat", act: { type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } } },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      (w) => { w.must({ type: "endTurn", actor: "wizard" }); turnOf(w, "wizard"); },      // round the order once: the creature's turn, if it has one, does not set the cloud off on it either
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: lurker(who), plain: (w) => burn(w) });
  happened(res, who, "incendiary-cloud");
});

// The party's Cloudkill, put in as a cast leaves it, centred on (0, 0): at the start of the wizard's turn it drifts 10 feet straight away from the wizard, to (2, 0).
const CLOUDKILL = [{ save: "con", dc: 14, half: true, onFail: [{ damage: "5d8", type: "poison" }] }];
const cloudkill = (w, origin = { q: 0, r: 0, z: 0 }) => {
  const fx = startEffect(w.state, { name: "Cloudkill", spell: "cloudkill", source: "wizard", conc: true, duration: "10 minutes", level: 5 });
  const hexes = H.range(origin, 4).map(H.col);
  fx.zone = { area: { shape: "sphere", size: 20 }, on: ["enter", "turnEnd"], once: "turn", drift: { feet: 10 }, spare: [], hexes, origin: { ...origin }, steps: structuredClone(CLOUDKILL), src: { name: "Cloudkill", dc: 14, range: 120 }, last: {} };
  fx.terrain = { area: { shape: "sphere", size: 20 }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy" };
};
for (const who of WHO) test(`the party's Cloudkill drifting at the start of its caster's turn: ${said(who)} on ground not revealed that the drifted cloud covers is sent the same as nobody`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w);
      w.putIn();
      w.must({ type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
      cloudkill(w);
      w.must({ type: "endTurn", actor: "wizard" });
    },
    steps: [
      (w) => turnOf(w, "wizard"),
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      (w) => { w.must({ type: "endTurn", actor: "wizard" }); turnOf(w, "wizard"); },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: lurker(who), plain: (w) => burn(w) });
  happened(res, who, "cloudkill", 4);      // it drifted again at the second turn's start, to (4, 0): the creature, spared, is in it still
});

// The automatic drift's height. The ground east of column 0 lies 10 feet down, all of it sent; in the hidden world a floor at the height of the rest of the field covers columns 1 and 2 (and a piece out of
// the cloud's way, at (9, 3)) in a room not revealed, and a creature stands on its piece (alive, dead, or nobody). The cloud is centred on (0, 0) at the height of the field.
const sunk = (q) => (q >= 1 ? { t: "grass", h: -10 } : null);
const loft = (who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of [...[1, 2].flatMap((q) => [-1, 0, 1].map((r) => [q, r])), [9, 3]]) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 0, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 3, z: 0 }, name: "Lurker" });
  const foe = byName(w, "Lurker");
  assert.deepEqual(foe.pos, { q: 9, r: 3, z: 0 }, "the creature stands on the floor");
  assert.ok(unknown(s, foe), "and the party does not know of it");
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};
for (const who of WHO) test(`the party's Cloudkill drifting at the start of its caster's turn: a floor not revealed over sunk ground that is sent, nearer the cloud's height, ${said(who)} on it, is sent the same as no floor`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, sunk);
      w.putIn();
      w.must({ type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
      cloudkill(w);
      w.must({ type: "endTurn", actor: "wizard" });
    },
    steps: [
      (w) => turnOf(w, "wizard"),
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(who), plain: (w) => burn(w) });
  assert.equal(res.hidden.w.state.map.levels[1]?.id, "loft", "the hidden case happened: the floor is there");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has none");
  for (const world of [res.hidden, res.plain]) assert.deepEqual(cloudOf(world.w, "cloudkill").zone.origin, { q: 2, r: 0, z: -10 }, "the cloud went down onto the ground players are sent, in both worlds");
  assert.ok(dmTold(res, /a level the party has not made out is nearer the cloud's height/), "the DM is told of the floor");
  assert.ok(!/has not made out/.test(JSON.stringify(res.hidden.raw.Pat)), "only the DM is told");
});
