// #1506 (DEBT T261 (1)): under the regions rule a player is sent, of the `moved` path of a creature not the party's, only the steps where players may know of the creature: not those in a room not
// revealed (each step is judged as the creature itself is where it stands, space.js `unseenCreature`; the los and light rules already cut a path to what is in view). So a creature that walks, or is
// pushed or pulled, out of a room not revealed is told of from where it comes onto ground the party is sent, and its path says nothing of the room's floor. A flyer over a loft not revealed is over the
// ground players are sent, as the creature is, so its path does not tell of the loft. The party's own creatures' paths are whole. The twins: packages/server/test/twin-whole-move.test.js (the walk
// out of a room) and twin-brain-moves.test.js (a flyer over a loft not revealed, which fails if a step is judged by the surface under it on the real map).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r, z: 0 }; };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];

// Open grass with the party far to the west, all Pat's; a yard (revealed) west of column 4 and a room not revealed from column 4 on.
function field() {
  const s = newGame(5), lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  PARTY.forEach((id, i) => { must(s, { type: "place", actor: id, to: { q: -6, r: 2 * i - 2 } }); s.entities[id].owner = "pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  assert.equal(s.settings.sight ?? "rooms", "rooms", "the regions rule");
  return s;
}
// A goblin the party sees, standing in the yard.
function seenGoblin(s, at = "1,0") {
  must(s, { type: "spawn", monster: "goblin-warrior", at: hex(at), name: "Walker" });
  const g = byName(s, "Walker");
  assert.ok(!unknown(s, g), "the party sees it");
  return g;
}
const moved = (id, cells, more = {}) => [{ type: "moved", id, path: cells.map(hex), ...more }];
const sentOf = (events, s, viewer = PAT) => viewEvents(events, s, viewer).filter((e) => e.type === "moved");
const cells = (evs) => evs.flatMap((e) => e.path.map(key));

test("a goblin the party does not know of, walked by the DM out of a room not revealed: players are sent its path from where it enters the yard, the DM all of it", () => {
  const s = field();
  must(s, { type: "spawn", monster: "goblin-warrior", at: hex("6,0"), name: "Walker" });
  const g = byName(s, "Walker");
  assert.ok(unknown(s, g), "premise: the party does not know of the goblin in the room");
  const r = must(s, { type: "move", actor: g.id, to: hex("1,0") });
  assert.equal(key(s.entities[g.id].pos), "1,0");
  assert.ok(!unknown(s, s.entities[g.id]), "premise: it is in the yard now, where the party sees it");
  assert.ok(!s.map.regions.find((x) => x.id === "room").revealed, "premise: the room is still not revealed");
  assert.deepEqual(cells(sentOf(r.events, s, DM)), ["5,0", "4,0", "3,0", "2,0", "1,0"], "the DM is sent the whole walk");
  assert.deepEqual(cells(sentOf(r.events, s)), ["3,0", "2,0", "1,0"], "Pat is sent only the steps in the yard");
  const all = JSON.stringify(viewEvents(r.events, s, PAT));
  for (const k of ["5,0", "4,0"]) { const h = hex(k); assert.ok(!all.includes(`"q":${h.q},"r":${h.r}`), `no event names the room's cell ${k}`); }
  // The steps that are sent are as the engine made them (their heights with them), and the event's other fields with it.
  const whole = r.events.filter((e) => e.type === "moved" && e.id === g.id).flatMap((e) => e.path);
  assert.deepEqual(sentOf(r.events, s).flatMap((e) => e.path), whole.filter((h) => h.q < 4));
});

test("once the room is revealed the same walk is sent whole (the record is read against the map as it is sent now)", () => {
  const s = field(), g = seenGoblin(s);
  const ev = moved(g.id, ["5,0", "4,0", "3,0", "2,0", "1,0"]);
  assert.deepEqual(cells(sentOf(ev, s)), ["3,0", "2,0", "1,0"]);
  s.map.regions.find((x) => x.id === "room").revealed = true;
  assert.deepEqual(cells(sentOf(ev, s)), ["5,0", "4,0", "3,0", "2,0", "1,0"]);
});

test("a path nothing is cut from goes out as it is, its other fields with it; a cut one keeps them too, in the same order", () => {
  const s = field(), g = seenGoblin(s);
  const inYard = moved(g.id, ["3,0", "2,0", "1,0"], { tick: 2 });
  assert.deepEqual(sentOf(inYard, s), inYard);
  const out = sentOf(moved(g.id, ["4,0", "3,0"], { forced: true }), s);
  assert.deepEqual(out, [{ forced: true, id: g.id, path: [hex("3,0")], type: "moved" }], "a push or a pull out of the room: only where it lands");
  assert.equal(JSON.stringify(out), JSON.stringify(viewEvents(moved(g.id, ["3,0"], { forced: true }), s, PAT)), "the same bytes as a move that began in the yard");
  // A path that was empty already is passed on as before (packages/rules/test/view.test.js sends one).
  assert.equal(sentOf(moved(g.id, []), s).length, 1);
});

test("a walk through the room and back shows only its steps in the yard; one with no step in the yard is not told of", () => {
  const s = field(), g = seenGoblin(s, "3,1");
  assert.deepEqual(cells(sentOf(moved(g.id, ["3,0", "4,0", "4,1", "3,1"]), s)), ["3,0", "3,1"]);
  assert.deepEqual(sentOf(moved(g.id, ["5,0", "4,0"]), s), [], "as under los and light: no step left, no event");
});

test("the party's own walk is not cut: a character's path through the room not revealed is sent whole, to the player who runs it and to any other", () => {
  const s = field();
  const ev = moved("fighter", ["5,0", "4,0", "3,0"]);
  assert.deepEqual(sentOf(ev, s), ev);
  assert.deepEqual(sentOf(ev, s, { role: "player", userId: "sam" }), ev, "another player's view of it");
  // A party creature in a homebrew form another player runs is told of as a creature seen (the event's `hb` stamp): its path is the party's own all the same.
  assert.deepEqual(cells(sentOf(moved("fighter", ["5,0", "4,0", "3,0"], { hb: { fighter: "sam" } }), s)), ["5,0", "4,0", "3,0"]);
});

test("the copies sent are the players' own: changing one does not touch the game's event", () => {
  const s = field(), g = seenGoblin(s);
  const ev = moved(g.id, ["4,0", "3,0", "2,0"]);
  const out = sentOf(ev, s);
  out[0].path[0].q = 99;
  assert.deepEqual(cells(ev), ["4,0", "3,0", "2,0"]);
});

// ---------- los: as it was ----------
// Two floors over the same columns (ground z 0, upper z 10), as packages/rules/test/creature-path-levels.test.js builds them. The wizard stands on the ground floor: its cells are in view, the floor above is not.
function tower(sight) {
  const g = {}, u = {};
  for (let q = -2; q <= 8; q++) for (let r = -2; r <= 2; r++) { g[`${q},${r}`] = { t: "stone" }; u[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  const map = newMap({ id: "tower", name: "Tower", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "Ground", z: 0, tiles: g }, { id: "up", name: "Upper", z: 10, tiles: u }] });
  must(s, { type: "loadMap", map });
  s.settings.sight = sight;
  s.entities.wizard.pos = { q: 0, r: 0, z: 0 };
  s.entities.wizard.owner = "pat";
  s.entities.gob = { id: "gob", name: "Goblin", side: "foe", pos: { q: 5, r: 0, z: 0 }, hp: 7, hpMax: 7, speed: 30, ac: 13, size: "small", conditions: [], abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } };
  return s;
}
const DOWN = [{ q: 3, r: 0, z: 10 }, { q: 4, r: 0, z: 10 }, { q: 4, r: 0, z: 0 }, { q: 5, r: 0, z: 0 }];
const at3 = (evs) => evs.flatMap((e) => e.path.map((h) => `${h.q},${h.r},${h.z}`));

test("los is as it was: a foe's path is cut to the steps in view, an empty path is not told of, and the party's own path is whole", () => {
  const s = tower("los");
  assert.deepEqual(at3(sentOf([{ type: "moved", id: "gob", path: structuredClone(DOWN) }], s)), ["4,0,0", "5,0,0"], "the steps on the floor above are dropped");
  assert.deepEqual(sentOf([{ type: "moved", id: "gob", path: structuredClone(DOWN.slice(0, 2)) }], s), [], "no step in view: no event");
  assert.deepEqual(sentOf([{ type: "moved", id: "gob", path: [] }], s), [], "an empty path of a foe is dropped under los, as before");
  const own = [{ type: "moved", id: "wizard", path: structuredClone(DOWN) }];
  assert.deepEqual(sentOf(own, s), own);
});

test("the regions rule on two floors with no region: every tile is sent, so nothing is cut", () => {
  const s = tower("rooms");
  const ev = [{ type: "moved", id: "gob", path: structuredClone(DOWN) }];
  assert.deepEqual(sentOf(ev, s), ev);
});

test("the regions rule on two floors: a step is judged on the floor it is on, so a walk across a floor not revealed and down is sent from the floor below", () => {
  const s = tower("rooms");
  s.map.regions.push({ id: "loft", name: "Loft", level: "up", hexes: Object.keys(s.map.levels.find((l) => l.id === "up").tiles), revealed: false });
  assert.deepEqual(at3(sentOf([{ type: "moved", id: "gob", path: structuredClone(DOWN) }], s)), ["4,0,0", "5,0,0"], "the columns are sent on the ground floor, but not the floor above");
});

// A flyer is judged as the creature itself is (space.js `unseenCreature`): over a loft not revealed, or level with it, it is over the ground players are sent, as with no loft. Were its steps cut by the
// loft's tiles, the path would tell players of the loft (packages/server/test/twin-brain-moves.test.js is the twin).
test("a flyer's path over, and level with, a loft not revealed is sent as it is with no loft; one that walks on the loft is cut", () => {
  const OVER = [{ q: 3, r: 0, z: 15 }, { q: 4, r: 0, z: 10 }, { q: 5, r: 0, z: 10 }];
  const loft = (s) => s.map.regions.push({ id: "loft", name: "Loft", level: "up", hexes: Object.keys(s.map.levels.find((l) => l.id === "up").tiles), revealed: false });
  const run = (fly, withLoft) => {
    const s = tower("rooms");
    if (!withLoft) s.map.levels = s.map.levels.filter((l) => l.id !== "up"); else loft(s);
    if (fly) s.entities.gob.speeds = { walk: 30, fly: 30 };
    s.entities.gob.pos = { q: 5, r: 0, z: 10 };
    return JSON.stringify(viewEvents([{ type: "moved", id: "gob", path: structuredClone(OVER) }, { type: "note", text: "after" }], s, PAT));
  };
  assert.equal(run(true, true), run(true, false), "the same bytes as with no loft");
  assert.ok(run(true, true).includes('"z":15') && run(true, true).includes('"moved"'), "and the path is sent");
  // A goblin that cannot fly, at the loft's height, stands on it: the party does not know of it there, so nothing of it is sent.
  assert.ok(!run(false, true).includes('"moved"'));
});

test("a flyer's steps in the air of a room not revealed, with no ground players are sent under them, are cut", () => {
  const s = field();
  must(s, { type: "spawn", monster: "animated-flying-sword", at: hex("1,0"), name: "Wing" });
  const w = byName(s, "Wing");
  assert.ok((w.speeds?.fly ?? 0) > 0 && !unknown(s, w), "premise: a flyer the party sees");
  const up = (k) => ({ ...hex(k), z: 15 });
  assert.deepEqual(cells(sentOf([{ type: "moved", id: w.id, path: [up("5,0"), up("4,0"), up("3,0"), up("2,0")] }], s)), ["3,0", "2,0"]);
});
