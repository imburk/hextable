// #1449 (DEBT T209): the engine's readers of a foe's own position ask `unseenCreature` of it, as `concealed` does since #1448, so a foe flying over, or level with, a loft in a room not revealed is where
// players are sent it: in the fight that begins round it (resolve.js `startEncounter`), the foe a walker stops short of (movement.js, `autoEngage`), and the foe the trail of one brought up to a fight
// leads away from (world.js `catchUp`, `bringIn`). Each is held to what the same table does with no loft. A foe standing on the loft, and a flyer over a room not revealed, stay out as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
// An open field with the wizard at `wizard` and the fighter at `fighter` (the others far off), one foe `z` feet up at `at`, and a loft 8 feet up over CELLS in a region revealed or not
// (`loft`: "none", "hidden", "shown"); the ground under it is in a region revealed unless `ground` is "hidden".
function table({ z, at = { q: 5, r: 0 }, loft = "hidden", ground = "shown", monster = "animated-flying-sword", wizard = { q: 0, r: 0 }, fighter = { q: 5, r: 5 } }) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0"], revealed: ground === "shown" });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: loft === "shown" });
  }
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", wizard], ["fighter", fighter], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  must(s, { type: "spawn", monster, at: { q: at.q, r: at.r }, name: "Foe" });
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: at.q, r: at.r, z };
  return { s, foe };
}
const fights = (s, e) => !!s.encounter?.order.some((o) => o.id === e.id);
const begin = (s, radius = 7) => must(s, { type: "startEncounter", center: { q: 4, r: 0 }, radius });
// A fight that is not the DM's call (since #1719 the DM's call brings in what stands where the party has not been shown; a walk, an attack or a cast does not): a goblin in plain view (outside every region), and the wizard
// walks up to it with `autoEngage` on. What stands somewhere not shown stays out of such a fight.
function beginByWalk(s) {
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Bait" });
  must(s, { type: "setting", key: "autoEngage", value: true });
  must(s, { type: "move", actor: "wizard", to: { q: 1, r: 0 } });
  assert.ok(s.encounter, "the walk began a fight");
}
const order = (s) => s.encounter.order.map((o) => [o.id, o.init]);

for (const [z, at] of [[10, { q: 5, r: 0 }], [30, { q: 5, r: 0 }], [8, { q: 4, r: 0 }]]) test(`a foe flying at ${z} feet by a loft not revealed is in the fight that begins there, as with no loft`, () => {
  const a = table({ z, at }), b = table({ z, at, loft: "none" });
  begin(a.s); begin(b.s);
  assert.ok(fights(b.s, b.foe));
  assert.ok(fights(a.s, a.foe), "judged by the yard under it");
  assert.deepEqual(order(a.s), order(b.s), "the same order of initiative");
});

test("a foe standing on a loft not revealed stays out of the fight, and so does a flyer that is down on it", () => {
  const walker = table({ z: 8, monster: "goblin-warrior" });
  beginByWalk(walker.s);
  assert.equal(fights(walker.s, walker.foe), false);
  const prone = table({ z: 8 });
  delete prone.foe.hover; prone.foe.cond = { prone: true };
  beginByWalk(prone.s);
  assert.equal(fights(prone.s, prone.foe), false);
});

test("a foe flying over a room not revealed stays out of the fight, with a loft over it or none", () => {
  for (const loft of ["none", "hidden"]) for (const z of [0, 10, 30]) {
    const { s, foe } = table({ z, loft, ground: "hidden" });
    beginByWalk(s);
    assert.equal(fights(s, foe), false, `${loft} at ${z}`);
  }
});

test("a foe on a loft that is revealed, and one over it, are in the fight", () => {
  for (const z of [8, 10, 30]) { const { s, foe } = table({ z, loft: "shown" }); begin(s); assert.ok(fights(s, foe), `at ${z}`); }
});

// The table's engage distance: 10 feet (the fight is round the walker) and 30 feet (round the walker and the foe).
for (const [z, feet] of [[10, 10], [8, 10], [18, 30]]) test(`a walker stops short of a foe flying at ${z} feet over a loft not revealed, engaging at ${feet} feet, where it stops with no loft`, () => {
  const walk = (loft) => {
    const { s, foe } = table({ z, loft });
    must(s, { type: "setting", key: "engageRange", value: feet });
    must(s, { type: "setting", key: "autoEngage", value: true });
    must(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } });
    return { s, foe };
  };
  const a = walk("hidden"), b = walk("none");
  assert.ok(fights(b.s, b.foe));
  assert.ok(fights(a.s, a.foe), "the walk began a fight with the flyer");
  assert.deepEqual(a.s.entities.wizard.pos, b.s.entities.wizard.pos, "where it stops with no loft");
  assert.deepEqual(a.s.encounter.center, b.s.encounter.center);
  assert.equal(a.s.encounter.radius, b.s.encounter.radius);
});

test("a walker walks on past a foe standing on a loft not revealed", () => {
  const { s, foe } = table({ z: 8, monster: "goblin-warrior" });
  must(s, { type: "setting", key: "autoEngage", value: true });
  must(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } });
  assert.equal(s.encounter, null);
  assert.deepEqual(s.entities.wizard.pos, { q: 3, r: 0, z: 0 });
  assert.equal(foe.pos.z, 8);
});

// One brought up from the north to its leader at 2,0: the trail leads away from the nearest foe the party may know of, so with the flyer counted it lands behind the leader (1,0), and with no foe
// counted north of it (2,-1).
const BEHIND = { wizard: { q: 2, r: 0 }, fighter: { q: 2, r: -4 } };
for (const [z, at] of [[10, { q: 5, r: 0 }], [30, { q: 5, r: 0 }], [8, { q: 4, r: 0 }]]) {
  test(`a follower is brought up behind its leader, away from a foe flying at ${z} feet by a loft not revealed, as with no loft`, () => {
    const land = (loft) => { const { s } = table({ z, at, loft, ...BEHIND }); must(s, { type: "follow", actor: "fighter", leader: "wizard" }); begin(s, 3); return s.entities.fighter.pos; };
    assert.deepEqual(land("none"), { q: 1, r: 0, z: 0 });
    assert.deepEqual(land("hidden"), { q: 1, r: 0, z: 0 });
  });
  test(`a party member brought into a fight lands behind the party, away from a foe flying at ${z} feet by a loft not revealed, as with no loft`, () => {
    const land = (loft) => { const { s } = table({ z, at, loft, ...BEHIND }); begin(s, 3); must(s, { type: "joinFight", who: ["fighter"] }); assert.ok(fights(s, s.entities.fighter)); return s.entities.fighter.pos; };
    assert.deepEqual(land("none"), { q: 1, r: 0, z: 0 });
    assert.deepEqual(land("hidden"), { q: 1, r: 0, z: 0 });
  });
}

// Not asked of the DM's call, which since #1719 brings the foe on the loft in: the trail is laid out before that, as the foes the party may know of leave it (world.js `catchUp`), so the one brought up still lands
// where it lands with no foe counted (north of its leader, 2,-1), as it did.
test("a foe standing on a loft not revealed sets no trail: the one brought up lands as with no foe at all", () => {
  const { s, foe } = table({ z: 8, monster: "goblin-warrior", ...BEHIND });
  must(s, { type: "follow", actor: "fighter", leader: "wizard" });
  begin(s, 3);
  assert.ok(fights(s, foe), "the DM's call brought it in");
  assert.deepEqual(s.entities.fighter.pos, { q: 2, r: -1, z: 0 });
});
