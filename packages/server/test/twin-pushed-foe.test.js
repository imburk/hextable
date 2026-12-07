// #1447 (DEBT W113): a visible foe the engine puts somewhere is judged for the room over the ground on the tiles players are sent (`world.js` `overFor`), as a party creature is since #1444. Before
// #1444 no floor over a place to stand was read at all; #1444 read it on the real map for every creature not the party's, so a goblin the party sees, pushed aside by a Wall of Stone, avoided ground
// under a loft the party has never made out and landed elsewhere than with no loft, which the players see. Each twin has, in the hidden world, a dark loft 3 feet over the ground beside the wall (the
// `light` sight rule: the party never makes it out) and a creature on a piece of it out of the way, which the party cannot know of (alive, dead or absent); the plain world has neither and burns the
// creature's id. Each fails with the guard out (`overFor` reading the real map for a creature not the party's).
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const WHO = ["alive", "dead", "nobody"];
const said = (who) => (who === "nobody" ? "nobody" : `a creature ${who}`);
const band = (qs, rs) => qs.flatMap((q) => rs.map((r) => [q, r]));

// Open grass in daylight under the `light` rule, Pat's wizard at the origin with Wall of Stone, and a goblin the party sees standing on the wall's line, (4, 0).
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -3, 2], ["rogue", -4, 4], ["cleric", -1, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "wall-of-stone"], slots: { 5: 3 }, slotsMax: { 5: 3 } });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
};
// The loft 3 feet up over the ground on the caster's side of the wall (columns 2 and 3), dark, with a piece at (0, 12) where the creature the party cannot know of stands.
const loft = (who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of [...band([2, 3], [-4, -3, -2, -1, 0, 1, 2, 3, 4]), [0, 12]]) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 3, light: "dark", tiles });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 12, z: 3 }, name: "Lurker" });
  const foe = byName(w, "Lurker");
  assert.deepEqual(foe.pos, { q: 0, r: 12, z: 3 }, "the creature stands on the loft");
  assert.ok(unknown(s, foe), "and the party does not know of it");
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};

for (const who of WHO) test(`a goblin the party sees, pushed aside by a Wall of Stone onto ground under a loft not revealed 3 feet up, lands as with no loft, ${said(who)} on the loft`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } } },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft(who), plain: (w) => burn(w) });
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the loft is there");
  assert.ok(!s.map.seen?.tiles?.loft?.length, "and the party never made it out");
  for (const e of Object.values(s.entities)) if (e.side === "party") assert.deepEqual(e.senses ?? {}, {}, "no darkvision in the party");
  const at = byName(res.plain.w, "Seen").pos;
  assert.ok(at.q < 4 && at.q >= 2, `the goblin was pushed to the caster's side, onto ground under where the loft is in the hidden world: ${JSON.stringify(at)}`);
  assert.deepEqual(byName(res.hidden.w, "Seen").pos, at, "to the same space in both worlds");
  assert.ok(!unknown(s, byName(res.hidden.w, "Seen")), "a creature the party knows of");
  assert.ok(res.hidden.raw.dm.some((m) => /a floor the party has not made out/.test(JSON.stringify(m))), "the DM is told of the loft");
  assert.ok(!/has not made out/.test(JSON.stringify(res.hidden.raw.Pat)), "only the DM");
});
