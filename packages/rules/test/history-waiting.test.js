// Issue #2026 (Isaac's rehearsal, 20 Dec): Undo steps back past a waiting reaction question. A fighter walks into a pit and two casters, each with Feather Fall on Ask, are asked in turn
// (the second only once the first has said no): one move, three steps of history (the move that stopped to ask, the first answer that stopped to ask again, the second answer that finished it).
// Undo with a question waiting goes back past every question the action asked, to before the move; the answers are not replayed, and the dice and the clock come back as they were.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));

// Pat's fighter walks onto a pit over a cellar; Sam's wizard and Lee's rogue both know Feather Fall and are to be asked.
function world(seed = 8) {
  const s = newGame(seed);
  const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(16) }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles(16) }];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "found", fall: 30 }] }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [who, user, name] of [["fighter", "pat", "Pat"], ["wizard", "sam", "Sam"], ["rogue", "lee", "Lee"]]) ok(apply(s, { type: "claim", entity: who, user, userName: name }, { role: "player", userId: user }));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 1 } }, DM));
  for (const id of ["wizard", "rogue"]) {
    const e = s.entities[id];
    Object.assign(e, { slots: { 1: 4 }, slotsMax: { 1: 4 }, reactionUsed: false });
    e.spells = [...(e.spells ?? []), "feather-fall"];
    ok(apply(s, { type: "reactions", actor: id, set: { "feather-fall": "ask" } }, DM));
  }
  s.entities.wizard.owner = "sam"; s.entities.rogue.owner = "lee";
  return s;
}

// What the server and the solo transport do around an action: mark, apply, record.
function table(seed) {
  const s = world(seed), h = createHistory();
  const send = (action, ctx) => { const before = mark(s), res = apply(s, action, ctx); assert.ok(res.ok, `${action.type}: ${res.error}`); h.record(before, s, describeStep(action, res.events, before, s)); return res; };
  return { s, h, send };
}
const bytes = (s) => JSON.stringify(s);
// The reactor asked answers, whoever it is (the entity order says which of the two casters is asked first).
const answer = (s, send, take = null, slot) => { const who = s.entities[s.pending.ask.reactor].owner; return send({ type: "react", prompt: s.pending.n, take, ...(slot !== undefined ? { slot } : {}) }, { role: "player", userId: who }); };
const walkIn = (send) => send({ type: "move", actor: "fighter", to: { q: 1, r: 0 } }, PAT);

test("the move stops to ask, the first no stops it to ask the second caster, the second no finishes it: three steps", () => {
  const { s, h, send } = table();
  walkIn(send);
  const first = s.pending.ask.reactor;
  assert.ok(["wizard", "rogue"].includes(first));
  answer(s, send);
  assert.notEqual(s.pending.ask.reactor, first, "a second question, in the same action");
  answer(s, send);
  assert.equal(s.pending, undefined);
  assert.equal(h.list().length, 3);
});

test("with a question waiting, one Undo goes back past every question to before the move, and the dice and the timeline are as they were", () => {
  const { s, h, send } = table();
  const start = bytes(s);
  walkIn(send);
  answer(s, send);
  assert.ok(s.pending);
  const got = h.undo(s);
  assert.match(got.label, /moved/, "named for the move that raised the question");
  assert.equal(s.pending, undefined, "no question is left waiting");
  assert.equal(bytes(s), start, "byte for byte as before the move");
  assert.deepEqual(h.list().length, 0, "the three steps are gone from the undo list's front: nothing earlier is touched");
  assert.equal(h.undo(s), null);
});

test("an Undo taken after the action was answered goes back past the whole action, from the far end (the dress rehearsal's loop): one press undoes the fall and the move", () => {
  const { s, h, send } = table();
  const start = bytes(s);
  walkIn(send);
  answer(s, send);
  answer(s, send);
  assert.equal(s.pending, undefined, "the action is done");
  assert.equal(h.list().length, 3);
  const got = h.undo(s);
  assert.match(got.label, /moved/, "named for the move, the action it undoes");
  assert.doesNotMatch(got.label, /reaction/, "not for the answer that finished it, and not left saying it waits");
  assert.equal(s.pending, undefined, "no question is left waiting for a second press");
  assert.equal(bytes(s), start, "byte for byte as before the move");
  assert.equal(h.list().length, 0);
  assert.equal(h.listRedo().length, 3, "redo still has the three steps");
});

