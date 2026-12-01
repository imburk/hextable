// #1085: Dimension Door's companion lands where the ENGINE picked (world.js `carryPlan`), so a creature the party does not know of standing there does not fail the spell:
// the companion shares the space and the DM alone is told. The caster's own destination keeps the SRD collision (the caster chose it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 1, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 4: 1 }, slotsMax: { 4: 1 } });
  s.entities.wizard.spells.push("dimension-door");
  return s;
}
const goblin = (s, q, r, extra = {}) => ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, ...extra }, DM)).events[0].id;
const door = (s) => apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 8, r: 0 }, targets: ["fighter"] }, DM);
const hurt = (r, id) => r.events.filter((e) => e.type === "damage" && e.target === id);
const at = (s, id) => ({ q: s.entities[id].pos.q, r: s.entities[id].pos.r });
const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1]];

test("a hidden creature on the companion's landing: the companion lands sharing the space, nobody is hurt, the DM alone is told", () => {
  const s = field();
  for (const [dq, dr] of ring) goblin(s, 8 + dq, dr);
  goblin(s, 7, 1, { hidden: true, name: "Ghost" });
  const r = ok(door(s));
  assert.deepEqual(at(s, "wizard"), { q: 8, r: 0 });
  assert.deepEqual(at(s, "fighter"), { q: 7, r: 1 }, "the companion is where the engine picked, with the hidden creature");
  assert.equal(hurt(r, "wizard").length + hurt(r, "fighter").length, 0, "no collision damage");
  const m = r.events.filter((e) => e.type === "manual" && /did not know of/.test(e.text));
  assert.equal(m.length, 1);
  assert.match(m[0].text, /Ghost/);
});

test("known creatures on five of the six spaces: carryPlan gives the companion the free one (bringClash is not reached), and the spell lands", () => {
  const s = field();
  for (const [dq, dr] of ring) goblin(s, 8 + dq, dr);   // the sixth space is free
  const r = ok(door(s));
  assert.deepEqual(at(s, "fighter"), { q: 7, r: 1 });
  assert.equal(hurt(r, "fighter").length, 0);
});

test("the caster's own destination taken by a hidden creature keeps the SRD collision: the caster chose that space", () => {
  const s = field();
  goblin(s, 8, 0, { hidden: true, name: "Ghost" });
  const r = ok(door(s));
  assert.deepEqual(at(s, "wizard"), { q: 0, r: 0 });
  assert.deepEqual(at(s, "fighter"), { q: 1, r: 0 });
  assert.equal(hurt(r, "wizard").length, 1); assert.equal(hurt(r, "fighter").length, 1);
});
