// #1444 (DEBT W108): a familiar called back, or a creature summoned, into a space where a creature its master does not know of stands. Before #1444 it was put in the nearest unoccupied space, found
// on the real map (`nearestFree`), so the player saw it appear beside the space named, which told that something is there. Now it shares the space, as a teleport does (resolve.js `teleport`), and the
// DM alone is told and settles it (`arrival`, world.js). SRD 5.2.1 Find Familiar: the familiar "appears in an unoccupied space": unoccupied as far as its master can know.
// Each twin varies the creature itself: alive in the space named, dead there (a body fills no space), or nobody; the plain world burns its id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
// What a hidden creature costs a world that has none: the ids come from one counter, so the plain world makes one and drops it.
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };

// An open field of grass in daylight, the party alone on it, Pat playing the wizard (as in twin-aims-sent.test.js).
const field = (w, spells, places) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of places) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, ...spells], hp: 300, maxHp: 300 });
};
const PARTY = [["wizard", 0, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", -3, 1]];
const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];

// The creature the master does not know of. `loft`: a floor `loft.z` feet up over `loft.cells`, a room the DM has not revealed, with the creature standing on it at `at`; without, the creature stands on the
// ground at `at` and the DM hides it.
const lurker = (at, who, loft = null) => (w) => {
  const s = w.state;
  if (loft) {
    const tiles = {};
    for (const [q, r] of loft.cells) tiles[`${q},${r}`] = { t: "stone" };
    s.map.levels.push({ id: "loft", name: "Loft", z: loft.z, tiles });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  }
  w.must({ type: "spawn", monster: "goblin-warrior", at: loft ? { ...at, z: loft.z } : at, name: "Lurker", ...(loft ? {} : { hidden: true }) });
  const foe = byName(w, "Lurker");
  assert.deepEqual(foe.pos, { ...at, z: loft ? loft.z : 0 }, "the creature stands where it was put");
  assert.ok(unknown(s, foe) || foe.hidden, "and the party does not know of it");
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};
// The hidden case happened, nothing told the player, and the DM was told of the shared space when the creature is there alive.
const checked = (res, who) => {
  const foe = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.ok(!foe, "nobody");
  else {
    assert.ok(foe, "the hidden case happened: the creature is there");
    assert.ok(unknown(res.hidden.w.state, foe) || foe.hidden, "and the party still does not know of it");
  }
  const told = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/did not know of|knows of stands|nearest unoccupied/.test(told), "the player is told nothing of it");
  const dm = res.hidden.raw.dm.some((m) => /did not know of/.test(JSON.stringify(m)));
  assert.equal(dm, who === "alive", "the DM alone is told of the shared space, when it is shared");
};
const pocketOwl = (w) => {
  w.must({ type: "cast", actor: "wizard", spell: "find-familiar", slot: 1, summon: { form: "owl", type: "fey", at: [{ q: 1, r: 0 }] } });
  w.owl = Object.values(w.state.entities).find((e) => e.bond?.kind === "familiar").id;
  w.must({ type: "dismiss", actor: "wizard", id: w.owl });
};
const WHO = ["alive", "dead", "nobody"];
const said = (who) => (who === "nobody" ? "nobody" : `a creature ${who}`);

// The owl called back 5 feet up over column 3, into the space of a creature on a loft 6 feet up that the DM has not revealed (an owl is 5 feet tall here: the creature's feet are in its space). On main it
// came back one cell west of the space named; now it comes back there in both worlds. The real map has no room for it under the loft, so the DM is told of the floor too (#1436), in the hidden world alone.
for (const who of WHO) test(`a familiar called back into the space of ${said(who)} on a loft not revealed comes back as named, as with nobody there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w, ["find-familiar"], PARTY); pocketOwl(w); w.putIn(); },
    steps: [
      { by: "Pat", act: (w) => ({ type: "recall", actor: "wizard", id: w.owl, at: { q: 3, r: 0, z: 5 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: lurker({ q: 3, r: 0 }, who, { z: 6, cells: around(3, 0) }), plain: (w) => burn(w) });
  checked(res, who);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.owl]?.pos, { q: 3, r: 0, z: 5 }, "the owl came back where it was called in both worlds");
  if (who !== "nobody") assert.deepEqual(byName(res.hidden.w, "Lurker").pos, { q: 3, r: 0, z: 6 }, "the creature on the loft was not moved");
});

// No loft: a creature the DM hid on the ground of column 3, and the owl called back to that ground.
for (const who of WHO) test(`a familiar called back into the space of ${said(who)} the DM hid on open ground comes back as named, as with nobody there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w, ["find-familiar"], PARTY); pocketOwl(w); w.putIn(); },
    steps: [
      { by: "Pat", act: (w) => ({ type: "recall", actor: "wizard", id: w.owl, at: { q: 3, r: 0 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: lurker({ q: 3, r: 0 }, who), plain: (w) => burn(w) });
  checked(res, who);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.owl]?.pos, { q: 3, r: 0, z: 0 }, "the owl came back where it was called in both worlds");
});

// The summon step: a cat summoned by Find Familiar onto the ground of column 1, where the DM hid a creature.
for (const who of WHO) test(`a familiar summoned into the space of ${said(who)} the DM hid on open ground appears as named, as with nobody there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w, ["find-familiar"], PARTY); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "find-familiar", slot: 1, summon: { form: "cat", type: "fey", at: [{ q: 1, r: 0 }] } }, allowError: true },
      (w) => { w.cat = Object.values(w.state.entities).find((e) => e.bond?.kind === "familiar")?.id; },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: lurker({ q: 1, r: 0 }, who), plain: (w) => burn(w) });
  checked(res, who);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.cat]?.pos, { q: 1, r: 0, z: 0 }, "the cat appeared where it was named in both worlds");
});
