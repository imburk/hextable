// #1436 (DEBT W105 and W107): the aims #1432 did not reach. A level the players are not sent (here a loft in a room the DM has not revealed, under the default `rooms` sight rule; the rules tests in
// packages/rules/test/aim-sent.test.js hold the same under `light`) stands over ground they are sent in the hidden world, and in the plain world there is no such level at all. On main each of these
// aims read the real map there, and the hidden world's player was refused in the neutral words ("Pick a place the party has seen for ...") where the plain world's action went: the refusal told that a
// level is there. Now each is read on what players are sent, the action goes the same in both worlds, and only the DM is told of the level.
//   W105: a companion's commanded teleport (Conjure Fey's spirit), the place a familiar is called back to, the space Telekinesis moves a creature to.
//   W107: a cloud's chosen drift, a shaped wall (a path and a ring), each with a creature on the level too.
// Where a creature on the level matters (it stands in the space named, or beside it) the hidden world has one there, which the party does not know of (alive, dead, or nobody); the plain world burns its id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { gridOf } from "../../rules/src/grid.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
// What a hidden creature costs a world that has none: the ids come from one counter, so the plain world makes one and drops it.
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 };

// An open field of grass in daylight, the party alone on it, Pat playing the wizard with the spells named. `tile(q, r)` gives the ground of a cell another tile (the sunk ground of the W107 twins).
const field = (w, spells, places, tile = () => null) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) { const [q, r] = k.split(",").map(Number); lv.tiles[k] = tile(q, r) ?? { t: "grass" }; }
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of places) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, ...spells], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
};
// The level players are not sent: a floor `z` feet up over `cells`, the whole of it a room the DM has not revealed. With `lurker` ({ q, r }), a creature stands on it there, which the party cannot know of.
const loft = (z, cells, lurker = null, who = "alive") => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of cells) { assert.ok(s.map.levels[0].tiles[`${q},${r}`], `there is ground under ${q},${r}`); tiles[`${q},${r}`] = { t: "stone" }; }
  s.map.levels.push({ id: "loft", name: "Loft", z, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  if (lurker) {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { ...lurker, z }, name: "Lurker" });
    const foe = byName(w, "Lurker");
    assert.deepEqual(foe.pos, { ...lurker, z }, "the creature stands on the loft");
    assert.ok(unknown(w.state, foe), "and the party does not know of it");
    if (who === "dead") { foe.hp = 0; foe.dead = true; }
    if (who === "nobody") delete w.state.entities[foe.id];
  }
};
const happened = (res, { lurker = false } = {}) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  if (lurker && byName(res.hidden.w, "Lurker")) assert.ok(unknown(s, byName(res.hidden.w, "Lurker")), "the creature on it is still one the party does not know of");
  const told = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/Pick a place the party has seen/.test(told), "nothing was refused for a place not seen");
  assert.ok(!/has not made out/.test(told), "only the DM is told of the level");
  return told;
};
const dmTold = (res, re) => res.hidden.raw.dm.some((m) => re.test(JSON.stringify(m)));
const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];
const PARTY = [["wizard", 0, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", -3, 1]];

// W105, a companion's teleport. Pat's wizard conjures the Fey spirit beside it and commands it to a space 5 feet up over column 5. In the hidden world a loft 8 feet up is over that ground, in the space the
// spirit would fill, and a creature stands on the loft there; in the plain world there is neither. On main the hidden world's command was refused; now the spirit arrives in both (it flies, so it stays at
// the height named), shares its space with the creature it could not know of, and only the DM is told.
for (const who of ["alive", "dead", "nobody"]) test(`a companion's teleport: a loft not revealed 8 feet over the ground named, in the space it would fill, ${who === "nobody" ? "nobody" : `a creature ${who}`} on it, is sent the same as no loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w, ["conjure-fey"], PARTY); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "conjure-fey", slot: 6, summon: { at: [{ q: 2, r: 0 }] } } },
      (w) => { w.spirit = Object.values(w.state.entities).find((e) => e.bond?.teleport).id; },
      { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [w.spirit], to: { q: 5, r: 0, z: 5 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(8, around(5, 0), { q: 5, r: 0 }, who), plain: (w) => burn(w) });
  happened(res, { lurker: true });
  if (who !== "nobody") assert.deepEqual(byName(res.hidden.w, "Lurker").pos, { q: 5, r: 0, z: 8 }, "the creature on the loft was not moved");
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.spirit].pos, { q: 5, r: 0, z: 5 }, "the spirit went where it was told in both worlds");
  assert.ok(dmTold(res, /something the party has not made out/), "the DM is told of the floor");
});

// W105, the master's sight of the space. Columns 3 and 4 are a room the DM has not revealed, in both worlds; in the hidden world a stretch of wall stands in it across the wizard's line to column 6, in the
// plain world none. On main the hidden world's command was refused ("can't see that space") and the plain world's went. Now the sight is judged on the walls players are sent: the spirit goes in both.
test("a companion's teleport: a wall on ground not revealed, across its master's line to a space that is, is sent the same as no wall", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, ["conjure-fey"], PARTY);
      const lv = w.state.map.levels[0];
      w.state.map.regions.push({ id: "strip", name: "Strip", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => [3, 4].includes(Number(k.split(",")[0]))), revealed: false });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "conjure-fey", slot: 6, summon: { at: [{ q: 1, r: 0 }] } } },
      (w) => { w.spirit = Object.values(w.state.entities).find((e) => e.bond?.teleport).id; },
      { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [w.spirit], to: { q: 6, r: 0 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      const G = gridOf(w.state.map), a = G.center({ q: 3, r: 0 }), b = G.center({ q: 4, r: 0 }), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], p = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      w.state.map.walls.push({ id: "across", level: w.state.map.levels[0].id, kind: "wall", a: [m[0] - 6 * p[0], m[1] - 6 * p[1]], b: [m[0] + 6 * p[0], m[1] + 6 * p[1]] });
    },
    plain: () => {},
  });
  assert.ok(res.hidden.w.state.map.walls.some((x) => x.id === "across"), "the hidden case happened: the wall is there");
  assert.equal(res.hidden.w.state.map.regions.find((r) => r.id === "strip").revealed, false, "on ground no player was sent");
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.spirit].pos, { q: 6, r: 0, z: 0 }, "the spirit went where it was told in both worlds");
  const told = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/can't see that space/.test(told), "not refused");
  assert.ok(!/has not made out/.test(told), "only the DM is told");
  assert.ok(dmTold(res, /has no sight of the space/), "the DM is told of the wall");
});

// W105, a familiar called back. Pat's wizard has an owl in its pocket dimension and calls it back 5 feet up over column 3. In the hidden world a loft 6 feet up is over that ground, in the owl's space (a
// creature stands on the loft beside that space); in the plain world there is none. On main the hidden world's recall was refused; now the owl comes back in both, and only the DM is told.
for (const who of ["alive", "dead", "nobody"]) test(`a familiar called back: a loft not revealed 6 feet over the ground named, in the space it would fill, ${who === "nobody" ? "nobody" : `a creature ${who}`} on it beside that space, is sent the same as no loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, ["find-familiar"], PARTY);
      w.must({ type: "cast", actor: "wizard", spell: "find-familiar", slot: 1, summon: { form: "owl", type: "fey", at: [{ q: 1, r: 0 }] } });
      w.owl = Object.values(w.state.entities).find((e) => e.bond?.kind === "familiar").id;
      w.must({ type: "dismiss", actor: "wizard", id: w.owl });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "recall", actor: "wizard", id: w.owl, at: { q: 3, r: 0, z: 5 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(6, around(3, 0), { q: 2, r: 0 }, who), plain: (w) => burn(w) });
  happened(res, { lurker: true });
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities[world.w.owl]?.pos, { q: 3, r: 0, z: 5 }, "the owl came back where it was called in both worlds");
  assert.ok(dmTold(res, /something the party has not made out/), "the DM is told of the floor");
});