test("a DM who wants to change only the answer goes Undo, then Redo once for each question: the question waiting again, as it was", () => {
  const { s, h, send } = table();
  walkIn(send);
  answer(s, send);
  const second = bytes(s);
  answer(s, send);
  const done = bytes(s);
  h.undo(s);
  h.redo(s);
  h.redo(s);
  assert.ok(s.pending, "the second question is waiting again");
  assert.equal(bytes(s), second);
  // Answered the other way this time: the rogue casts it.
  const again = answer(s, send, "feather-fall", 1);
  assert.ok(again.events.some((e) => e.type === "fell" && e.slowed));
  assert.notEqual(bytes(s), done);
  // And one Undo from here is the whole fall again.
  h.undo(s);
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.fighter.pos.z, 0);
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: -2, r: 0 }, "the fighter is back where it stood");
});

test("an action that asked one question and was answered: one Undo is the whole move too", () => {
  const { s, h, send } = table();
  const start = bytes(s);
  walkIn(send);
  const first = s.pending.ask.reactor, owner = s.entities[first].owner;
  // The first caster casts Feather Fall: no second question, the action is done after one answer.
  send({ type: "react", prompt: s.pending.n, take: "feather-fall", slot: 1 }, { role: "player", userId: owner });
  assert.equal(s.pending, undefined);
  assert.equal(h.list().length, 2);
  h.undo(s);
  assert.equal(s.pending, undefined);
  assert.equal(bytes(s), start);
  assert.equal(h.list().length, 0);
});

test("an Undo of a step that answered nothing (no question was ever asked) is still one step", () => {
  const { s, h, send } = table();
  send({ type: "note", to: "sam", text: "A word." }, DM);
  send({ type: "note", to: "sam", text: "Another." }, DM);
  h.undo(s);
  assert.equal(h.list().length, 1);
});

test("an answer given again after going back past the questions rolls the same dice as before (the seed comes back)", () => {
  const { s, h, send } = table();
  walkIn(send);
  const askedAt = bytes(s);
  answer(s, send);
  const p2 = bytes(s);
  answer(s, send);
  const end = bytes(s);
  h.undo(s);          // from the far end: the finishing answer, then both questions
  assert.equal(s.pending, undefined);
  walkIn(send);
  assert.equal(bytes(s), askedAt, "the same move asks the same first question");
  answer(s, send);
  assert.equal(bytes(s), p2);
  answer(s, send);
  assert.equal(bytes(s), end, "and finishes as it did");
});

test("redo goes forward one step at a time, and an Undo from a waiting question after it goes back past it again", () => {
  const { s, h, send } = table();
  walkIn(send);
  const first = s.pending.ask.reactor;
  answer(s, send);
  h.undo(s);
  assert.equal(h.list().length, 0);
  assert.equal(h.listRedo().length, 2);
  h.redo(s);
  assert.equal(s.pending.ask.reactor, first, "the first question, waiting");
  h.redo(s);
  assert.notEqual(s.pending.ask.reactor, first, "the second");
  assert.equal(h.listRedo().length, 0);
  h.undo(s);
  assert.equal(s.pending, undefined, "one Undo from the second question goes past both again");
  assert.equal(h.list().length, 0);
});

test("a step of another kind taken while a question waits is an Undo of its own, and the question stays", () => {
  const { s, h, send } = table();
  walkIn(send);
  send({ type: "note", to: "sam", text: "Remember the pit." }, DM);
  assert.ok(s.pending);
  const got = h.undo(s);
  assert.doesNotMatch(got.label, /moved/);
  assert.ok(s.pending, "only the note went");
  h.undo(s);
  assert.equal(s.pending, undefined);
});

