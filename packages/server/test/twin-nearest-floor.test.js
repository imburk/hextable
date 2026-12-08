// #1499 (DEBT W115): `nearestFree` reads the room over the spot it finds on the tiles players are sent, so a creature it puts aside may stand under a floor they are not sent, and the DM alone is told
// (`nearestFloorNote`). The twin: a creature of the party falls into a pit whose landing is taken, so it is put in the nearest space of the cellar. In the hidden world a loft 3 feet over every such space is a
// level never made out (dark, under the `light` sight rule); in the plain world there is none. Players are sent the same bytes in both; the DM is told of the loft in the hidden world only.
// Fails with the call to `nearestFloorNote` taken out of resolve.js `fall` (the DM is not told).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { twin } from "./twin.js";

const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const ring = H.range({ q: 1, r: 0 }, 1).filter((h) => H.dist(h, { q: 1, r: 0 }) === 1);
const NOTE = /a floor the party has not made out \(another level\) is less than its height over it/;

test("a party creature that falls into a pit whose landing is taken is put in the nearest space as with no loft over it, and only the DM is told of the loft", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(6) }, { id: "cellar", name: "Cellar", z: -40, tiles: tiles(6) }];
      w.must({ type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, regions: [], objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 60 }] }) });
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" });
      w.state.map.seen = { tiles: { ground: Object.keys(tiles(6)), cellar: Object.keys(tiles(6)) }, objects: {}, at: {} };
      for (const e of Object.values(w.state.entities)) e.senses = {};
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      w.must({ type: "place", actor: "fighter", to: { q: -2, r: 0 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0, z: -40 }, name: "Holder" });
      assert.equal(byName(w, "Holder").pos.z, -40, "a goblin stands in the cellar under the pit");
      w.putIn();
    },
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: 0 } } }, { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } }],
  }, {
    hide: (w) => w.state.map.levels.push({ id: "loft", name: "Loft", z: -37, light: "dark", tiles: Object.fromEntries(ring.map((h) => [H.col(h), { t: "stone" }])) }),
    plain: () => {},
  });
  const [hid, pln] = [res.hidden.w, res.plain.w];
  assert.equal(hid.state.map.levels.length, 3, "the hidden case happened: the loft is there");
  assert.ok(!hid.state.map.seen.tiles.loft, "and the party never made it out");
  assert.equal(pln.state.map.levels.length, 2, "the plain world has none");
  const at = pln.state.entities.fighter.pos;
  assert.equal(at.z, -40, "the fighter fell to the cellar");
  assert.equal(H.dist(at, { q: 1, r: 0 }), 1, "into the nearest space, beside the goblin");
  assert.deepEqual(hid.state.entities.fighter.pos, at, "the same space in both worlds");
  assert.ok(hid.raw.dm.some((m) => NOTE.test(JSON.stringify(m))), "the DM is told of the loft");
  assert.ok(!pln.raw.dm.some((m) => NOTE.test(JSON.stringify(m))), "and not with none");
  assert.ok(!NOTE.test(JSON.stringify(hid.raw.Pat)) && !/has not made out/.test(JSON.stringify(hid.raw.Pat)), "the player is told nothing of it");
});
