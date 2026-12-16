// A view of a fight sends the arena as the hexes of it that players are sent of the map (view.js `viewEncounter`). It reads the shown map once for all of them
// (it used to ask for it again for each hex, and building its signature was the cost of a step: #1866); what is sent must not change, so this builds a fight
// with a large arena, under each sight rule, and checks the arena a player is sent against the tiles of the map they are sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { playerView, view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };

for (const rule of ["rooms", "los", "light"]) {
  test(`the arena of a large fight, under ${rule}, is the hexes of it that are sent of the map`, () => {
    const s = newGame(7);
    assert.ok(apply(s, { type: "setting", key: "sight", value: rule }, DM).ok);
    const at = s.map.starts?.[0] ?? { q: 0, r: 0 };
    assert.ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: at.q + 2, r: at.r } }, DM).ok);
    const res = apply(s, { type: "startEncounter", center: at, radius: 12 }, DM);
    assert.ok(res.ok, res.error);
    assert.ok(Object.keys(s.encounter.arena).length > 100, "a large arena");
    for (const v of [playerView(s), view(s, PAT)]) {
      const sent = new Set(v.map.levels.flatMap((l) => Object.keys(l.tiles)));
      const want = Object.keys(s.encounter.arena).filter((k) => sent.has(k)).sort();
      assert.ok(want.length > 0, "some of the arena is sent");
      assert.deepEqual(Object.keys(v.encounter.arena).sort(), want);
      assert.ok(Object.values(v.encounter.arena).every((x) => x === 1));
    }
  });
}
