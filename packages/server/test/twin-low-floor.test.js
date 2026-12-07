// #1444 (DEBT W111): the room over the ground a party creature is put on is read on the tiles players are sent. W110 made `airspace` read a floor of another level less than a creature's height over
// the ground it stands on (before, the ground answered first and nothing over it was read). For a party creature, or a place a player names, that floor is now read only if players are sent it
// (`overFor`), so where such a creature may go, and where the engine puts one, is the same with or without a level they are not sent there, and the DM alone is told. Each twin has, in the hidden world,
// a loft 3 feet over ground players are sent, in the dark under the `light` sight rule so that the party never makes it out, and a creature on it the party cannot know of (alive, dead or absent);
// the plain world has neither and burns the creature's id. Each passes on main (the floor was not read there) and fails with `overFor` taken out (the branch before the guard).
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { gridOf, col } from "../../rules/src/grid.js";
import { footprint } from "../../rules/src/space.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const WHO = ["alive", "dead", "nobody"];
const said = (who) => (who === "nobody" ? "nobody" : `a creature ${who}`);

// An open field of grass in daylight, the party alone on it, Pat playing the fighter.
const field = (w, places) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const [id, q, r] of places) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
// The loft 3 feet up over `cells` (pairs), in the dark, so that under the `light` sight rule the party (no darkvision, no light) never makes it out, and on it at `at` a creature the party cannot
// know of. (Under `rooms` a party creature standing within a step of a level reveals its room, so a loft less than 5 feet over the ground it is put on is revealed by arriving, in every world.)
const loft = (cells, at, who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of cells) { assert.ok(s.map.levels[0].tiles[`${q},${r}`], `there is ground under ${q},${r}`); tiles[`${q},${r}`] = { t: "stone" }; }
  s.map.levels.push({ id: "loft", name: "Loft", z: 3, light: "dark", tiles });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { ...at, z: 3 }, name: "Lurker" });
  const foe = byName(w, "Lurker");
  assert.deepEqual(foe.pos, { ...at, z: 3 }, "the creature stands on the loft");
  assert.ok(unknown(s, foe), "and the party does not know of it");
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};
const happened = (res) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the loft is there");
  assert.ok(!s.map.seen?.tiles?.loft?.length, "and the party never made it out");
  for (const e of Object.values(s.entities)) if (e.side === "party") assert.deepEqual(e.senses ?? {}, {}, "no darkvision in the party");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has none");
  const foe = byName(res.hidden.w, "Lurker");
  if (foe) assert.ok(unknown(s, foe), "the creature on it is still one the party does not know of");
  assert.ok(!/has not made out/.test(JSON.stringify(res.hidden.raw.Pat)), "only the DM is told of the loft");
};
const dmTold = (res) => res.hidden.raw.dm.some((m) => /a floor the party has not made out/.test(JSON.stringify(m)));
const band = (qs, rs) => qs.flatMap((q) => rs.map((r) => [q, r]));

// The fighter rides a horse of the party's (the DM mounts it) at column 3.
const mounted = (w) => {
  w.must({ type: "spawn", monster: "riding-horse", at: { q: 3, r: 0 }, name: "Horse" });
  const h = byName(w, "Horse");
  Object.assign(h, { side: "party", hp: 500, maxHp: 500 });
  w.horse = h.id;
  w.must({ type: "mount", actor: "fighter", mount: h.id });
  assert.equal(w.state.entities.fighter.riding?.on, h.id);
};
const horseCells = (w) => { const h = w.state.entities[w.horse], G = gridOf(w.state.map); return new Set(footprint(h, h.pos, G).map((f) => col(f))); };

