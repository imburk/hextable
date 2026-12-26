// A column walks the leader's own trail (#1890, playtest of 12 Dec, stop 6). On a floor with trap plates nobody has found, the leader walked round them and the cleric and the wizard stepped on three:
// `march` (movement.js) chose each follower's place near the line the trail is carried on along (`trailOf`, a guess, not a place anyone stood) and took the shortest way to it. A follower now walks over
// the cells the column has stood on (the leader's walk, and where each of the party stands) when the shortest way would leave them, and takes a place on them; it leaves them only where it cannot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { VERSION, migrate } from "../src/migrate.js";
import { diff, snapshot } from "../src/patch.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const FOLLOWERS = ["rogue", "cleric", "wizard"];
const SPAN = 9;
const cells = [];
for (let q = -SPAN; q <= SPAN + 4; q++) for (let r = -SPAN; r <= SPAN; r++) cells.push([q, r]);
// An open floor. `plates`: hidden pit traps (nobody has found them). The party is in a line on row 0, the fighter in front at (0,0), and the rest follow it.
function floor({ rocks = [], plates = [], shape = "column", size = null, places = [[0, 0], [-1, 0], [-2, 0], [-3, 0]] } = {}) {
  const tiles = {};
  for (const [q, r] of cells) tiles[`${q},${r}`] = { t: rocks.some(([a, b]) => a === q && b === r) ? "rock" : "stone" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "f", name: "Floor", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    objects: plates.map(([q, r], i) => ({ id: `t${i}`, def: "pit-trap", level: "ground", at: { q, r }, state: "hidden" })) }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: places[i][0], r: places[i][1], z: 0 }; });
  if (size) s.entities[size[0]].size = size[1];
  if (shape === "column") for (const id of FOLLOWERS) ok(apply(s, { type: "follow", actor: id, leader: "fighter" }, DM));
  else ok(apply(s, { type: "partyFollow", leader: "fighter", shape }, DM));
  return s;
}
const cell = (p) => `${p.q},${p.r}`;
// Walk the leader along `way`, one move each. Returns what went off, and the cells a follower set foot on that the column had not stood on when the move began or the leader had not walked in it
// (a cell a follower before it had walked in the same move counts as stood on).
function lead(s, way) {
  const off = [], strays = [], walking = [];
  for (const [q, r] of way) {
    const began = new Set(Object.values(s.entities).filter((e) => e.side === "party").map((e) => cell(e.pos)));
    const res = ok(apply(s, { type: "move", actor: "fighter", to: { q, r } }, PAT));
    const leaderCells = new Set(res.events.filter((e) => e.type === "moved" && e.id === "fighter").flatMap((e) => e.path.map(cell)));
    for (const e of res.events) {
      if (e.type === "moved" && e.id !== "fighter") for (const p of e.path) { if (!leaderCells.has(cell(p)) && !began.has(cell(p))) (e.tick === undefined ? strays : walking).push(`${e.id}@${cell(p)}`); }
      if (e.type === "triggered" || e.type === "fell") off.push(`${e.type}:${e.id}`);
    }
  }
  return { off, strays, walking };
}
const WEAVE = [[2, -1], [3, -2], [4, -3], [5, -3], [6, -2], [7, -2], [7, 0], [6, 2], [4, 3], [2, 3]];
const BEND = [[8, -4], [8, 2], [0, 5], [-4, 0]];

test("the repro: a follower that cut across the leader's turns onto a plate nobody found no longer does", () => {
  // The cells the shortest way had the wizard step on, over the leader's moves (found by playing it without plates under a main that took the shortest way).
  const s = floor({ plates: [[0, 1], [2, -2], [2, -3]] });
  const { off } = lead(s, WEAVE.slice(0, 5));
  assert.deepEqual(off, [], "nobody set a plate off");
  for (const id of FOLLOWERS) assert.equal(s.entities[id].follow, "fighter", `${id} still follows`);
});

for (const [name, way] of [["one long walk", [[8, -4]]], ["one long walk the other way", [[-6, 5]]]]) {
  test(`${name}: a follower sets foot only where the leader walked, or where the column stood`, () => {
    const s = floor();
    const { strays } = lead(s, way);
    assert.deepEqual(strays, []);
    for (const id of FOLLOWERS) assert.equal(s.entities[id].follow, "fighter", `${id} still follows`);
  });
}

