// Why a walk outside a fight is refused (#1820, playtest 14 Dec item 9). "Can't get there." had no reason: now it names what the asker may be told, in the words of the fight's refusal since #1742 (a wall or a door
// in the way: world.js `barredWay`), and two more: no way up or down to that level, and ground nobody can stand on (rock). A player is answered on the map players are sent (`knownMap`, `sentLanding`), the creatures
// the mover does not know of left out, so a wall, a floor or a tile they are not sent changes no word; with no reason they can be told, the plain "Can't get there." stands. The DM is answered on the map as it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { knownMap } from "../src/engine/world.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const W = (a, b, id = "w") => ({ id, level: "ground", kind: "wall", a, b });
const SIDES = [W([1.25, -100], [1.25, -1.5], "north"), W([1.25, 1.5], [1.25, 100], "south")];
const GAP = { a: [1.25, -1.5], b: [1.25, 1.5] };
const door = (def, state) => ({ id: "door", def, level: "ground", at: { q: 0, r: 0 }, seg: GAP, state });
const FLOOR = H.range({ q: 0, r: 0 }, 6).map(H.col);
const VAULT = H.range({ q: 0, r: 0 }, 6).filter((h) => h.r >= 1).map(H.col);
// Pat's fighter at 0,0 on a stone floor 6 hexes round, free roaming (no fight). `tiles`: changes to the floor ({ "q,r": tile }); `upper`: a level 30 ft up with these tiles, the fighter on it at `stand`; `vault`: the room south of the fighter is not revealed.
function scene({ walls = [], objects = [], tiles = {}, upper = null, vault = false, stand = null } = {}) {
  const ground = { ...Object.fromEntries(FLOOR.map((k) => [k, { t: "stone" }])), ...tiles };
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: ground }, ...(upper ? [{ id: "upper", name: "Gallery", z: 30, tiles: Object.fromEntries(upper.map((k) => [k, { t: "stone" }])) }] : [])];
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels, walls, objects, regions: vault ? [{ id: "vault", name: "Vault", level: "ground", hexes: VAULT, revealed: false }] : [] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["rogue", -3, 0], ["cleric", -3, -1], ["wizard", -4, 0]]) must(s, { type: "place", actor: id, to: { q, r } });
  must(s, { type: "place", actor: "fighter", to: stand ?? { q: 0, r: 0 } });
  assert.equal(s.encounter, null, "no fight");
  if (vault) for (const g of s.map.regions) g.revealed = false;
  return s;
}
const refusal = (s, to, ctx = PAT) => {
  const before = JSON.stringify(s), r = apply(s, { type: "move", actor: "fighter", to }, ctx);
  assert.equal(r.ok, false, "the move should have been refused");
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
  return r.error;
};

test("outside a fight a place behind a closed door is refused as the door in the way, a place behind a wall as the wall", () => {
  const s = scene({ walls: SIDES, objects: [door("door-wooden", "closed")] });
  assert.equal(refusal(s, { q: 1, r: 0 }), "Can't get there. The wooden door is in the way.");
  assert.equal(refusal(s, { q: 1, r: 0 }, DM), "Can't get there. The wooden door is in the way.");
  must(s, { type: "use", actor: "fighter", object: "door", verb: "open" }, PAT);
  must(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);      // open, it walks through
  const w = scene({ walls: [W([1.25, -100], [1.25, 100])] });
  assert.equal(refusal(w, { q: 2, r: 0 }), "Can't get there. A wall is in the way.", "no length of the way round: it is only given in a fight");
  const round = scene({ walls: [W([1.25, -10], [1.25, 2.2])] });
  must(round, { type: "move", actor: "fighter", to: { q: 2, r: 0 } }, PAT);      // a wall with a way round is no reason: it walks round
});

test("a secret door is a wall to a player and a door to the DM", () => {
  const s = scene({ walls: SIDES, objects: [door("secret-door", "secret")] });
  const told = refusal(s, { q: 1, r: 0 });
  assert.equal(told, "Can't get there. A wall is in the way.");
  assert.ok(!/door/i.test(told), "the player is told of no door");
  assert.equal(refusal(s, { q: 1, r: 0 }, DM), "Can't get there. The secret door is in the way.");
});

test("a wall on ground players are not sent is never the reason a player is given", () => {
  // The only wall crosses the whole of the room not explored, and the place is beyond it: nothing the players are sent is in the way.
  const s = scene({ walls: [W([-100, 6.5], [100, 6.5], "hw")], vault: true });
  assert.ok(!knownMap(s).walls.some((x) => x.id === "hw"), "the wall is not on the players' map");
  assert.equal(refusal(s, { q: 0, r: 2 }), "Can't get there.");
  assert.equal(refusal(s, { q: 0, r: 2 }, DM), "Can't get there. A wall is in the way.");
});

test("a place on another level with no way up is refused as that, and down as that", () => {
  // A gallery of one hex out over the gap, 9 hexes off: nothing joins it to the floor.
  const up = scene({ upper: ["9,0"] });
  assert.equal(refusal(up, { q: 9, r: 0, z: 30 }), "Can't get there. There is no way up to that level.");
  assert.equal(refusal(up, { q: 9, r: 0, z: 30 }, DM), "Can't get there. There is no way up to that level.");
  const down = scene({ upper: ["9,0"], stand: { q: 9, r: 0, z: 30 } });
  assert.equal(refusal(down, { q: 3, r: 0, z: 0 }), "Can't get there. There is no way down to that level.");
  const near = scene({ upper: ["2,0"] });
  must(near, { type: "move", actor: "fighter", to: { q: 2, r: 0, z: 30 } }, PAT);      // a face to climb is no refusal at all
});

test("ground nobody can stand on is refused as that", () => {
  const s = scene({ tiles: { "2,0": { t: "rock" } } });
  assert.equal(refusal(s, { q: 2, r: 0 }), "Can't get there. Nobody can stand there.");
  assert.equal(refusal(s, { q: 2, r: 0 }, DM), "Can't get there. Nobody can stand there.");
});

test("a floor or a tile players are not sent is no reason a player is given: the plain words, the DM told", () => {
  const s = scene({ tiles: { "0,2": { t: "rock" } }, vault: true });
  assert.equal(refusal(s, { q: 0, r: 2 }), "Can't get there.");
  assert.equal(refusal(s, { q: 0, r: 2 }, DM), "Can't get there. Nobody can stand there.");
});

test("a creature the mover knows of in the place is said to be", () => {
  const s = scene();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } });
  assert.equal(refusal(s, { q: 1, r: 0 }), "Can't get there. A creature is in that space.");
  assert.equal(refusal(s, { q: 1, r: 0 }, DM), "Can't get there. A creature is in that space.");
});

test("a creature the mover does not know of changes no word: the refusal is the same with it and without it", () => {
  const words = [];
  for (const lurker of [false, true]) {
    const s = scene({ walls: SIDES, objects: [door("door-wooden", "closed")] });
    if (lurker) { must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 3 }, hidden: true }); assert.ok(Object.values(s.entities).some((e) => e.side !== "party" && e.hidden)); }
    words.push(refusal(s, { q: 1, r: 0 }));
  }
  assert.equal(words[0], words[1]);
  assert.equal(words[0], "Can't get there. The wooden door is in the way.");
});

test("in a fight the words are as they were (#1742)", () => {
  const s = scene({ walls: [W([1.25, -100], [1.25, 100])] });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: -5 } });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  assert.match(refusal(s, { q: 2, r: 0 }), /^Too far\. Brenna has \d+ ft of movement left\. A wall is in the way\.$/);
});
