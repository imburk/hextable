// #1482 (DEBT T251 (2)): a monster that plays from its actions (ai.js `withActions`: one made from a pack monster) walks on after its Dash. With its action spent it moved again
// only for Haste's extra attack, so one that Dashed because nothing reached its foes ended its turn where it stood and the Dash's feet were never used; a creature with flat attack
// records (`withAttacks`) used them. It now walks on toward its foes with whatever movement it has left after its action, by the test it walks in by before it, and ends its turn
// when no move brings it nearer.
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

// An open field; the wizard at `wizard` and the rest of the party far off to the west; a pack monster named Shambler at `from`; a fight of `radius` round `center`.
function table({ wizard = { q: -4, r: 0 }, from = { q: 8, r: 0 }, center = { q: 2, r: 0 }, radius = 9, monster = "zombie" } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  const party = [wizard, { q: -12, r: 5 }, { q: -12, r: 6 }, { q: -11, r: 6 }];
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  must(s, { type: "spawn", monster, at: from, name: "Shambler" });
  const m = byName(s, "Shambler");
  assert.ok(Array.isArray(m.actions) && m.actions.length, "it plays from its actions");
  must(s, { type: "startEncounter", center, radius });
  return { s, m, wiz: s.entities.wizard };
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
const kinds = (acts) => acts.map((a) => a.type);

test("a zombie out of reach walks its Speed, Dashes, and walks on by its Dash's feet", () => {
  // 12 hexes from the wizard, the nearest of its foes: 60 feet, and a Speed of 20 ft. Its Slam reaches 5 feet and it has nothing to throw.
  const { s, m, wiz } = table();
  const speed = speedOf(s, m);
  assert.equal(speed, 20);
  assert.equal(apart(s, m, wiz), 12);
  turnOf(s, m.id);
  const acts = play(s, m.id);
  assert.deepEqual(kinds(acts), ["move", "dash", "move", "endTurn"], JSON.stringify(acts));
  assert.equal(apart(s, m, wiz), 12 - 2 * (speed / 5), "nearer by its Speed and by its Dash's feet");
});

test("its Dash brings it beside its foe with feet to spare: it stops there and its turn ends", () => {
  // 7 hexes from the wizard: 20 feet, the Dash, and 10 of the Dash's 20 feet.
  const { s, m, wiz } = table({ from: { q: 3, r: 0 } });
  assert.equal(apart(s, m, wiz), 7);
  const acts = play(s, m.id);
  assert.deepEqual(kinds(acts), ["move", "dash", "move", "endTurn"], JSON.stringify(acts));
  assert.equal(apart(s, m, wiz), 1, "beside the wizard");
  // Its next turn: it strikes from where it stands and does not walk off.
  const at = { ...m.pos };
  const next = play(s, m.id);
  assert.deepEqual(kinds(next), ["act", "endTurn"], JSON.stringify(next));
  assert.equal(next[0].target, "wizard");
  assert.deepEqual(m.pos, at);
});

test("no move brings it nearer after its Dash: its turn ends where it stands", () => {
  // Rooted to the spot by the DM after its walk (Speed 0 by the Grappled condition): the Dash gives it no feet, and it ends its turn.
  const { s, m, wiz } = table();
  turnOf(s, m.id);
  const first = aiStep(s, m.id);
  assert.equal(first.type, "move");
  must(s, first);
  must(s, { type: "condition", actor: m.id, condition: "grappled", on: true });
  const at = { ...m.pos }, d = apart(s, m, wiz);
  const acts = play(s, m.id);
  assert.equal(acts.at(-1).type, "endTurn", JSON.stringify(acts));
  assert.ok(!acts.some((a) => a.type === "move"), JSON.stringify(acts));
  assert.deepEqual(m.pos, at);
  assert.equal(apart(s, m, wiz), d);
});

test("a monster with a Multiattack walks on after its Dash too", () => {
  // A brown bear (Speed 40 ft; Multiattack, a Bite and a Claw, nothing to throw) 20 hexes from the wizard: 100 feet.
  const { s, m, wiz } = table({ wizard: { q: -9, r: 0 }, from: { q: 11, r: 0 }, center: { q: 1, r: 0 }, radius: 12, monster: "brown-bear" });
  assert.ok(m.actions.some((a) => a.multiattack), "it has a Multiattack");
  const speed = speedOf(s, m);
  assert.equal(apart(s, m, wiz), 20);
  const acts = play(s, m.id);
  assert.deepEqual(kinds(acts), ["move", "dash", "move", "endTurn"], JSON.stringify(acts));
  assert.equal(apart(s, m, wiz), 20 - 2 * (speed / 5), "nearer by its Speed and by its Dash's feet");
});

test("a flyer flies on with its Dash's flight", () => {
  // The flying sword (Speed 5 ft, Fly 50 ft) 13 hexes and 20 feet up from the wizard: 50 feet of flight, the Dash, and 10 of the Dash's 50 feet to land beside it.
  const { s, m, wiz } = table({ wizard: { q: -2, r: 0 }, from: { q: 8, r: -6 }, center: { q: 4, r: 0 }, radius: 8, monster: "animated-flying-sword" });
  m.pos = { q: 11, r: -1, z: 20 };      // put in the air by hand, before it has moved
  const acts = play(s, m.id);
  assert.deepEqual(kinds(acts), ["move", "dash", "move", "endTurn"], JSON.stringify(acts));
  assert.equal(apart(s, m, wiz), 1, "beside the wizard");
  const next = play(s, m.id);
  assert.equal(next[0].type, "act", JSON.stringify(next));
  assert.equal(next[0].target, "wizard");
});
