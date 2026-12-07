// #1438 (DEBT T198): every reader of "is it in the area" stops at a floor between a place and the area's point of origin, read on the real map. A level the players are not sent (a loft in a room the DM has not
// revealed) can be that floor. Here Pat's wizard lays Darkness at a point 8 feet over ground the players are sent; in the hidden world that point is on a loft not revealed, in the plain world it is in the air.
// The fighter stands on the ground under the point, and Pat then aims Dispel Magic at the ground there. Whatever the floor does to the Darkness (the ground under it lit or dark, the Dispel reaching it or not)
// must be sent the same in both worlds. On the base of #1438 it was: Dispel Magic judged columns only. With #1438's floor test read on the real map, the hidden world's Darkness was left and the plain world's
// ended (the test fails at the dispel step without `dispelArea`'s `sentGround`); now a player's dispel reads the floor on the ground players are sent, and the DM alone is told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4 };
const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];
const field = (w, sight = null) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });
  w.must({ type: "setting", key: "autoEngage", value: false });
  if (sight) w.must({ type: "setting", key: "sight", value: sight });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 5, 5], ["rogue", -4, 4], ["cleric", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, "darkness", "dispel-magic"], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
};
const loft = (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of around(5, 0)) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
};

test("Darkness laid at a point on a loft not revealed, and Dispel Magic aimed at the ground under it, are sent the same as the point in the air", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "darkness", slot: 2, hex: { q: 5, r: 0, z: 8 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: 5, r: 0 } } },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 5, r: 0, z: 0 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft, plain: () => {} });
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  for (const world of [res.hidden, res.plain]) assert.ok(!world.w.state.effects.some((x) => x.spell === "darkness"), "the Darkness was laid and then dispelled in both worlds: a player's dispel is judged on the ground players are sent");
  assert.ok(res.hidden.raw.dm.some((m) => /a floor of a level the party has not made out/.test(JSON.stringify(m))), "the DM alone is told the floor should have kept it");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("has not made out"), "Pat is not");
});

// DEBT T200: the leak #1438 leaves. Under the `light` sight rule the party remembers the ground it sees lit, and magical Darkness lets nothing light the ground under it (terrain.js `darkAt`). Since #1438 that
// ground is not in a Darkness whose point is on a floor over it, read on the real map: in the hidden world the loft not revealed is that floor and the ground under it is lit and seen; in the plain world it is
// dark. Pat is sent different ground at the cast (`patch.sight.now.ground`). The same holds for every reader of an area on the real map (zones.js `holds` since #1433, `beside`, `inBody`, and terrain.js's
// obscurement, Silence and Difficult Terrain since #1438) when a party creature is on the other side of a level players are not sent. terrain.js cannot read what players are sent (vision.js imports it).
test("Darkness at a point on a loft not revealed, under the light sight rule: the ground under it is sent the same as under a point in the air", { todo: "DEBT T200: a level not sent is a floor to a lasting area" }, () => {
  twin({
    players: ["Pat"],
    setup(w) { field(w, "light"); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "darkness", slot: 2, hex: { q: 5, r: 0, z: 8 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft, plain: () => {} });
});
