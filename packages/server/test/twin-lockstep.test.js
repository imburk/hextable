// The party walks in lockstep outside a fight (#1262, docs/specs/travel.md): the leader goes a cell and then each follower takes its own, and a follower's own step can halt the column.
// What the engine decides for a follower is judged on what the party knows: a creature the DM hid is no part of it. Here a hostile creature the party does not know of is in the world
// (a world without it is the other twin) and the party must be sent the same bytes: the column's one-cell steps, their order and their number, and where it halts.
//   - within the engage range of the column but behind a wall: it is not found, so no step is cut short and the column does not halt on it;
//   - well off the way (out of the engage range of every step), hiding or DM-hidden: nothing happens, and nothing is told;
//   - dead and far: the same as none.
// Not here: a creature near a follower's own cell or a formation's place. Near the column, a creature that is hidden is found by the walk (told: revealed / unhidden), which is the same on main; and a
// formation place held by one that is not DM-hidden but unseen under the light rule shows in the formation member's path on main as well (found by the member's walk; reported to the lead, not a result of lockstep).
// The control: where the same creature is plainly in the way, the walk is told differently (it is found), so the twin above is not empty.
import assert from "node:assert/strict";
import { test } from "node:test";
import { center } from "../../rules/src/walls.js";
import { apply } from "../../rules/src/engine.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
// (made on the state, as a script step: an action of the DM would send the players messages of its own)
const DM = { role: "dm", userId: "dm" };
const did = (w, a) => { const r = apply(w.state, a, DM); assert.ok(r.ok, r.error); };
const burn = (w) => { did(w, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Burnt" }); delete w.state.entities[byName(w, "Burnt").id]; };
const open = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -1, 0], ["cleric", -2, 0], ["wizard", -3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
  for (const id of ["rogue", "cleric", "wizard"]) w.must({ type: "follow", actor: id, leader: "fighter" });
};
const walkOn = { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 9, r: 0 } } };
const ghost = (at, { dead = false, hidden = false } = {}) => (w) => {
  did(w, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost" });
  const g = byName(w, "Ghost");
  if (hidden) g.hidden = true; else g.hiding = { dc: 99 };            // put out of the party's view by the DM, or hiding from it (Stealth)
  g.pos = { ...g.pos, ...at }; if (dead) { g.dead = true; g.hp = 0; }
};
const scenario = (setup = () => {}) => ({ players: ["Pat"], setup(w) { open(w); setup(w); }, steps: [walkOn, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0 } } }] });
const moves = (r) => r.hidden.raw.Pat.flatMap((m) => m.events ?? []).filter((e) => e.type === "moved");

test("lockstep: a hidden hostile creature within range of the column but behind a wall is not found, no step is cut short, and the party is sent the same bytes", () => {
  // The wall runs along the row between the lane (row 0) and the creature (row 2, two cells from a cell the column walks): nothing it could be found through. Without the clear-line test in the
  // walk's look for creatures lying in wait, the leader and the followers would find it through the wall, and the column would halt on it, in the hidden world alone.
  const wall = (w) => { const z = center({ q: 0, r: 1 })[1]; w.state.map.walls = [{ id: "long-wall", level: "ground", a: [-100, z], b: [100, z], kind: "wall" }]; };
  const r = twin(scenario(wall), { hide: ghost({ q: 1, r: 2 }, { hidden: true }), plain: burn });
  assert.ok(moves(r).some((e) => e.id === "wizard"), "the column walked, every one of them");
  assert.ok(!r.hidden.raw.Pat.flatMap((m) => m.events ?? []).some((e) => e.type === "revealed"), "and nobody found it");
  assert.ok(moves(r).some((e) => e.id === "fighter" && e.path[0].q === 9), "the leader walked its whole way");
});

test("lockstep: a hiding creature and a DM-hidden one far from the column change nothing", () => {
  twin(scenario(), { hide: ghost({ q: 4, r: -7 }), plain: burn });
  twin(scenario(), { hide: ghost({ q: 4, r: -7 }, { hidden: true }), plain: burn });
});

test("lockstep: a dead creature far from the column changes nothing the party is sent", () => {
  twin(scenario(), { hide: ghost({ q: 4, r: -7 }, { dead: true }), plain: burn });
});

test("lockstep, control: a creature the party can see on the way is told of, so the worlds differ (the twin is not empty)", () => {
  const seen = (w) => { did(w, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 3 }, name: "Seen" }); };
  const r = twinRun(scenario(), { hide: seen, plain: burn });
  assert.ok(r.diffs.length > 0, "the worlds differ");
});
