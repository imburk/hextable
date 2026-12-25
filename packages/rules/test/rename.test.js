// The DM names a foe (#2138): `spawn` with a name, the `rename` action, and what players are told of it: the new name with the creature, nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const game = () => { const s = newGame(5); ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM)); ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, DM)); return s; };
const add = (s, more = {}, at = { q: 2, r: 2 }) => s.entities[ok(apply(s, { type: "spawn", monster: "wight", at, ...more }, DM)).events.find((e) => e.type === "spawned").id];
const refused = (s, a, ctx, re) => { const was = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false, JSON.stringify(a)); assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "a refusal changes nothing"); };

test("spawn takes the DM's name, trimmed and cut; a name in use gets the next free number; no name plays as before", () => {
  const s = game();
  assert.equal(add(s).name, "Wight 1");
  assert.equal(add(s, { name: "  The \n Ferryman ", unique: true }, { q: 3, r: 2 }).name, "The Ferryman");
  assert.equal(add(s, { name: "the ferryman", unique: true }, { q: 4, r: 1 }).name, "the ferryman 2");
  assert.equal(add(s, { name: "The Ferryman", unique: true }, { q: 2, r: 4 }).name, "The Ferryman 3");
  assert.equal(add(s, { name: "   ", unique: true }, { q: 0, r: 4 }).name, "Wight 5");
  assert.equal(add(s, { name: "x".repeat(200), unique: true }, { q: 0, r: 5 }).name.length, 40);
  refused(s, { type: "spawn", monster: "wight", at: { q: -2, r: 5 }, name: { a: 1 } }, DM, /name is words/);
});

test("rename: the DM's alone, not of a player's character, trimmed and cut, and it can be undone", () => {
  const s = game(), w = add(s), h = createHistory();
  refused(s, { type: "rename", actor: w.id, name: "Bob" }, PAT, /Only the DM/);
  refused(s, { type: "rename", actor: "fighter", name: "Bob" }, DM, /player's character/);
  for (const name of [undefined, null, 7, {}, "", " \n\u200b "]) refused(s, { type: "rename", actor: w.id, name }, DM, /Type a name/);
  refused(s, { type: "rename", actor: w.id, name: " Wight 1 " }, DM, /already/);
  refused(s, { type: "rename", actor: "nobody", name: "Bob" }, DM, /./);
  const a = { type: "rename", actor: w.id, name: `  The\tFerryman ${"y".repeat(90)}` }, before = mark(s);
  const r = ok(apply(s, a, DM));
  assert.equal(s.entities[w.id].name.length, 40); assert.ok(s.entities[w.id].name.startsWith("The Ferryman y"));
  h.record(before, s, describeStep(a, r.events, before, s));
  h.undo(s);
  assert.equal(s.entities[w.id].name, "Wight 1");
});

test("a player is told nothing by a rename: no event, no line of the record, no step of the history, and the turn order has the new name", () => {
  for (const hidden of [false, true]) for (const fight of [false, true]) {
    const s = game(), w = add(s, hidden ? { hidden: true } : {});
    if (fight) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
    const a = { type: "rename", actor: w.id, name: "The Ferryman" }, before = mark(s), r = ok(apply(s, a, DM));
    assert.ok(r.events.some((e) => e.type === "renamed" && e.was === "Wight 1" && e.name === "The Ferryman"), "the DM's event says both");
    assert.deepEqual(viewEvents(r.events, s, PAT), []);
    assert.equal(describeStep(a, r.events, before, s).shown, null);
    const v = JSON.stringify(view(s, PAT));
    assert.ok(!/Wight/.test(v), "the old name is nowhere in what the player is sent");
    assert.equal(v.includes("The Ferryman"), !s.entities[w.id].hidden, "the new one is, unless the creature is hidden (a fight called on it shows it)");
    if (hidden && s.entities[w.id].hidden) { ok(apply(s, { type: "reveal", actor: w.id, hidden: false }, DM)); const u = JSON.stringify(view(s, PAT)); assert.ok(u.includes("The Ferryman") && !/Wight/.test(u)); }
  }
});