// A block of rock the leader goes round, the followers stood about it in a bunch, not in a line: the ways round either side cost the same, and they set off from other places than the leader did.
// While the column walks (the moves told with a `tick`) a follower sets foot only on the leader's cells and where the party stood; the places the bunch takes at the end of the walk (its formation) are its own.
const ROCK = [[3, -1], [3, 0], [4, -1], [4, 0], [2, 0], [2, 1], [3, 1]];
const BUNCH = [[0, 0], [-1, 1], [-1, 0], [0, 1]];
for (const to of [[8, 0], [8, 2], [7, -3], [9, -1], [8, 4]]) {
  test(`round a block of rock to ${to}: while the column walks, a follower sets foot only where the leader walked or the party stood`, () => {
    const s = floor({ rocks: ROCK, places: BUNCH });
    const { walking } = lead(s, [to]);
    assert.deepEqual(walking, []);
    for (const id of FOLLOWERS) assert.equal(s.entities[id].follow, "fighter", `${id} still follows`);
  });
}

test("a follower beside the leader's start does not walk back to the trail's first cell", () => {
  const s = floor({ places: [[0, 0], [1, 0], [-1, 0], [-2, 0]] });          // the rogue stands one cell on, beside the leader
  const before = (id) => s.entities[id].pos;
  const aim = { q: 6, r: -3 }, far = (p) => Math.max(Math.abs(p.q - aim.q), Math.abs(p.r - aim.r), Math.abs(p.q + p.r - aim.q - aim.r));
  const was = far(before("rogue"));
  const res = ok(apply(s, { type: "move", actor: "fighter", to: aim }, PAT));
  for (const e of res.events.filter((x) => x.type === "moved" && x.id === "rogue")) for (const p of e.path) assert.ok(far(p) <= was, `the rogue stepped back to ${cell(p)}`);
  assert.equal(s.entities.rogue.follow, "fighter");
});

test("a Large follower comes along over open floor, and still follows", () => {
  const s = floor({ size: ["cleric", "large"], plates: [] });
  const { off } = lead(s, WEAVE);
  assert.deepEqual(off, []);
  assert.equal(s.entities.cleric.follow, "fighter");
});

test("a follower with no cells of the column's within reach goes by the shortest way, as before", () => {
  const s = floor({ places: [[0, 0], [-1, 0], [-2, 0], [-3, 3]] });         // the wizard is three cells off the line
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 5, r: 0 } }, PAT));
  assert.equal(s.entities.wizard.follow, "fighter");
  assert.ok(s.entities.wizard.pos.q >= 1, "it came up with the column");
});

test("the same walk twice is the same game: the way a follower takes uses no dice", () => {
  const a = floor({ plates: [[0, 1]] }), b = floor({ plates: [[0, 1]] });
  lead(a, WEAVE); lead(b, WEAVE);
  assert.deepEqual(a.entities, b.entities);
  assert.deepEqual(a.rng, b.rng);
});

// ---------- the leader's trail across moves (#1890, the review of the first round) ----------
// The whole route of the playtest's weave, with a plate on every cell main's followers set foot on that the leader never stood on and the column did not begin on (found by playing it on main: 15 cells).
const MAIN_STRAYS = [[0, 1], [3, -3], [2, -2], [2, -3], [5, -2], [4, -2], [7, -3], [6, 0], [8, -3], [8, -2], [8, -1], [7, 1], [7, 2], [4, 2], [5, 3]];
test("the whole weave, with a plate on every cell main's followers strayed onto: none goes off", () => {
  const s = floor({ plates: MAIN_STRAYS });
  const { off } = lead(s, WEAVE);
  assert.deepEqual(off, []);
  for (const id of FOLLOWERS) assert.equal(s.entities[id].follow, "fighter", `${id} still follows`);
  assert.ok(s.entities.fighter.trail.length <= 17 && s.entities.fighter.trail[0] === "@f|" && s.entities.fighter.trail.at(-1) === "2,3", "the leader keeps its last cells, the last where it stands");
});

// A seeded walk of six legs, forty times: where followers set foot on a cell the leader never stood on in the route, nor the column at its start. Main had 666 of them in 236 legs on this seed.
// What is left is the column making room as the leader turns back through it, and the places it takes beside the leader at the end of a walk (`march` with no tick); nothing of the way itself.
test("a seeded walk, forty times over: a follower sets foot off the leader's cells in a tenth of the cases main did, or fewer", () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  let strays = 0, legs = 0;
  for (let g = 0; g < 40; g++) {
    const s = floor();
    const stood = new Set(["0,0", "-1,0", "-2,0", "-3,0"]);
    let q = 0, r = 0;
    for (let i = 0; i < 6; i++) {
      q = Math.max(-8, Math.min(8, q + Math.round((rnd() - 0.5) * 12))); r = Math.max(-8, Math.min(8, r + Math.round((rnd() - 0.5) * 12)));
      const res = apply(s, { type: "move", actor: "fighter", to: { q, r } }, PAT);
      if (!res.ok) continue;
      legs++;
      for (const e of res.events) if (e.type === "moved" && e.id === "fighter") for (const p of e.path) stood.add(cell(p));
      for (const e of res.events) if (e.type === "moved" && e.id !== "fighter") for (const p of e.path) if (!stood.has(cell(p))) strays++;
    }
  }
  assert.equal(legs, 236);
  assert.ok(strays <= 66, `${strays} strays (main: 666)`);
});

