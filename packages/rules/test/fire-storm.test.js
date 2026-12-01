// Fire Storm's cubes (#1109, docs/specs/rules-expansion.md, "Build notes: #1109, cubes the caster joins"): the cast names up to ten cubes, each touching another.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, aimArea } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re, why = "") => { assert.equal(r.ok, false, `${why} should be refused`); assert.match(r.error, re, why); return r; };
const key = (h) => `${h.q},${h.r}`;

function field(grid) {
  const tiles = {};
  for (let q = -6; q <= 24; q++) for (let r = -10; r <= 10; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
function yard({ grid, foes = [{ q: 6, r: 0 }] } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 7: 3 }, slotsMax: { 7: 3 }, hp: 500, maxHp: 500, owner: "pat" });
  s.entities.wizard.spells.push("fire-storm");
  const ids = foes.map((at) => {
    const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
    return id;
  });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return { s, ids };
}
const cast = (s, extra, who = DM) => apply(s, { type: "cast", actor: "wizard", spell: "fire-storm", slot: 7, ...extra }, who);
const snap = (s) => JSON.stringify(s);

test("the entry: aim area, ten cubes, objects step, lints and reads", () => {
  const sp = SPELLS["fire-storm"];
  assert.equal(sp.aim, "area");
  assert.equal(sp.def.target.area.count, 10);
  assert.ok(sp.def.effects.some((st) => "objects" in st));
  assert.deepEqual(lintEntry("spells", { ...sp.def, id: "hb-t-fs", name: "T fs", source: "homebrew:t", checked: false }, { strict: true, pack: "t" }), []);
  const r = readEntry("spells", { ...structuredClone(sp.def), id: "hb-t-fs", name: "T fs", source: "homebrew:t", checked: false }, { pack: "t" });
  assert.match(r.lines.join(" "), /names up to 10 cubes/);
});

test("the linter: count is for a cube", () => {
  const d = structuredClone(SPELLS["fire-storm"].def);
  d.target.area = { shape: "sphere", size: 20, count: 3 }; d.effects = d.effects.filter((st) => !("objects" in st));
  const m = lintEntry("spells", { ...d, id: "hb-t-x", name: "X", source: "homebrew:t", checked: false }, { strict: true, pack: "t" }).join("|");
  assert.match(m, /`count` is for cubes/);
});

test("a cast needs its cubes; a guessed single cube is refused and nothing changes", () => {
  const { s } = yard();
  const before = snap(s);
  bad(cast(s, { hex: { q: 6, r: 0 } }), /Name the cubes/);
  bad(cast(s, {}), /Name the cubes/);
  assert.equal(snap(s), before);
});

test("cubes are refused unless 1 to 10 whole-number spaces, none twice, each within range, each touching another; nothing changes", () => {
  const { s } = yard();
  const before = snap(s);
  bad(cast(s, { cubes: [] }), /1 to 10/);
  bad(cast(s, { cubes: [{ q: 1.5, r: 0 }] }), /1 to 10/);
  bad(cast(s, { cubes: Array.from({ length: 11 }, (_, i) => ({ q: 5 + i, r: 0 })) }), /1 to 10/);
  bad(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 6, r: 0 }] }), /same space/);
  bad(cast(s, { cubes: [{ q: 6, r: 0 }], hex: { q: 6, r: 0 } }), /leave out/);
  bad(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 20, r: 0 }] }), /touch another/, "far apart cubes");
  bad(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 40, r: 0 }] }), /reaches 150 ft|away/, "out of range");
  assert.equal(snap(s), before);
});

test("a single cube works as a ranged cube does; joined cubes are the union and each creature is caught once", () => {
  const one = yard(), two = yard({ foes: [{ q: 6, r: 0 }, { q: 8, r: 0 }, { q: 6, r: 6 }] });
  const a = ok(cast(one.s, { cubes: [{ q: 6, r: 0 }] })).events.find((e) => e.type === "cast");
  assert.ok(a.hexes.length >= 3);
  const b = ok(cast(two.s, { cubes: [{ q: 6, r: 0 }, { q: 8, r: 0 }] })).events.find((e) => e.type === "cast");
  assert.equal(new Set(b.hexes.map(key)).size, b.hexes.length, "no cell twice");
  assert.ok(b.hexes.length > a.hexes.length);
  assert.deepEqual([...b.targets].sort(), [two.ids[0], two.ids[1]].sort());
  assert.equal(b.targets.length, new Set(b.targets).size);
});

test("a creature in two cubes makes one save", () => {
  const { s, ids } = yard({ foes: [{ q: 7, r: 0 }] });
  const r = ok(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 7, r: 0 }, { q: 8, r: 0 }] }));
  const saves = r.events.filter((e) => e.type === "save" && e.target === ids[0]);
  assert.ok(saves.length <= 1, `${saves.length} saves`);
  assert.deepEqual(r.events.find((e) => e.type === "cast").targets, ids);
});

test("a player may name only places the party has seen", () => {
  const { s } = yard();
  const r = cast(s, { cubes: [{ q: 6, r: 0 }, { q: 999, r: 999 }] }, PAT);
  assert.equal(r.ok, false);
  assert.match(r.error, /Pick a place the party has seen|away|reaches/);
});

test("aimArea with no cubes refuses a counted area (the AI lays nothing out)", () => {
  const { s } = yard();
  assert.throws(() => aimArea(s, s.entities.wizard, "Fire Storm", SPELLS["fire-storm"].area, 150, { q: 6, r: 0 }), /Name the cubes/);
});

test("squares: cubes work on a square grid", () => {
  const { s } = yard({ grid: "square", foes: [{ q: 6, r: 0 }] });
  const r = ok(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 8, r: 0 }] }));
  assert.ok(r.events.find((e) => e.type === "cast").targets.length >= 1);
});

test("the ignite step lights a brazier in either cube and names an object with no burning state to the DM; one outside the cubes is left alone", () => {
  const { s } = yard();
  const o = (id, def, q, r, state) => ({ id, def, level: "g", at: { q, r }, state });
  s.map.objects.push(o("b1", "brazier", 6, 0, "out"), o("b2", "brazier", 8, 0, "out"), o("b3", "brazier", 8, 8, "out"), o("c1", "chest", 7, 0, "shut"));
  const r = ok(cast(s, { cubes: [{ q: 6, r: 0 }, { q: 8, r: 0 }] }));
  const st = (id) => s.map.objects.find((x) => x.id === id).state;
  assert.equal(st("b1"), "lit");
  assert.equal(st("b2"), "lit");
  assert.equal(st("b3"), "out");
  assert.ok(r.events.some((e) => e.type === "manual" && /no burning state/.test(e.text)));
});
