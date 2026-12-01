// Area spells reach map objects, part A (#1093, docs/specs/rules-expansion.md, "Build notes: area spells reach map objects (#1093)"): Burning Hands and Fireball set alight the map objects in their area that
// have a burning (`lit`) state, once for the cast, with the heights the shape reaches and nothing in the way. An object the party has not found is left alone. What is not done: pushing objects (Thunderwave),
// which no engine action can do to a map object, so it stays the DM's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { gridOf } from "../src/grid.js";
import { newMap, lintMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field() {
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  tiles["8,0"] = { t: "grass", h: 30 };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, def, q, r, state) => ({ id, def, level: "g", at: { q, r }, state });
function yard(objects = []) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 1: 3, 3: 3 }, slotsMax: { 1: 3, 3: 3 }, hp: 500, maxHp: 500 });
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  s.entities.wizard.spells.push("fireball", "burning-hands", "thunderwave");
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const state = (s, id) => s.map.objects.find((o) => o.id === id).state;
const ball = (s, q = 4, r = 0) => apply(s, { type: "cast", actor: "wizard", spell: "fireball", hex: { q, r }, slot: 3 }, DM);
const hands = (s, q = 3, r = 0) => apply(s, { type: "cast", actor: "wizard", spell: "burning-hands", hex: { q, r }, slot: 1 }, DM);
const lines = (r) => r.events.filter((e) => e.type === "object");

test("the entries: Burning Hands and Fireball carry the step, lint and read, and Fireball is auto now", () => {
  for (const id of ["burning-hands", "fireball"]) {
    const sp = SPELLS[id];
    assert.ok(sp.def.effects.some((st) => st.objects?.ignite === true), id);
    const r = readEntry("spells", { ...structuredClone(sp.def), id: `hb-t-${id}`, name: `T ${id}`, source: "homebrew:t", checked: false }, { pack: "t" });
    assert.ok(r.lines.join(" ").includes("flammable objects in the area"), id);
  }
  assert.equal(SPELLS.fireball.def.tier, "auto");
});

test("Fireball puts the burning objects of its sphere alight: a brazier and a campfire that were out, not one already lit, not a lever, not one beyond the sphere", () => {
  const s = yard([obj("b1", "brazier", 4, 1, "out"), obj("c1", "campfire", 5, 0, "out"), obj("b2", "brazier", 3, 0, "lit"), obj("lv", "lever", 4, -1, "up"), obj("far", "brazier", 11, 4, "out")]);
  const r = ok(ball(s));
  assert.equal(state(s, "b1"), "lit");
  assert.equal(state(s, "c1"), "lit");
  assert.equal(state(s, "b2"), "lit");
  assert.equal(state(s, "lv"), "up");
  assert.equal(state(s, "far"), "out", "20 feet is 4 cells: 7 away is beyond it");
  assert.deepEqual(lines(r).map((e) => [e.object, e.state]).sort(), [["b1", "lit"], ["c1", "lit"]], "one line for each, none for the one already burning");
  assert.ok(!r.events.some((e) => e.type === "manual" && /alight|burn/.test(e.text)), "nothing for the DM to do");
});

test("a Fireball with no burning object in it says and does nothing more than before", () => {
  const plain = ok(ball(yard()));
  const withLever = ok(ball(yard([obj("lv", "lever", 4, 0, "up")])));
  assert.deepEqual(withLever.events.map((e) => e.type), plain.events.map((e) => e.type));
  assert.equal(plain.events.filter((e) => e.type === "object" || e.type === "manual").length, 0);
});

test("Burning Hands: the cone, not behind the caster; Fireball's height: a sphere reaches 20 feet up, not 30", () => {
  const s = yard([obj("a", "brazier", 2, 0, "out"), obj("behind", "brazier", -2, 0, "out"), obj("edge", "brazier", 4, 0, "out"), obj("hill", "brazier", 8, 0, "out")]);
  ok(hands(s));
  assert.equal(state(s, "a"), "lit");
  assert.equal(state(s, "behind"), "out");
  assert.equal(state(s, "edge"), "out", "a 15-foot cone ends at 3 cells");
  const t = yard([obj("hill", "brazier", 8, 0, "out"), obj("low", "brazier", 6, 0, "out")]);
  ok(ball(t, 7, 0));
  assert.equal(state(t, "low"), "lit");
  assert.equal(state(t, "hill"), "out", "the hill's top is 30 feet above the point aimed at: out of the sphere");
});