test("a history kept and read back still goes past the questions", () => {
  const { s, h, send } = table();
  walkIn(send);
  answer(s, send);
  const kept = createHistory();
  assert.ok(kept.restore(JSON.parse(JSON.stringify(h.dump()))));
  kept.undo(s);
  assert.equal(s.pending, undefined);
  assert.equal(kept.list().length, 0);
});

test("a table that asked only one question: Undo with it waiting goes to before the move, as before", () => {
  const { s, h, send } = table();
  walkIn(send);
  assert.equal(h.list().length, 1);
  h.undo(s);
  assert.equal(s.pending, undefined);
  assert.equal(h.list().length, 0);
});

// #2043: a step made while the question waited that leaves the question alone (a note of the DM's) is gone back through from the far end, when a step that asked lies below it.
test("a DM's note made while the question waited: one Undo of the answer goes back past the note and the move, byte for byte (#2043)", () => {
  const { s, h, send } = table();
  const start = bytes(s);
  walkIn(send);
  send({ type: "note", to: "sam", text: "Remember the pit." }, DM);
  assert.ok(s.pending, "the question waits through the note");
  send({ type: "react", prompt: s.pending.n, take: "feather-fall", slot: 1 }, { role: "player", userId: s.entities[s.pending.ask.reactor].owner });
  assert.equal(s.pending, undefined, "answered, the move is done");
  assert.equal(h.list().length, 3, "the move, the note, the answer");
  const got = h.undo(s);
  assert.match(got.label, /moved/, "named for the move");
  assert.equal(s.pending, undefined, "no question is left waiting");
  assert.equal(bytes(s), start, "byte for byte as before the move (the note goes with it)");
  assert.equal(h.list().length, 0);
  assert.equal(h.listRedo().length, 3, "Redo puts the three steps back one at a time");
  h.redo(s); h.redo(s); h.redo(s);
  assert.equal(s.pending, undefined);
  assert.equal(h.list().length, 3);
});

test("notes at both ends of a two-question action are gone back through with it (#2043)", () => {
  const { s, h, send } = table();
  const start = bytes(s);
  walkIn(send);
  send({ type: "note", to: "sam", text: "One." }, DM);
  answer(s, send);
  assert.ok(s.pending, "a second question");
  send({ type: "note", to: "sam", text: "Two." }, DM);
  answer(s, send);
  assert.equal(s.pending, undefined);
  h.undo(s);
  assert.equal(bytes(s), start);
  assert.equal(h.list().length, 0);
});

test("with the front of the chain trimmed away, Undo of the answer stops on the question and leaves the note (#2043)", () => {
  const s = world(), h = createHistory({ limit: 2 });
  const send = (action, ctx) => { const before = mark(s), res = apply(s, action, ctx); assert.ok(res.ok, `${action.type}: ${res.error}`); h.record(before, s, describeStep(action, res.events, before, s)); return res; };
  walkIn(send);
  send({ type: "note", to: "sam", text: "Remember the pit." }, DM);
  send({ type: "react", prompt: s.pending.n, take: "feather-fall", slot: 1 }, { role: "player", userId: s.entities[s.pending.ask.reactor].owner });
  assert.equal(h.list().length, 2, "the move that asked was trimmed off the front");
  assert.equal(s.pending, undefined);
  h.undo(s);
  assert.ok(s.pending, "the question is up again: nothing below the note asked it");
  assert.equal(h.list().length, 1, "the note is still there to undo");
});

test("a step that is not about the question and a step below the chain are not passed when nothing above them asked (#2043)", () => {
  const { s, h, send } = table();
  send({ type: "note", to: "sam", text: "Before." }, DM);
  const before = bytes(s);
  walkIn(send);
  answer(s, send);
  answer(s, send);
  h.undo(s);
  assert.equal(bytes(s), before, "back to just after the first note, which is its own step");
  assert.equal(h.list().length, 1);
});
