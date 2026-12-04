// The party walks in lockstep outside a fight (#1262, docs/specs/travel.md): after each cell the leader takes, the followers take theirs, in marching order,
// and the column halts where something happens to any of them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, inFight } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const at = (s, id) => { const p = s.entities[id].pos; return { q: p.q, r: p.r }; };
const corridor = () => newMap({ id: "corridor", name: "The long passage", starts: [{ q: 0, r: 0 }],
  levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`${i - 20},0`, { t: "stone" }])) }] });
function game(places, { engage = false, map = corridor() } = {}) {
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map }, DM));
  if (!engage) ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  const spare = Object.keys(map.levels[0].tiles).map(H.parse).filter((h) => !places.some(([, q, r]) => H.dist(h, { q, r }) < 2));
  places.forEach(([id], i) => ok(apply(s, { type: "place", actor: id, to: spare[i * 3] }, DM)));
  for (const [id, q, r] of places) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const id of ["rogue", "cleric", "wizard"]) ok(apply(s, { type: "follow", actor: id, leader: "fighter" }, DM));
  return s;
}
const heroes = [["fighter", 0, 0], ["rogue", -1, 0], ["cleric", -2, 0], ["wizard", -3, 0]];
// Every `moved` as [who, cell it ends on], in the order told.
const told = (r) => r.events.filter((e) => e.type === "moved").map((e) => [e.id, e.path[e.path.length - 1].q, e.tick]);

test("the leader goes a cell, then each follower takes its own, and nobody gets ahead", () => {
  const s = game(heroes);
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 10, r: 0 } }, PAT));
  const moved = r.events.filter((e) => e.type === "moved");
  // The leader's cells are one each, and it is told of its cell before anyone else's after it.
  assert.ok(moved.filter((e) => e.id === "fighter").every((e) => e.path.length === 1), "one cell at a time");
  assert.equal(moved[0].id, "fighter");
  // Whenever the leader is told of a cell, nobody has yet been told of a cell past the one it stood on.
  let lead = 0, maxFollower = -Infinity;
  for (const e of moved) {
    const q = e.path[e.path.length - 1].q;
    if (e.id === "fighter") lead = q; else maxFollower = Math.max(maxFollower, q);
    assert.ok(maxFollower < lead || maxFollower === -Infinity, "a follower was never ahead of the leader");
  }
  // The followers moved before the leader's walk was over (the leader was not told of all ten cells first).
  const firstFollower = moved.findIndex((e) => e.id !== "fighter");
  assert.ok(firstFollower > 0 && moved.slice(firstFollower).some((e) => e.id === "fighter"), "a follower set off while the leader was still walking");
  // The cell of the leader's walk each was taken with.
  for (const e of moved.slice(0, 4)) assert.equal(typeof e.tick, "number");
  assert.deepEqual(moved.filter((e) => e.id === "fighter").map((e) => e.tick), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const id of ["rogue", "cleric", "wizard"]) assert.equal(s.entities[id].follow, "fighter");
});

test("the end is as the old walk left it: a column strung out behind the leader", () => {
  const s = game(heroes);
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 10, r: 0 } }, PAT));
  assert.deepEqual(["fighter", "rogue", "cleric", "wizard"].map((id) => at(s, id).q), [10, 9, 8, 7]);
});


test("a follower's own trap halts the whole column there", () => {
  const map = corridor();
  map.objects = [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 2, r: 0 }, state: "hidden" }];
  const s = game([["fighter", 3, 0], ["rogue", 1, 0], ["cleric", 0, 0], ["wizard", -1, 0]], { map });
  s.settings.passiveFind = "off";
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 12, r: 0 } }, PAT));
  assert.ok(r.events.some((e) => e.type === "triggered"), "the rogue sprang it");
  const lead = r.events.filter((e) => e.type === "moved" && e.id === "fighter");
  assert.ok(lead.length < 9, `the leader was halted on the way (${lead.length} cells of 9)`);
  assert.ok(at(s, "fighter").q < 12, "and did not reach the end");
});

test("a fight that starts on the leader's cell stops everyone, who are brought up to it", () => {
  const s = game(heroes, { engage: true });
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 }, name: "Gob" }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 8, r: 0 } }, PAT));
  assert.ok(s.encounter, "a fight began");
  assert.ok(at(s, "fighter").q < 8, "the leader stopped where the fight began");
  for (const id of ["rogue", "cleric", "wizard"]) assert.ok(inFight(s, id), `${id} was brought up`);
  assert.ok(at(s, "wizard").q > 0, "and the whole column came up with it, not left at the start");
});

test("a follower that falls into a pit mid-column halts the column at that tick, and nobody is left walking on", () => {
  const map = corridor();
  map.objects = [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 2, r: 0 }, state: "hidden" }];
  const s = game([["fighter", 3, 0], ["rogue", 1, 0], ["cleric", 0, 0], ["wizard", -1, 0]], { map });
  s.settings.passiveFind = "off";
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 12, r: 0 } }, PAT));
  const i = r.events.findIndex((e) => e.type === "triggered");
  assert.ok(i > 0, "the pit was sprung");
  const lead = r.events.slice(0, i).filter((e) => e.type === "moved" && e.id === "fighter");
  assert.equal(lead.length, 1, "by the leader's first cell: the column halted there, not at the end");
  assert.equal(lead[0].path[0].q, 4);
  assert.equal(r.events.slice(0, i).at(-1).id, "rogue", "the rogue's own step is the last before it");
});

test("a follower's cell is never one another creature stands on: it goes through an ally in its way to the first place it can stop (a sleeper there made the move refuse, #1262)", () => {
  const s = game([["fighter", 6, 0], ["rogue", -2, 0], ["cleric", -1, 0], ["wizard", 0, 0]]);
  ok(apply(s, { type: "follow", actor: "cleric", leader: null }, DM));      // the cleric stays where it is, in the rogue's way
  ok(apply(s, { type: "follow", actor: "wizard", leader: null }, DM));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: 12, r: 0 } }, PAT));
  const stood = Object.fromEntries(["fighter", "rogue", "cleric", "wizard"].map((id) => [id, at(s, id)]));
  Object.assign(stood, { fighter: { q: 6, r: 0 }, rogue: { q: -2, r: 0 }, cleric: { q: -1, r: 0 }, wizard: { q: 0, r: 0 } });
  for (const e of r.events.filter((x) => x.type === "moved")) {
    stood[e.id] = e.path.at(-1);
    const cs = Object.values(stood).map((h) => `${h.q},${h.r}`);
    assert.equal(new Set(cs).size, cs.length, `after ${e.id}'s move nobody shares a cell: ${cs}`);
  }
  const cells = ["fighter", "rogue", "cleric", "wizard"].map((id) => `${at(s, id).q},${at(s, id).r}`);
  assert.equal(new Set(cells).size, 4, `nobody shares a cell: ${cells}`);
  assert.ok(at(s, "rogue").q > 0, "and the rogue came on past them");
});
