// #1480 (DEBT T221 (2)): a flyer the brain plays reads the movement it has left by the best way it moves, not by the turn's walking feet. The turn's `budget.move` is walking feet
// (resolve.js `beginTurn`), and the engine works flight out from it (world.js `moveOptions`: what the Fly Speed gives above the walking one, for the turn and each Dash); so a flyer
// that has flown past its walking Speed has `move` below 0 with flight to spare. The brain read `move` alone: the flying sword (Speed 5 ft, Fly 50 ft, hover) that flew 10 feet
// took the Dash action with 40 feet of flight left, and one that Dashed to close on a foe stood still with the Dash's 50 feet unspent. A turn still starts with its full movement.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { speedOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);

// An open field; the party where `party` puts them (the wizard first); a creature `monster` named Wing at `from` (`z` feet up); a fight of `radius` round `center`. Wing's turn.
function table({ party = [{ q: 3, r: 0 }, { q: -5, r: 5 }, { q: -4, r: 4 }, { q: -3, r: 1 }], from = { q: 7, r: -1, z: 18 }, center = { q: 4, r: 0 }, radius = 7, monster = "animated-flying-sword" } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  must(s, { type: "spawn", monster, at: { q: 8, r: -6 }, name: "Wing" });
  const wing = byName(s, "Wing");
  wing.pos = { ...from };
  must(s, { type: "startEncounter", center, radius });
  return { s, wing };
}
const turnOf = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
// One turn of `id` played by the brain: the actions it chose.
function play(s, id) {
  turnOf(s, id);
  const acts = [];
  for (let i = 0; i < 16 && current(s) === id; i++) {
    const a = aiStep(s, id) ?? { type: "endTurn", actor: id };
    acts.push(a);
    const r = apply(s, a, DM);
    assert.ok(r.ok, `${a.type}: ${r.error}`);
  }
  return acts;
}
// The feet of flight the turn's budget gives (as world.js `moveOptions` works it out).
const flight = (s, e) => { const b = s.encounter.budget; return b.move + (speedOf(s, e, "fly") - speedOf(s, e)) * (1 + (b.dashes | 0)); };

test("the hovering sword of #1456's table: it flies 10 feet and keeps its action, and starts its next turn with its full movement", () => {
  const { s, wing } = table();
  turnOf(s, wing.id);
  assert.deepEqual([s.encounter.budget.move, flight(s, wing)], [5, 50], "Speed 5 ft, Fly 50 ft");
  const acts = play(s, wing.id);
  const mv = acts.find((a) => a.type === "move");
  assert.ok(mv, "it flies toward the wizard");
  assert.ok(!acts.some((a) => a.type === "dash"), `it has flight to spare: no Dash (${JSON.stringify(acts)})`);
  turnOf(s, wing.id);
  assert.equal(s.encounter.budget.move, 5, "its next turn starts with its full movement");
  assert.equal(flight(s, wing), 50);
  // #1481: this once read `wing.pos.z > 0`, "it starts that turn in the air": from 18 feet up the sword came down to 8 feet and no lower, and hung there (DEBT T251). It now lands beside the wizard and strikes.
  assert.equal(wing.pos.z ?? 0, 0, "it has come down to the ground beside the wizard");
  assert.ok(acts.some((a) => a.type === "act" && a.target === "wizard"), "and struck it");
});

test("from a height on the 5-foot lattice, a sword more than its Fly Speed away closes on the wizard over its turns and strikes it", () => {
  // 13 hexes and 20 feet up from the wizard: 60 feet of flight to get beside it. (A monster that plays from its actions did not move after its Dash: that was its action's
  // branch of the brain, not the budget, DEBT T251 (2); since #1482 it flies on with its Dash and is beside the wizard at the end of its first turn, brain-dash-moves.test.js.
  // From #1456's 18 feet up it could not come down below 8 feet at all, which #1481 fixed: world.js.)
  const { s, wing } = table({ party: [{ q: -2, r: 0 }, { q: -12, r: 5 }, { q: -12, r: 6 }, { q: -11, r: 6 }], from: { q: 11, r: -1, z: 20 }, center: { q: 4, r: 0 }, radius: 8 });
  const wiz = s.entities.wizard, hp = wiz.hp;
  const first = play(s, wing.id);
  assert.ok(first.some((a) => a.type === "move"), JSON.stringify(first));
  turnOf(s, wing.id);
  assert.deepEqual([s.encounter.budget.move, flight(s, wing)], [5, 50], "its next turn starts with its full movement");
  const next = play(s, wing.id);
  assert.equal(apart(s, wing, wiz), 1, `beside the wizard (${JSON.stringify(next)})`);
  const hit = next.find((a) => a.type === "act");
  assert.equal(hit?.target, "wizard", "it strikes the wizard");
  assert.ok(wiz.hp <= hp);
});

test("a character under Fly that the brain plays flies on with its Dash too", () => {
  // The fighter (Speed 30 ft) under the wizard's Fly (60 ft), 16 hexes from a goblin: 80 feet, more than the Fly Speed and less than twice it.
  const { s, wing } = table({ party: [{ q: -7, r: 0 }, { q: -6, r: 0 }, { q: -12, r: 6 }, { q: -11, r: 6 }], from: { q: 10, r: 0, z: 0 }, center: { q: 2, r: 0 }, radius: 9, monster: "goblin-warrior" });
  const f = s.entities.fighter;
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("fly");
  turnOf(s, "wizard");
  must(s, { type: "cast", actor: "wizard", spell: "fly", target: "fighter" });
  f.pos = { ...f.pos, z: 5 };
  f.attacks = f.attacks.filter((a) => a.type === "melee");                // nothing to throw: it must close in
  assert.deepEqual([speedOf(s, f), speedOf(s, f, "fly")], [30, 60]);
  const acts = play(s, "fighter");
  assert.ok(acts.some((a) => a.type === "dash"), JSON.stringify(acts));
  const after = acts.slice(acts.findIndex((a) => a.type === "dash") + 1);
  assert.equal(after[0]?.type, "move", `it flies on after the Dash (${JSON.stringify(acts)})`);
  assert.equal(apart(s, f, wing), 1, "beside the goblin");
});
