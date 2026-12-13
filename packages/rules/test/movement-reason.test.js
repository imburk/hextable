// Why a move in a fight is "Too far" (#1742, playtest PK1). A place within the creature's movement in a straight line that a wall or a door puts out of reach is refused as that, with the
// length of the way round where there is one. A player is answered on the map players are sent (world.js `knownMap`, `barredWay`): a door not yet found is the wall it passes for, and a wall
// or ground they are not sent changes no word of the refusal. The DM is answered on the map as it is. The twins are in packages/server/test/twin-worlds.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { barredWay, knownMap } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const W = (a, b, id = "w") => ({ id, level: "ground", kind: "wall", a, b });
// A north-south line just east of hex 0,0, from the top of the map to the bottom, but for the 3 ft between 0,0 and 1,0.
const SIDES = [W([1.25, -100], [1.25, -1.5], "north"), W([1.25, 1.5], [1.25, 100], "south")];
const GAP = { a: [1.25, -1.5], b: [1.25, 1.5] };
const door = (def, state) => ({ id: "door", def, level: "ground", at: { q: 0, r: 0 }, seg: GAP, state });
// The hexes south of the fighter's row: a room the party has not explored, in the scenes that name it.
const VAULT = H.range({ q: 0, r: 0 }, 6).filter((h) => h.r >= 1).map(H.col);
// A stone floor 6 hexes round 0,0, the fighter (Pat's, Speed 30) at 0,0 on its turn in a fight with a goblin far off. `move`: the feet it has left. `vault`: the room to the south is not revealed.
function scene({ walls = [], objects = [], vault = false, move } = {}) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls, objects,
    regions: vault ? [{ id: "vault", name: "Vault", level: "ground", hexes: VAULT, revealed: false }] : [] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -3, 0], ["cleric", -3, -1], ["wizard", -4, 0]]) must(s, { type: "place", actor: id, to: { q, r } });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: -5 } });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 12 && current(s) !== "fighter"; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), "fighter");
  if (move !== undefined) s.encounter.budget.move = move;
  for (const g of s.map.regions) g.revealed = false;          // the fight's start showed the room: it is one the party has not explored
  return s;
}
// The refusal of the fighter's move to `to`, which changes nothing.
const refusal = (s, to, ctx = PAT) => {
  const before = JSON.stringify(s), r = apply(s, { type: "move", actor: "fighter", to }, ctx);
  assert.equal(r.ok, false, "the move should have been refused");
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
  return r.error;
};

test("a place 5 ft off behind a closed door, with no way round, is refused as the door in the way", () => {
  const s = scene({ walls: SIDES, objects: [door("door-wooden", "closed")] });
  assert.equal(refusal(s, { q: 1, r: 0 }), "Too far. Brenna has 30 ft of movement left. The wooden door is in the way.");
  assert.equal(refusal(s, { q: 1, r: 0 }, DM), "Too far. Brenna has 30 ft of movement left. The wooden door is in the way.");
  must(s, { type: "use", actor: "fighter", object: "door", verb: "open" }, PAT);
  must(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);      // and with the door open it walks through
});

test("a place behind a wall is refused as the wall in the way, with the length of the way round it", () => {
  const s = scene({ walls: [W([1.25, -10], [1.25, 2.2])], move: 15 });
  assert.equal(refusal(s, { q: 2, r: 0 }), "Too far. Brenna has 15 ft of movement left. A wall is in the way: the way round it is 20 ft.");
  s.encounter.budget.move = 20;
  must(s, { type: "move", actor: "fighter", to: { q: 2, r: 0 } }, PAT);      // the way round is as long as the refusal said
  assert.equal(s.encounter.budget.move, 0);
});

test("a wall and a door that each close the way are named together", () => {
  // A gate across the whole hall with a wall behind it: opening the gate alone, or taking the wall alone away, lets nobody through.
  const s = scene({ walls: [W([1.3, -100], [1.3, 100], "behind")], objects: [{ ...door("door-wooden", "closed"), seg: { a: [1.25, -100], b: [1.25, 100] } }] });
  assert.equal(refusal(s, { q: 1, r: 0 }), "Too far. Brenna has 30 ft of movement left. A wall and a door are in the way.");
});

test("a place that is simply too far is refused in the old words, walls or none", () => {
  const open = scene({ move: 15 });
  assert.equal(refusal(open, { q: 4, r: 0 }), "Too far. Brenna has 15 ft of movement left.");
  const walled = scene({ walls: [W([1.25, -10], [1.25, 2.2])], move: 5 });
  assert.equal(refusal(walled, { q: 2, r: 0 }), "Too far. Brenna has 5 ft of movement left.", "10 ft off in a straight line with 5 ft left: no wall is why");
  assert.equal(barredWay(walled, walled.entities.fighter, "2,0,0", knownMap(walled)), null);
});

test("a secret door is a wall to a player and a door to the DM", () => {
  const s = scene({ walls: SIDES, objects: [door("secret-door", "secret")] });
  const told = refusal(s, { q: 1, r: 0 });
  assert.equal(told, "Too far. Brenna has 30 ft of movement left. A wall is in the way.");
  assert.ok(!/door/i.test(told), "the player is told of no door");
  assert.equal(refusal(s, { q: 1, r: 0 }, DM), "Too far. Brenna has 30 ft of movement left. The secret door is in the way.");
  // The map the refusal was judged on holds the door as a piece of wall and as no object.
  const K = knownMap(s);
  assert.deepEqual(K.objects, []);
  assert.ok(K.walls.some((w) => w.id === "door" && w.kind === "wall"));
  // Found, it is a door to the player too.
  s.map.objects[0].state = "closed";
  assert.equal(refusal(s, { q: 1, r: 0 }), "Too far. Brenna has 30 ft of movement left. The secret door is in the way.");
});

test("the way round is measured on what players are sent: a shorter way through a room not explored, and a wall in it, change no word", () => {
  const HIDDEN = W([0, 3.5], [0, 100], "hw");      // in the room: it closes the short way through it
  const words = [];
  for (const extra of [[], [HIDDEN]]) {
    const s = scene({ walls: [W([1.25, -10], [1.25, 2.2]), ...extra], vault: true, move: 15 });
    words.push(refusal(s, { q: 2, r: 0 }));
    // The DM is told the way as it is: 20 ft through the room, or 30 ft round by the north with the room walled.
    assert.equal(refusal(s, { q: 2, r: 0 }, DM), `Too far. Brenna has 15 ft of movement left. A wall is in the way: the way round it is ${extra.length ? 30 : 20} ft.`);
    assert.ok(!knownMap(s).walls.some((w) => w.a[0] === 0), "no piece of the wall in the room is on the players' map");
  }
  assert.equal(words[0], "Too far. Brenna has 15 ft of movement left. A wall is in the way: the way round it is 30 ft.");
  assert.equal(words[1], words[0]);
});

test("a wall on ground players are not sent is never the reason a player is given", () => {
  // The only wall crosses the room not explored, and the place is beyond it, 10 ft off: nothing the players are sent is in the way.
  const s = scene({ walls: [W([-100, 6.5], [100, 6.5], "hw")], vault: true });
  assert.equal(barredWay(s, s.entities.fighter, "0,2,0", knownMap(s)), null);
  assert.equal(refusal(s, { q: 0, r: 2 }), "Too far. Brenna has 30 ft of movement left.");
  assert.equal(refusal(s, { q: 0, r: 2 }, DM), "Too far. Brenna has 30 ft of movement left. A wall is in the way.");
});