// W105, Telekinesis. In a fight, Pat's wizard moves a goblin the party sees onto the ground of column 5. In the hidden world a loft 3 feet up is over that ground, in the space the goblin would fill, and a
// creature stands on it; in the plain world there is neither. On main the hidden world's cast was refused; now the goblin is put on the ground named in both (it shares its space with the creature the
// party could not know of), the contest rolls the same, and only the DM is told.
for (const who of ["alive", "dead", "nobody"]) test(`Telekinesis: a loft not revealed 3 feet over the ground named, in the space the creature would fill, ${who === "nobody" ? "nobody" : `a creature ${who}`} on it, is sent the same as no loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, ["telekinesis"], PARTY);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 300, maxHp: 300, saveBonus: { str: -40 } });
      w.putIn();      // before the fight: a creature on ground not revealed is not taken into it
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "telekinesis", slot: 5, target: byName(w, "Seen").id, hex: { q: 5, r: 0 } }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(3, [[5, 0]], { q: 5, r: 0 }, who), plain: (w) => burn(w) });
  happened(res, { lurker: true });
  for (const world of [res.hidden, res.plain]) {
    assert.deepEqual(byName(world.w, "Seen").pos, { q: 5, r: 0, z: 0 }, "the goblin was put on the ground named in both worlds");
    assert.equal(world.w.state.entities.wizard.slots[5], SLOTS[5] - 1);
  }
  assert.ok(dmTold(res, /something the party has not made out/), "the DM is told of the floor");
});

// W107. The ground east of column 0 lies 10 feet down, all of it sent. In the hidden world a floor at the height of the rest of the field covers part of it, in a room not revealed: the real surface
// nearest the cloud's height (or the caster's) in those columns is that floor.
const sunk = (q) => (q >= 1 ? { t: "grass", h: -10 } : null);
const WEST = [["wizard", -8, 0], ["fighter", -8, 1], ["rogue", -8, 2], ["cleric", -7, -1]];
const strip = (cols) => cols.flatMap((q) => [-1, 0, 1].map((r) => [q, r]));

// A cloud's drift. Pat's wizard's Incendiary Cloud, centred on column 0, is due its move, and Pat names column 2, through column 1. On main the hidden world's drift was refused (the floor not sent is the
// surface nearest the cloud in both columns) and the plain world's went down onto the sunk ground. Now it goes in both, to the same height, and only the DM is told.
// A creature stands on that floor (alive, dead, or nobody), outside the cloud as it is cast and in the columns of the cloud once it has moved. It is not caught: the cloud is down on the sunk ground and
// the floor, over the cloud's centre, is between them (zones.js `holds`, #1433). One on a tile not sent that no floor keeps from the cloud is caught, as by any drift (DEBT W109).
for (const who of ["alive", "dead", "nobody"]) test(`a cloud's drift: a floor not revealed over sunk ground that is sent, nearer the cloud's height, on its way and at the place named, ${who === "nobody" ? "nobody" : `a creature ${who}`} on it, is sent the same as no floor`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, ["incendiary-cloud"], WEST, sunk);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 5 }, name: "Seen" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: -4, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
      w.must({ type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 0, r: 0 } });
      w.must({ type: "endTurn", actor: "wizard" });
      turnOf(w, "wizard");
    },
    steps: [
      (w) => assert.ok(w.state.effects.find((x) => x.spell === "incendiary-cloud").zone.due, "the cloud's move is due"),
      { by: "Pat", act: { type: "moveZone", actor: "wizard", drift: true, to: { q: 2, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(0, [...strip([1, 2]), [5, 0], [6, 0]], { q: 6, r: 0 }, who), plain: (w) => burn(w) });
  happened(res, { lurker: true });
  if (who === "alive") { const foe = byName(res.hidden.w, "Lurker"); assert.ok(foe.hp === foe.maxHp && !foe.dead, "the creature on the floor was not caught by the cloud"); }
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.effects.find((x) => x.spell === "incendiary-cloud").zone.origin, { q: 2, r: 0, z: -10 }, "the cloud went, down onto the ground players are sent, in both worlds");
  assert.ok(dmTold(res, /a level the party has not made out is nearer the cloud's height/), "the DM is told of the floor");
});

// A shaped wall. Pat's wizard lays a Wind Wall along columns 2 to 4 and, on its next turn, a Wall of Fire as a ring round column 5. On main the hidden world's casts were refused (the floor not sent is the
// surface nearest the caster's height in those columns) and the plain world's were laid on the sunk ground. Now both are laid there in both worlds, and only the DM is told that the real map would have
// laid them on the floor. A creature stands on that floor (alive, dead, or nobody) over a cell of both walls. It is not caught by either: the walls are down on the sunk ground and the floor, over the
// first space of the path and over the ring's centre, is between each wall's origin and the creature (`aimArea`, `clear`).
for (const who of ["alive", "dead", "nobody"]) test(`a shaped wall: a floor not revealed over sunk ground that is sent, nearer the caster's height, under its cells, ${who === "nobody" ? "nobody" : `a creature ${who}`} on it, is sent the same as no floor (a path, then a ring)`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, ["wind-wall", "wall-of-fire"], [["wizard", -3, 0], ["fighter", -8, 1], ["rogue", -8, 2], ["cleric", -7, -1]], sunk);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 5 }, name: "Seen" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: -3, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wind-wall", slot: 3, path: [{ q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 }] }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      (w) => { w.wind = structuredClone(w.state.effects.find((x) => x.spell === "wind-wall")?.zone?.origin ?? null); },
      { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
      (w) => turnOf(w, "wizard"),
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, hex: { q: 5, r: 0 }, ring: true, choice: "inside" }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(0, [...strip([2, 3, 4]), ...around(5, 0), [7, 0], [7, -1], [6, 1]].filter(([q, r], i, all) => all.findIndex(([a, b]) => a === q && b === r) === i), { q: 3, r: 0 }, who), plain: (w) => burn(w) });
  happened(res, { lurker: true });
  if (who === "alive") { const foe = byName(res.hidden.w, "Lurker"); assert.ok(foe.hp === foe.maxHp && !foe.dead, "the creature on the floor was not caught by either wall"); }
  assert.ok(dmTold(res, /a level the party has not made out is nearer the height it was aimed at/), "the DM is told of the floor");
  for (const world of [res.hidden, res.plain]) {
    assert.deepEqual(world.w.wind, { q: 2, r: 0, z: -10 }, "the Wind Wall was laid on the ground players are sent in both worlds");
    assert.equal(world.w.state.effects.find((x) => x.spell === "wall-of-fire")?.zone?.origin?.z, -10, "and the Wall of Fire's ring too");
  }
});