test("the leader's trail is dropped when it is moved other than by walking: a teleport starts a new one", () => {
  const s = floor();
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT));
  const had = [...s.entities.fighter.trail];
  assert.equal(had.at(-1), "4,0");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -6, r: 5 } }, DM));
  for (const id of FOLLOWERS) ok(apply(s, { type: "place", actor: id, to: { q: -6 - FOLLOWERS.indexOf(id), r: 6 } }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: -2, r: 5 } }, PAT));
  const now = s.entities.fighter.trail;
  assert.ok(now.every((k) => !had.slice(1, -1).includes(k)), "none of the cells from before the teleport");
  assert.equal(now[1], "-6,5");
  assert.equal(now.at(-1), "-2,5");
});

test("nobody follows the leader: no trail is kept", () => {
  const s = floor();
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0 } }, PAT));
  assert.ok(s.entities.fighter.trail);
  for (const id of FOLLOWERS) ok(apply(s, { type: "follow", actor: id, leader: null }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 5, r: 0 } }, PAT));
  assert.equal(s.entities.fighter.trail, undefined);
});

test("a party member who does not follow the leader, and a cell it stands on, is not the column's own", () => {
  const s = floor({ places: [[0, 0], [-1, 0], [-2, 0], [-3, 0]] });
  ok(apply(s, { type: "follow", actor: "wizard", leader: null }, DM));
  s.entities.wizard.pos = { q: 3, r: 3, z: 0 };
  const { off } = lead(s, [[6, -2]]);
  assert.deepEqual(off, []);
  assert.equal(s.entities.wizard.pos.q, 3, "it stays where it is");
});

test("a trail blocked part way: a Large follower cannot take a one-hex passage, the others do, and nothing is refused", () => {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -3; r <= 3; r++) tiles[`${q},${r}`] = { t: q >= 2 && q <= 8 && r !== 0 ? "rock" : "stone" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pass", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: -i, r: 0, z: 0 }; });
  s.entities.wizard.size = "large";
  for (const id of FOLLOWERS) ok(apply(s, { type: "follow", actor: id, leader: "fighter" }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 12, r: 0 } }, PAT));
  assert.ok(r.events.some((e) => e.type === "moved" && e.id === "rogue"));
  assert.ok(s.entities.rogue.pos.q >= 9 && s.entities.cleric.pos.q >= 8, "the two that fit came through");
  for (const id of FOLLOWERS) for (const e of r.events.filter((x) => x.type === "moved" && x.id === id)) for (const p of e.path) assert.notEqual(tiles[`${p.q},${p.r}`]?.t, "rock", `${id} stood on rock`);
});

// Stairs: a flight of 2.5-foot steps up to a platform, as follow-levels.test.js has. The leader walks it; a plate lies on every cell it did not walk and the column did not begin on.
test("up the steps to a platform and back: with a plate on every cell the leader did not walk, none goes off, and the trail keeps the heights", () => {
  const ground = {};
  for (let q = 0; q < 20; q++) for (let r = 0; r < 9; r++) ground[`${q},${r}`] = { t: "stone", ...(q >= 12 ? { h: 10 } : r === 4 && q >= 9 ? { h: { 9: 2.5, 10: 5, 11: 7.5 }[q] } : {}) };
  const make = (plates) => {
    const s = newGame(4);
    ok(apply(s, { type: "loadMap", map: newMap({ id: "yard", name: "Yard", starts: [{ q: 2, r: 4 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }],
      objects: plates.map(([q, r], i) => ({ id: `t${i}`, def: "pit-trap", level: "ground", at: { q, r }, state: "hidden" })) }) }, DM));
    ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
    ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
    for (const id of Object.keys(s.entities)) if (!["fighter", ...FOLLOWERS].includes(id)) delete s.entities[id];
    ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
    [["fighter", 5, 4], ["rogue", 4, 4], ["cleric", 3, 4], ["wizard", 2, 4]].forEach(([id, q, r]) => { s.entities[id].pos = { q, r, z: 0 }; });
    for (const id of FOLLOWERS) ok(apply(s, { type: "follow", actor: id, leader: "fighter" }, DM));
    return s;
  };
  const way = [[14, 4], [16, 6], [13, 4], [4, 4]];
  const bare = make([]), walked = new Set(["5,4", "4,4", "3,4", "2,4"]);
  for (const [q, r] of way) for (const e of ok(apply(bare, { type: "move", actor: "fighter", to: { q, r } }, PAT)).events) if (e.type === "moved" && e.id === "fighter") for (const p of e.path) walked.add(cell(p));
  const plates = Object.keys(ground).map((k) => k.split(",").map(Number)).filter(([q, r]) => !walked.has(`${q},${r}`));
  const s = make(plates), off = [];
  for (const [q, r] of way) for (const e of ok(apply(s, { type: "move", actor: "fighter", to: { q, r } }, PAT)).events) if (e.type === "triggered" && e.id !== "fighter") off.push(e.id);
  assert.deepEqual(off, [], "no follower set a plate off");
  for (const id of FOLLOWERS) assert.equal(s.entities[id].follow, "fighter");
});