// W111 (1): the fighter's player gets down at a space 5 feet from the horse, under the loft. With the loft read there the dismount was refused in the neutral words where with none it went.
for (const who of WHO) test(`a rider gets down at a space it names under a loft not revealed 3 feet up, ${said(who)} on the loft, as with no loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, [["fighter", 2, 0], ["wizard", -3, 0], ["rogue", -4, 4], ["cleric", -3, 1]]);
      mounted(w);
      w.to = [...horseCells(w)].map((k) => k.split(",").map(Number)).map(([q, r]) => ({ q: q + 1, r })).find((h) => !horseCells(w).has(col(h)));
      w.putIn();
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "dismount", actor: "fighter", to: w.to }), allowError: true },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } },
    ],
  }, {
    hide: (w) => loft([[w.to.q, w.to.r], [w.to.q + 1, w.to.r], [w.to.q + 2, w.to.r]], { q: w.to.q + 2, r: w.to.r }, who)(w),
    plain: (w) => burn(w),
  });
  happened(res);
  for (const world of [res.hidden, res.plain]) assert.deepEqual(world.w.state.entities.fighter.pos, { ...world.w.to, z: 0 }, "the rider got down where it named in both worlds");
  assert.ok(dmTold(res), "the DM is told of the loft");
});

// W111 (2), an automatic place: the DM knocks the horse Prone and the fighter fails its save, so it falls off into the nearest space within 5 feet of the horse. Every such space is under the loft
// (it covers the ground around the horse, not the horse). With the loft read there the fighter found no space and stayed on, where with none it fell off.
for (const who of WHO) test(`a rider put off its mount lands in the nearest space as with no loft, the ground about the mount under a loft not revealed 3 feet up, ${said(who)} on the loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, [["fighter", 2, 0], ["wizard", -6, 0], ["rogue", -7, 4], ["cleric", -6, 1]]);
      mounted(w);
      w.state.entities.fighter.saveBonus = { dex: -50 };
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "condition", actor: w.horse, condition: "prone" }) },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } },
    ],
  }, {
    hide: (w) => { const own = horseCells(w), G = gridOf(w.state.map); loft(G.range({ q: 3, r: 0 }, 3).filter((h) => !own.has(col(h))).map((h) => [h.q, h.r]), { q: 3, r: 3 }, who)(w); },
    plain: (w) => burn(w),
  });
  happened(res);
  for (const world of [res.hidden, res.plain]) {
    assert.ok(!world.w.state.entities.fighter.riding, "the fighter fell off in both worlds");
    assert.ok(world.w.state.entities.fighter.cond.prone, "and is Prone");
  }
  assert.deepEqual(res.hidden.w.state.entities.fighter.pos, res.plain.w.state.entities.fighter.pos, "in the same space");
  assert.ok(dmTold(res), "the DM is told of the loft");
});

// W111 (2), an automatic place: a Tsunami's wall (put in as a cast leaves it, a foe's, the same in both worlds) carries the fighter west. The ground it is carried over is under the loft. With the loft
// read there the fighter was left behind (no room), where with none it was carried along.
const WAVE = [{ save: "str", onFail: [{ damage: "5d10", type: "bludgeoning" }] }];
const wall = (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 10, r: 0 }, name: "Caster" });
  const g = byName(w, "Caster");
  Object.assign(g, { hp: 500, maxHp: 500 });
  const fx = startEffect(w.state, { name: "Tsunami", spell: "tsunami", source: g.id, conc: true, duration: "6 rounds", level: 8 });
  const G = gridOf(w.state.map), hexes = [];
  for (let q = 4; q <= 8; q++) for (let r = -4; r <= 4; r++) hexes.push(col({ q, r }));
  fx.zone = { area: { shape: "line", size: 45, width: 25, height: 100, placed: true }, on: [], once: "round", drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 }, spare: [], hexes, origin: { q: 6, r: 0, z: 0 }, steps: structuredClone(WAVE), src: { name: "Tsunami", dc: 14, range: 5280 }, last: {} };
  assert.ok(G);
};
const toCaster = (w) => { const g = byName(w, "Caster"); w.must({ type: "endTurn", actor: current(w.state) }); for (let i = 0; i < 30 && current(w.state) !== g.id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), g.id); };
for (const who of WHO) test(`a Tsunami carries a party creature over ground under a loft not revealed 3 feet up as with no loft, ${said(who)} on the loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      field(w, [["fighter", 6, 1], ["wizard", -9, 0], ["rogue", -9, 4], ["cleric", -9, 1]]);
      w.state.entities.fighter.saveBonus = { str: -50 };
      wall(w);
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 11 });
    },
    steps: [toCaster],
  }, { hide: loft([...band([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5], [0, 1, 2]), [0, 12]], { q: 0, r: 12 }, who), plain: (w) => burn(w) });      // the creature on a piece of the loft out of the wall's way and out of the fight
  happened(res);
  const at = res.plain.w.state.entities.fighter.pos;
  assert.ok(at.q < 6, "the fighter was carried west");
  assert.deepEqual(res.hidden.w.state.entities.fighter.pos, at, "to the same space in both worlds");
});
