// #1214: `speed.climb` and `speed.swim` hooks, as `speed.fly` is: a Climb or Swim Speed a lasting effect lends, a number or `{ speed: 1 }` (the creature's own Speed).
// Spider Climb lends the Climb Speed. Alter Self's Swim Speed stays with the rest of Alter Self (`manual`, docs/DEBT.md W93).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, moveOptions } from "../src/engine.js";
import { speedOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (d) => lintEntry("spells", d, { strict: false });
const spell = (steps, extra = {}) => ({ ...SPELLS["fly"].def, id: "x-spell", name: "X Spell", effects: steps, ...extra });

// A flat stone yard with a cliff 20 feet high from q = 3 on, and a pool (depth 20) from q = -4 to q = -1. The wizard stands by the fighter.
function field(walk = 30) {
  const ground = {};
  for (let q = -8; q < 12; q++) for (let r = 0; r < 5; r++) ground[`${q},${r}`] = q >= 3 ? { t: "stone", h: 20 } : q <= -1 && q >= -4 ? { t: "water", depth: 20 } : { t: "stone" };
  const s = newGame(4);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "y", name: "Y", starts: [{ q: 0, r: 2 }], levels: [{ id: "g", name: "G", z: 0, tiles: ground }] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (!["fighter", "wizard"].includes(id)) delete s.entities[id];
  Object.assign(s.entities.fighter, { pos: { q: 0, r: 2, z: 0 }, speed: walk, hp: 90, maxHp: 90 });
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 3, z: 0 }, slots: { 2: 3 }, slotsMax: { 2: 3 } });
  s.entities.wizard.spells.push("spider-climb");
  return s;
}
const cost = (s, q, z, id = "fighter") => [...moveOptions(s, s.entities[id]).values()].find((v) => v.h.q === q && v.h.r === 2 && (v.h.z ?? 0) === z)?.cost;
const cast = (s) => ok(apply(s, { type: "cast", actor: "wizard", spell: "spider-climb", slot: 2, targets: ["fighter"] }, DM));

test("Spider Climb is assist, lints clean, lends the Climb Speed through the hook, and keeps the ceilings for the DM", () => {
  const d = SPELLS["spider-climb"].def;
  assert.equal(d.tier, "assist"); assert.deepEqual(lint(d), []);
  assert.deepEqual(d.effects[0], { modifier: { on: "speed.climb", op: "set", value: { speed: 1 } } });
  assert.match(d.effects.at(-1).manual, /ceiling/); assert.match(d.text, /DM/);
});

test("a creature under Spider Climb climbs at its Speed: a cliff costs 1 foot a foot, not 2; it is gone when the spell ends", () => {
  const s = field(), f = s.entities.fighter;
  assert.equal(speedOf(s, f, "climb"), 0);
  const before = cost(s, 3, 20);
  assert.equal(before, 3 * 5 + 2 * 20 - 0, "before: the walk to the foot, and 2 feet a foot up the face");
  cast(s);
  assert.equal(speedOf(s, f, "climb"), 30);
  const after = cost(s, 3, 20);
  assert.equal(after, before - 20, "the same climb costs the feet it is high, no extra");
  // Read as it is asked: the creature's Speed now.
  f.speed = 40; assert.equal(speedOf(s, f, "climb"), 40);
  f.speed = 30;
  const wiz = s.entities.wizard;
  assert.equal(speedOf(s, wiz, "climb"), 0, "only the target");
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.equal(speedOf(s, f, "climb"), 0);
  assert.equal(cost(s, 3, 20), before, "and the climb costs what it did");
});

test("a creature that has a Climb Speed of its own keeps the better of the two; a lent number sets it", () => {
  const s = field(), f = s.entities.fighter;
  f.speeds = { climb: 40 };
  cast(s);
  assert.equal(speedOf(s, f, "climb"), 40, "its own is more than its 30 Speed");
  f.speeds = { climb: 10 };
  assert.equal(speedOf(s, f, "climb"), 30);
});

test("a `speed.swim` set lends a Swim Speed: water costs 5 feet a step, not 10, until the effect ends", () => {
  const swimmer = spell([{ modifier: { on: "speed.swim", op: "set", value: { speed: 1 } } }], { id: "x-swim", name: "X Swim", level: 2 });
  assert.deepEqual(lint(swimmer), []);
  // No pack spell lends it yet (Alter Self stays manual): the part of a cast Spider Climb is turned into a swim one, which is what a cast of such a spell would leave.
  const s = field(), f = s.entities.fighter;
  const water = () => [-1, -2, -3].map((q) => cost(s, q, 0));
  assert.deepEqual(water(), [10, 20, 30]);
  cast(s);
  const part = s.effects.flatMap((fx) => fx.parts).find((p) => p.modifier?.on === "speed.climb" && p.target === "fighter");
  part.modifier = { on: "speed.swim", op: "set", value: { speed: 1 } };
  assert.equal(speedOf(s, f, "swim"), 30); assert.equal(speedOf(s, f, "climb"), 0);
  assert.deepEqual(water(), [5, 10, 15]);
  part.modifier = { on: "speed.swim", op: "set", value: 20 };
  assert.equal(speedOf(s, f, "swim"), 20);
  ok(apply(s, { type: "advanceTime", minutes: 61 }, DM));
  assert.equal(speedOf(s, f, "swim"), 0);
  assert.deepEqual(water(), [10, 20, 30]);
});

test("lint: speed.climb and speed.swim take a set of a number or `{ speed: 1 }`; `{ speed: 1 }` is refused on other hooks and ops", () => {
  for (const on of ["speed.climb", "speed.swim", "speed.fly"]) {
    assert.deepEqual(lint(spell([{ modifier: { on, op: "set", value: 30 } }])), [], on);
    assert.deepEqual(lint(spell([{ modifier: { on, op: "set", value: { speed: 1 } } }])), [], on);
    assert.ok(lint(spell([{ modifier: { on, op: "set", value: { speed: 2 } } }])).length, `${on}: only 1 times`);
    assert.ok(lint(spell([{ modifier: { on, op: "set", value: "30" } }])).length, `${on}: a string`);
  }
  assert.ok(lint(spell([{ modifier: { on: "speed", op: "set", value: { speed: 1 } } }])).length, "not on speed");
  assert.ok(lint(spell([{ modifier: { on: "speed.climb", op: "add", value: { speed: 1 } } }])).length, "not an add");
  assert.ok(lint(spell([{ modifier: { on: "speed.burrow", op: "set", value: 30 } }])).length, "no burrow hook");
  assert.ok(lint(spell([{ modifier: { on: "speed.climb", op: "set", value: 30, hover: true } }])).length, "hover is for fly");
});

test("the reader says it in words", () => {
  const w = readEntry("spells", SPELLS["spider-climb"].def);
  const text = JSON.stringify(w);
  assert.match(text, /Climb Speed/);
});
