// The DM's `remove` and the lasting effects (#1346): only the parts on the creature removed end; the effect ends whole when its caster leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
function setup() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  const mk = (q) => s.entities[apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r: 0 } }, DM).events[0].id];
  const a = mk(2), b = mk(3);
  const fx = { id: "fxT", name: "Two", spell: "t-two", source: "wizard", conc: true, lasts: "1 minute", until: null, parts: [a, b].map((t) => ({ target: t.id, cond: "blinded" })) };
  for (const t of [a, b]) t.cond.blinded = { source: "wizard", effect: "fxT" };
  s.effects = [fx];
  return { s, a, b, fx };
}
test("remove: a creature the effect held leaves, and the effect goes on for the other", () => {
  const { s, a, b } = setup();
  const r = apply(s, { type: "remove", actor: a.id }, DM);
  assert.ok(r.ok, r.error);
  assert.ok(!r.events.some((e) => e.type === "effectEnd"));
  assert.equal(s.effects.length, 1);
  assert.deepEqual(s.effects[0].parts.map((p) => p.target), [b.id]);
  assert.ok(s.entities[b.id].cond.blinded);
});
test("remove: the caster leaves and the effect ends whole", () => {
  const { s, a, b } = setup();
  const r = apply(s, { type: "remove", actor: "wizard" }, DM);
  assert.ok(r.ok, r.error);
  assert.equal(s.effects.length, 0);
  assert.ok(!s.entities[a.id].cond.blinded && !s.entities[b.id].cond.blinded);
});
test("remove: the last held creature leaves and the effect lasts, as one that caught nobody does", () => {
  const { s, a, b } = setup();
  apply(s, { type: "remove", actor: a.id }, DM);
  const r = apply(s, { type: "remove", actor: b.id }, DM);
  assert.ok(r.ok, r.error);
  assert.ok(!r.events.some((e) => e.type === "effectEnd"));
  assert.equal(s.effects.length, 1);
  assert.equal(s.effects[0].parts.length, 0);
});