// ---------- what players are sent ----------
test("no player's view, patch or event carries the leader's trail; the DM's state has it", () => {
  const s = floor();
  const before = snapshot(view(s, PAT));
  const events = [];
  for (const to of [[4, -2], [6, 1]]) events.push(...ok(apply(s, { type: "move", actor: "fighter", to: { q: to[0], r: to[1] } }, PAT)).events);
  assert.ok(Array.isArray(s.entities.fighter.trail), "the state keeps it");
  const seen = view(s, PAT);
  assert.equal(seen.entities.fighter.trail, undefined);
  assert.equal(JSON.stringify(seen).includes("\"trail\""), false, "not in the view at all");
  const patch = diff(before, snapshot(seen), seen);
  assert.ok(patch.entities?.fighter, "the leader's move is in the patch");
  assert.equal(JSON.stringify(patch).includes("trail"), false, "nor in the patch");
  assert.equal(JSON.stringify(events).includes("trail"), false, "nor in an event");
  assert.deepEqual(view(s, { role: "dm", userId: "dm" }).entities.fighter.trail, s.entities.fighter.trail, "the DM is sent the state itself");
});

test("a state saved before version 35 has no trail and plays as it did; a trail that is not whole is dropped", () => {
  assert.equal(VERSION, 37);
  const s = floor();
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT));
  const kept = migrate(structuredClone(s));
  assert.deepEqual(kept.entities.fighter.trail, s.entities.fighter.trail, "a whole one is kept");
  for (const bad of [[], "4,0", [1, 2], ["a,b"], ["@f|"], ["4,0"], ["@f|", "a,b"], ["@f|", ...Array.from({ length: 17 }, (_, i) => `${i},0`)]]) {
    const m = structuredClone(s); m.entities.fighter.trail = bad;
    assert.equal(migrate(m).entities.fighter.trail, undefined, JSON.stringify(bad));
  }
  const old = structuredClone(s); delete old.entities.fighter.trail; old.version = 34;
  const m = migrate(old);
  assert.equal(m.version, 37);
  assert.equal(m.entities.fighter.trail, undefined);
});

// The trail is kept with the map and the place it was walked on: a leader that comes to another map, or another place of a world, on a cell with the key the old trail ended on takes none of the old cells as safe.
test("a trail does not outlive a change of map or place: the same key on another map starts a trail of its own", () => {
  const was = (s) => s.entities.fighter.trail;
  for (const change of [(s) => { s.map.id = "elsewhere"; }, (s) => { s.place = "node-2"; }]) {
    const s = floor();
    ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT));
    const old = was(s).slice(1);
    assert.equal(old.at(-1), "4,0");
    change(s);                                           // the same cell, on another map: nobody moved
    ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: -3 } }, PAT));
    const now = was(s);
    assert.ok(now[0] !== "@f|", "tagged with the map it was walked on now");
    assert.deepEqual(now.slice(1), ["4,0", "4,-1", "4,-2", "4,-3"], "only the cells of this walk");
  }
});

test("a column that comes to another map with plates on the old trail's cells does not walk them", () => {
  const s = floor();
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, PAT));
  const old = s.entities.fighter.trail.slice(1).map((k) => k.split(",").map(Number));
  // The next map: the same floor, a plate on each cell of the old trail (but the one the leader stands on).
  const tiles = {};
  for (const [q, r] of cells) tiles[`${q},${r}`] = { t: "stone" };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "g", name: "Next", starts: [{ q: 4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    objects: old.slice(0, -1).map(([q, r], i) => ({ id: `t${i}`, def: "pit-trap", level: "ground", at: { q, r }, state: "hidden" })) }) }, DM));
  ok(apply(s, { type: "setting", key: "passiveFind", value: "off" }, DM));
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = { q: 4 + (i ? 1 : 0), r: i ? i - 1 : 0, z: 0 }; });
  const { off } = lead(s, [[4, -4], [9, -4]]);
  assert.deepEqual(off, []);
});
