// #2047 (KT50 dress rehearsal, finding 1): sight passed through floors. Under the sight rules `los` and `light` the party was sent the rooms of other levels, and toasted "The party sees ...", as soon as a line
// ran across the ground floor to a room under it (sight.js `sightline`, which stopped a line between two heights only by a floor in the column of its lower end). The hidden thing is a cellar 30 feet under
// the yard, a room not revealed, under a hole in the ground a few hexes from the party: it is there in one world and not in the other (the hole is in both, so the ground the party sees is one). The party
// walks about the yard, never to the rim of the hole, and a player's check is sent last, so that the rolls after it are compared too. Whatever the party is sent (its map, the rooms it is toasted of, the creatures it sees,
// what it remembers) must be the same bytes in both worlds, under `los` and under `light`. A Lurker (a creature the party does not know of) stands in the cellar in the hidden world, alive, dead, or nobody.
// Each fails with sight.js `floorOnLine` taken out (`between` always false). Pinned with it in: `packages/rules/test/sight-floors.test.js`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const around = (q, r, n) => { const out = []; for (let dq = -n; dq <= n; dq++) for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) out.push([q + dq, r + dr]); return out; };
const HOLE = around(7, 0, 1);       // seven hexes of the yard the ground has no tile on, in both worlds
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };

// An open yard of grass with a hole in it, the party at the west end of it, Pat's.
const yard = (sight) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  for (const [q, r] of HOLE) delete lv.tiles[`${q},${r}`];
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: sight });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -1, 1], ["rogue", -2, 2], ["cleric", -1, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
};
// The cellar under the hole, and `who` in it.
const cellar = (who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of HOLE) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "cellar", name: "Cellar", z: -30, tiles });
  s.map.regions.push({ id: "cellarroom", name: "The cellar", level: "cellar", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker");
  foe.pos = { q: 7, r: 0, z: -30 };
  delete foe.hidden;      // the room not revealed is what hides it, not the DM
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const walk = (id, q, r) => ({ by: "dm", act: { type: "place", actor: id, to: { q, r } } });

for (const sight of ["los", "light"]) for (const who of ["alive", "dead", "nobody"]) {
  test(`a cellar under a hole across the yard (${who} in it) is sent to nobody under ${sight}: the same as with no cellar`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { yard(sight)(w); w.putIn(); },
      steps: [check, walk("wizard", 1, 0), check, walk("fighter", 2, -1), walk("rogue", 3, 1), check, walk("wizard", 3, 0), check, walk("cleric", 0, 0), check],
    }, { hide: cellar(who), plain: burn });
    const s = res.hidden.w.state;
    assert.equal(s.map.levels[1]?.id, "cellar", "the hidden case happened: the level is there");
    assert.equal(s.map.regions.find((r) => r.id === "cellarroom").revealed, false, "and no player was sent the room");
    assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
    const foe = byName(res.hidden.w, "Lurker");
    if (who === "nobody") assert.equal(foe, undefined);
    else { assert.ok(foe && unknown(s, foe), "the creature in the cellar is one the party does not know of"); assert.equal(foe.dead === true, who === "dead"); }
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("The cellar"), "Pat is told nothing of the room");
  });
}
