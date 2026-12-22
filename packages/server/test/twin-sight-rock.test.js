// #2056 (KT51 dress rehearsal, finding 1): under the sight rules `los` and `light` sight left a level through its rock. A line between two levels was stopped by a floor tile (#2047) and by nothing where
// the level had no tile, so a hero in a cellar was sent, and toasted of, the rooms of the level under it that no cellar tile lies over. The hidden thing is a crypt 60 feet down, a room not revealed,
// beside the cellar the party stands in and not under it: it is there in one world and not in the other. Two shapes of it:
//   `roofed`: the yard's ground is over the cellar and the crypt alike (the rock rule: the cellar's height is solid where the cellar has no tile and the column is not open, sight.js `opening`);
//   `walled`: no ground is over the crypt or beside the cellar (the column is open to the sky, as the edge of a roof is), and the cellar has a wall on its edge (a wall of a level at or below the ground stands on rock, `stopped` `deep`).
// The party walks about the cellar, to its edge over the crypt, and a player's check is sent last so the rolls after it are compared too. Whatever the party is sent must be the same bytes in both worlds,
// under `los` and under `light`, with a Lurker in the crypt alive, dead, or nobody. Each fails with its guard out (`roofed`: the loop over the levels in `floorOnLine`; `walled`: `deep` false).
// Pinned with them in: `packages/rules/test/sight-rock.test.js`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gridOf } from "../../rules/src/grid.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const around = (q, r, n) => { const out = []; for (let dq = -n; dq <= n; dq++) for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) out.push([q + dq, r + dr]); return out; };
const CELLAR = around(0, 0, 2), CRYPT = around(4, 0, 1), OPEN = around(2, 0, 4);
const dist = ([q, r]) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };

// A yard of grass, a cellar 30 feet under it that the party stands in (a room players are sent), Pat's. `walled`: the ground over and round the cellar is gone, and the cellar's edge is walled.
const keep = (sight, shape) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  for (const [q, r] of CRYPT) assert.ok(lv.tiles[`${q},${r}`], "the yard is over where the crypt will be");
  if (shape === "walled") for (const [q, r] of OPEN) delete lv.tiles[`${q},${r}`];
  s.map.walls = [];
  s.map.objects = [];
  const tiles = {};
  for (const [q, r] of CELLAR) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "cellar", name: "Cellar", z: -30, tiles });
  s.map.regions.push({ id: "cellarroom", name: "The cellar", level: "cellar", hexes: Object.keys(tiles), revealed: true });
  if (shape === "walled") {
    const G = gridOf(s.map);
    for (const [q, r] of CELLAR) for (const n of G.neighbors({ q, r })) {
      if (dist([n.q, n.r]) <= 2) continue;
      const c = G.center(n), cs = G.corners({ q, r }, 1).slice().sort((x, y) => Math.hypot(x[0] - c[0], x[1] - c[1]) - Math.hypot(y[0] - c[0], y[1] - c[1]));
      s.map.walls.push({ id: `w${q},${r},${n.q},${n.r}`, level: "cellar", a: cs[0], b: cs[1], kind: "wall" });
    }
  }
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: sight });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -1, 1], ["rogue", -2, 2], ["cleric", -1, 0]]) { w.must({ type: "place", actor: id, to: { q, r, z: -30 } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
};
// The crypt beside the cellar and under none of it, and `who` in it.
const crypt = (who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of CRYPT) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "crypt", name: "Crypt", z: -60, tiles });
  s.map.regions.push({ id: "cryptroom", name: "The crypt", level: "crypt", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker");
  foe.pos = { q: 4, r: 0, z: -60 };
  delete foe.hidden;      // the room not revealed is what hides it, not the DM
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const walk = (id, q, r) => ({ by: "dm", act: { type: "place", actor: id, to: { q, r, z: -30 } } });

for (const shape of ["roofed", "walled"]) for (const sight of ["los", "light"]) for (const who of ["alive", "dead", "nobody"]) {
  test(`a crypt beside the cellar the party is in, with no cellar tile over it (${shape}, ${who} in it), is sent to nobody under ${sight}: the same as with no crypt`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { keep(sight, shape)(w); w.putIn(); },
      steps: [check, walk("wizard", 2, 0), check, walk("fighter", 2, -1), walk("rogue", 1, 1), check, walk("cleric", 2, -2), walk("wizard", 1, 0), check, walk("rogue", 0, 2), check],
    }, { hide: crypt(who), plain: burn });
    const s = res.hidden.w.state;
    assert.equal(s.map.levels.at(-1).id, "crypt", "the hidden case happened: the level is there");
    assert.equal(s.map.regions.find((r) => r.id === "cryptroom").revealed, false, "and no player was sent the room");
    assert.ok(!res.plain.w.state.map.levels.some((l) => l.id === "crypt"), "the plain world has no such level");
    assert.deepEqual(s.entities.fighter.pos, { q: 2, r: -1, z: -30 }, "the party stood at the cellar's edge over it");
    const foe = byName(res.hidden.w, "Lurker");
    if (who === "nobody") assert.equal(foe, undefined);
    else { assert.ok(foe && unknown(s, foe), "the creature in the crypt is one the party does not know of"); assert.equal(foe.dead === true, who === "dead"); }
    assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("The crypt"), "Pat is told nothing of the room");
  });
}
