// #1448 (DEBT T207): a foe in the air over a loft in a room not revealed is judged by the ground players are sent under it, as if there were no loft (space.js `concealed`, `unseenCreature`), so the loft's
// existence is not told by the foe's absence. A foe standing on the loft stays unseen; a flyer over a room not revealed stays unseen, loft or none; `unseenAt`, the answer for a position that is asked about, is unchanged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { concealed, unseenAt } from "../src/space.js";
import { unknown } from "../src/vision.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const CELLS = ["5,0", "6,0", "4,0"];
// A game with one foe at `z` over 5,0 and a loft 8 feet up over CELLS in a region revealed or not (`loft`: "none", "hidden", "shown"); the ground's own region is revealed unless `ground` is "hidden".
function room({ z, loft = "hidden", ground = "shown", monster = "goblin-warrior" }) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["5,0", "6,0", "4,0", "3,0"], revealed: ground === "shown" });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: loft === "shown" });
  }
  const r = apply(s, { type: "spawn", monster, at: { q: 5, r: 0 }, name: "Foe" }, DM);
  assert.ok(r.ok, r.error);
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: 5, r: 0, z };
  return { s, foe };
}
const sentTo = (s, foe) => !!view(s, PAT).entities[foe.id];

for (const z of [10, 30]) test(`a foe flying ${z} feet over a loft not revealed is sent, as over the ground with no loft`, () => {
  const a = room({ z }), b = room({ z, loft: "none" });
  assert.equal(concealed(b.s.map, b.foe), false);
  assert.equal(concealed(a.s.map, a.foe), false, "judged by the yard under it");
  assert.ok(sentTo(b.s, b.foe) && sentTo(a.s, a.foe));
  assert.equal(unknown(a.s, a.foe), false);
});

test("a foe standing on a loft not revealed is not sent", () => {
  const { s, foe } = room({ z: 8 });
  assert.equal(concealed(s.map, foe), true);
  assert.equal(sentTo(s, foe), false);
});

test("a foe flying over a room not revealed stays unseen, with a loft over it or none", () => {
  for (const loft of ["none", "hidden"]) for (const z of [0, 10, 30]) {
    const { s, foe } = room({ z, loft, ground: "hidden" });
    assert.equal(concealed(s.map, foe), true, `${loft} at ${z}`);
    assert.equal(sentTo(s, foe), false);
  }
});

test("a foe over a loft that is revealed, and a foe on one, are sent", () => {
  for (const z of [8, 10, 30]) { const { s, foe } = room({ z, loft: "shown" }); assert.equal(concealed(s.map, foe), false, `at ${z}`); assert.ok(sentTo(s, foe)); }
});

test("a foe the DM hid or that is hiding stays concealed in the air as on the ground", () => {
  const { s, foe } = room({ z: 10 });
  foe.hidden = true; assert.equal(concealed(s.map, foe), true);
  delete foe.hidden; foe.hiding = true; assert.equal(concealed(s.map, foe), true);
});

test("`unseenAt`, asked of a position, still reads the level under it", () => {
  const { s } = room({ z: 10 });
  assert.equal(unseenAt(s.map, { q: 5, r: 0, z: 10 }), true);
  assert.equal(unseenAt(s.map, { q: 5, r: 0, z: 0 }), false);
  assert.equal(unseenAt(s.map, { q: 3, r: 0, z: 10 }), false);
});

// A creature level with the loft: one that can fly is in the air there, as it would be with no loft; one that cannot is standing on the loft.
test("a foe that can fly, level with a loft not revealed, is sent as with no loft; one that walks, and a flyer that cannot hold itself up, are not", () => {
  const plain = room({ z: 8, loft: "none", monster: "animated-flying-sword" });
  assert.equal(concealed(plain.s.map, plain.foe), false);
  const a = room({ z: 8, monster: "animated-flying-sword" });
  assert.ok((a.foe.speeds.fly ?? 0) > 0);
  assert.equal(concealed(a.s.map, a.foe), false, "level with the loft, in the air");
  assert.ok(sentTo(a.s, a.foe));
  const walker = room({ z: 8 });
  assert.equal(concealed(walker.s.map, walker.foe), true, "a creature that walks there stands on the loft");
  delete a.foe.hover;
  assert.equal(concealed(a.s.map, a.foe), false, "a flyer with no hover, awake");
  a.foe.cond = { prone: true };
  assert.equal(concealed(a.s.map, a.foe), true, "a Prone flyer is down on the loft");
  a.foe.hover = true;
  assert.equal(concealed(a.s.map, a.foe), false, "unless it hovers");
  a.foe.cond = {};
  a.foe.hp = 0;
  assert.equal(concealed(a.s.map, a.foe), true, "a flyer that is down lies on it");
  const hid = room({ z: 8, monster: "animated-flying-sword", ground: "hidden" });
  assert.equal(concealed(hid.s.map, hid.foe), true, "over a room not revealed it stays unseen, level with the loft too");
});