test("a wall between the burst and the object shelters it", () => {
  const s = yard([obj("near", "brazier", 5, 0, "out"), obj("sheltered", "brazier", 7, 0, "out")]);
  const c = gridOf(s.map).center({ q: 6, r: 0 });
  s.map.walls.push({ id: "w1", level: "g", kind: "wall", a: [c[0], c[1] - 40], b: [c[0], c[1] + 40] });
  const bad = lintMap(s.map);
  assert.deepEqual(bad, [], bad.join("; "));
  ok(ball(s, 4, 0));
  assert.equal(state(s, "near"), "lit");
  assert.equal(state(s, "sheltered"), "out");
});

test("an object the party has not found is left as it is, and only the DM is told", () => {
  CONTENT.objects["test-hidden-torch"] = { id: "test-hidden-torch", name: "Torch", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "out" }, use: [], text: "t",
    states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, out: { name: "out", blocks: [] }, lit: { name: "burning", blocks: [], light: { bright: 20, dim: 20 } } } };
  try {
    const s = yard([obj("ht", "test-hidden-torch", 4, 0, "hidden")]);
    const r = ok(ball(s));
    assert.equal(state(s, "ht"), "hidden");
    assert.equal(lines(r).length, 0);
    const told = r.events.find((e) => e.type === "manual" && e.partial && /not found yet/.test(e.text));
    assert.ok(told, "the DM is told it was left");
    assert.match(told.text, /Torch/);
  } finally { delete CONTENT.objects["test-hidden-torch"]; }
});

test("the linter: the step is { ignite: true }, for an instant spell with no zone aimed at one cone, sphere, cube or cylinder, and nowhere else", () => {
  const base = SPELLS.fireball.def;
  const lint = (x) => lintEntry("spells", { ...structuredClone(base), id: "hb-t-ball", name: "T ball", source: "homebrew:t", checked: false, ...x }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  assert.ok(lint({ effects: [{ objects: true }] }).some((m) => /objects/.test(m)));
  assert.ok(lint({ effects: [{ objects: { ignite: true, push: 10 } }] }).some((m) => /objects/.test(m)));
  assert.ok(lint({ effects: [{ objects: { push: 10 } }] }).some((m) => /objects/.test(m)), "no push: nothing in the engine can move a map object");
  assert.ok(lint({ target: { area: { shape: "cube", size: 10, count: 10 } } }).some((m) => /an `objects` step is for/.test(m)), "ten cubes");
  assert.ok(lint({ target: { area: { shape: "emanation", size: 10 } }, range: "self" }).some((m) => /an `objects` step is for/.test(m)));
  assert.ok(lint({ target: { creature: { count: 1 } } }).some((m) => /an `objects` step is for/.test(m)));
  assert.ok(lint({ duration: "1 minute", concentration: true }).some((m) => /an `objects` step is for/.test(m)));
  assert.ok(lint({ zone: { on: ["turnEnd"], effects: [{ objects: { ignite: true } }] } }).some((m) => /an `objects` step is for/.test(m)));
  assert.ok(lint({ zone: { on: ["turnEnd"] } }).some((m) => /an `objects` step is for/.test(m)), "a zone would run the step at every entry");
});

test("Thunderwave and Fire Storm are unchanged: the DM still moves the objects and sets fire in the ten cubes", () => {
  assert.ok(!SPELLS.thunderwave.def.effects.some((st) => "objects" in st));
  assert.ok(!SPELLS["fire-storm"].def.effects.some((st) => "objects" in st));
  assert.match(SPELLS.thunderwave.def.text, /the DM moves the objects/);
});
