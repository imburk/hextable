// #1755, the sea cave again: the party stands on the causeway and the DM starts the tides the Water and tides screen sends (the causeway and the two ledges beside the altar, +5 feet each
// round, no start height). Until a round of the fight has passed, a game with the tides and the same game without them are the same game: the same tiles, the same creatures in the same
// places, and the same places every creature of the party can walk to. The first rise is the start of round 2: 5 feet of water, which carries those standing on the causeway and is still
// stepped out of on either side. A pin of what main already does (the playtest's refused walk was not reproduced; `docs/specs/fly-swim-control.md`, "Build notes (#1755)").
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const Z = -140;                                                 // the cave's floor, far below the keep
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const CAUSEWAY = [3, 4, 5, 6, 7, 8].map((q) => `${q},0`), WEST = ["10,-2", "11,-2"], EAST = ["9,2", "10,2"];

// A landing (q 0 to 2), a causeway one cell wide over the inlet (q 3 to 8), the altar ledge beyond it (q 9 to 12) with a ledge 5 feet lower on each side, and the sea 20 feet deep around.
function cave(tides) {
  const s = newGame(7), tiles = {};
  for (const id of Object.keys(s.entities)) if (!PARTY.includes(id)) delete s.entities[id];
  for (let q = -1; q <= 13; q++) for (let r = -3; r <= 3; r++) tiles[`${q},${r}`] = { t: "water", depth: 20 };
  for (let q = 0; q <= 2; q++) for (let r = -1; r <= 1; r++) tiles[`${q},${r}`] = { t: "stone" };
  for (const k of CAUSEWAY) tiles[k] = { t: "stone" };
  for (let q = 9; q <= 12; q++) for (let r = -1; r <= 1; r++) tiles[`${q},${r}`] = { t: "stone" };
  for (const k of [...WEST, ...EAST]) tiles[k] = { t: "stone", h: -5 };
  const region = (id, hexes) => ({ id, name: id, level: "cave", hexes, revealed: true });
  ok(apply(s, { type: "loadMap", map: newMap({ id: "sea-cave", name: "Sea cave", starts: [{ q: 0, r: 0 }], levels: [{ id: "cave", name: "Cave", z: Z, tiles }],
    regions: [region("causeway", CAUSEWAY), region("west", WEST), region("east", EAST)] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  PARTY.forEach((id, i) => { ok(apply(s, { type: "place", actor: id, to: { q: 4 + i, r: 0, z: Z } }, DM)); Object.assign(s.entities[id], { hp: 500, maxHp: 500 }); });
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0, z: Z } }, DM));
  for (const e of Object.values(s.entities)) if (e.side !== "party") Object.assign(e, { hp: 500, maxHp: 500 });
  if (tides) for (const [room, to] of [["causeway", Z + 15], ["west", Z + 10], ["east", Z + 10]]) ok(apply(s, { type: "water", region: room, rise: { by: 5, to } }, DM));   // as the screen sends them
  return s;
}
// Every place each creature of the party can walk to and stop on, with what it costs: what a tap on the map is judged by (engine/movement.js).
const walks = (s) => PARTY.map((id) => [id, [...moveOptions(s, s.entities[id], { dive: true, through: true }).entries()].filter(([, n]) => n.canStop).map(([k, n]) => `${k}=${n.cost}`).sort()]);
const same = (wet, dry, when) => {
  assert.deepEqual(wet.map.levels, dry.map.levels, `${when}: the same tiles`);
  assert.deepEqual(wet.entities, dry.entities, `${when}: the same creatures in the same places`);
  assert.deepEqual(walks(wet), walks(dry), `${when}: the same places to walk to`);
};
const tile = (s, k) => s.map.levels[0].tiles[k];

test("the party on the causeway, three tides started: nothing they can walk changes at the start", () => {
  const wet = cave(true), dry = cave(false);
  assert.deepEqual(wet.tides.map((t) => [t.id, t.at, t.to]), [["T1", Z, Z + 15], ["T2", Z - 5, Z + 10], ["T3", Z - 5, Z + 10]], "each starts at its own floor");
  same(wet, dry, "at the start");
  assert.ok(walks(wet)[0][1].some((k) => k.startsWith(`2,0,${Z}=`)) && walks(wet)[0][1].some((k) => k.startsWith(`9,0,${Z}=`)), "the landing and the altar ledge are both in reach of the leader");
  for (const s of [wet, dry]) ok(apply(s, { type: "move", actor: "fighter", to: { q: 2, r: 0 } }, DM));          // off the causeway, and back onto it
  for (const s of [wet, dry]) ok(apply(s, { type: "move", actor: "fighter", to: { q: 3, r: 0 } }, DM));
  same(wet, dry, "after a walk off the causeway and back onto it");
});

test("in a fight nothing changes through round 1; the first rise is the start of round 2, and 5 feet of water is still stepped out of", () => {
  const wet = cave(true), dry = cave(false);
  for (const s of [wet, dry]) ok(apply(s, { type: "startEncounter", center: { q: 6, r: 0 }, radius: 8 }, DM));
  assert.equal(wet.encounter.round, 1);
  same(wet, dry, "round 1, first turn");
  let last = [];
  for (let i = 0; i < 40 && wet.encounter.round === 1; i++) {
    assert.equal(current(wet), current(dry));
    same(wet, dry, `round 1, turn ${i + 1}`);
    const id = current(wet);
    if (id === "rogue") for (const s of [wet, dry]) ok(apply(s, { type: "move", actor: id, to: { q: 2, r: 1 } }, DM));     // a walk in round 1 from the causeway to the landing: allowed in both
    last = ok(apply(wet, { type: "endTurn", actor: id }, DM)).events;
    ok(apply(dry, { type: "endTurn", actor: id }, DM));
  }
  assert.equal(wet.encounter.round, 2);
  assert.deepEqual(wet.entities.rogue.pos, { q: 2, r: 1, z: Z }, "the rogue is on the landing");
  // The start of round 2: 5 feet of water over the causeway and over each ledge, and those standing on the causeway rise with it.
  assert.deepEqual(tile(wet, "5,0"), { t: "water", h: 5, depth: 5, dry: { t: "stone" } });
  assert.deepEqual(tile(wet, WEST[0]), { t: "water", h: 0, depth: 5, dry: { t: "stone", h: -5 } });
  assert.deepEqual(tile(dry, "5,0"), { t: "stone" });
  assert.deepEqual(wet.tides.map((t) => t.at), [Z + 5, Z, Z]);
  for (const id of ["fighter", "cleric", "wizard"]) assert.equal(wet.entities[id].pos.z, Z + 5, `${id} is carried up with the water`);
  assert.equal(last.filter((e) => e.type === "moved" && e.water).length, 3, "and each is said to have moved with it");
  assert.ok(!last.some((e) => e.type === "manual"), "5 feet of water is no wall: the DM is told of none");
  // In round 2 each one still on the causeway can step out of the water onto the dry ground at its end, and the rogue on the landing can step into it (each on its own turn, tried on a copy).
  const tried = [];
  for (let i = 0; i < 40 && wet.encounter.round === 2; i++) {
    const id = current(wet), to = { fighter: { q: 2, r: 0 }, wizard: { q: 9, r: 0 }, rogue: { q: 3, r: 0, z: Z + 5 } }[id];
    if (to) { const t = structuredClone(wet); ok(apply(t, { type: "move", actor: id, to }, DM)); tried.push([id, t.entities[id].pos.z]); }
    ok(apply(wet, { type: "endTurn", actor: id }, DM));
  }
  assert.deepEqual(tried.sort(), [["fighter", Z], ["rogue", Z + 5], ["wizard", Z]], "out onto the landing, onto the water's surface from it (a tap with no height would go to the causeway under it), out onto the altar ledge");
});
