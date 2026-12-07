// DEBT T187 (left by the review of #1411): `classify` looked an event's id up with `state.entities[id]`, so an id that is an inherited
// name (`constructor`, `__proto__`) found a function or the prototype and `viewEvents` threw on a `worldLoaded` event. Only a creature
// the state holds under its own key is a creature.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newGame } from "../src/scenario.js";
import { viewEvents, classify } from "../src/view.js";
import { namedIn, noteManual } from "../src/todo.js";

const P = { role: "player", userId: "u1" };

for (const id of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
  test(`viewEvents on a worldLoaded event with the id ${id} returns a view`, () => {
    const s = newGame(5);
    const ev = { type: "worldLoaded", id, name: "A world", version: 1, gone: [] };
    assert.equal(classify(s, id), "hidden");
    assert.doesNotThrow(() => viewEvents([ev], s, P));
    assert.ok(Array.isArray(viewEvents([ev], s, P)));
  });
}

test("todo: an actor that is an inherited name is no creature", () => {
  const s = newGame(5);
  for (const id of ["constructor", "__proto__"]) {
    assert.deepEqual(namedIn(s, "", id), []);
    assert.doesNotThrow(() => noteManual(s, { type: "manual", actor: id, name: "x", text: "y" }));
  }
  const cards = s.todo?.cards ?? [];
  assert.ok(cards.every((c) => c.actor === null || Object.hasOwn(s.entities, c.actor)));
});

test("stampHomebrew: an effect whose source id is an inherited name is no creature's (its controller is nobody's, and nothing throws)", async () => {
  const { apply } = await import("../src/engine.js");
  const DM = { role: "dm", userId: "dm" };
  for (const id of ["constructor", "__proto__", "toString"]) {
    const s = newGame(5);
    const c = apply(s, { type: "cast", actor: "cleric", spell: "shield-of-faith", slot: 1, target: "fighter" }, DM);
    assert.ok(c.ok, c.error);
    const fx = s.effects.find((x) => x.id);
    assert.ok(fx, "a lasting effect was made");
    fx.hbSrc = { id };      // a source that is an inherited name (the stamp is told who runs it at the next action)
    // A plain read of the name finds the function (or the prototype) every object inherits; give them an owner for the length of the action, so that a lookup that takes one for a creature is told so.
    Object.prototype.owner = "intruder";
    let r;
    try { r = apply(s, { type: "setting", key: "autoEngage", value: false }, DM); } finally { delete Object.prototype.owner; }
    assert.ok(r.ok, r.error);
    assert.equal(fx.hbSrc.by, null, `${id} is told as nobody's`);
  }
});
