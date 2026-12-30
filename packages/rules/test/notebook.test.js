// The DM's notebook, "My notes" (#2333): one action, `notebook`, for the DM alone; nothing of it for players.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { NOTEBOOK_LIMITS } from "../src/handouts.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const note = (s, a, ctx = DM) => apply(s, { type: "notebook", ...a }, ctx);
const refused = (s, a, words, ctx = DM) => {
  const before = JSON.stringify(s), r = note(s, a, ctx);
  assert.equal(r.ok, false);
  assert.match(r.error, words);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
};

test("add, edit and delete; a game without notes has no field and takes the first one", () => {
  const s = newGame(5);
  assert.equal(s.notebook, undefined);
  assert.deepEqual(ok(note(s, { op: "add", title: "  Ambush  ", text: "Three goblins by the well." })).events, [], "no event: nothing for the record");
  ok(note(s, { op: "add", title: "Names" }));
  assert.deepEqual(s.notebook, [{ id: "n1", title: "Ambush", text: "Three goblins by the well." }, { id: "n2", title: "Names" }]);
  ok(note(s, { op: "edit", id: "n1", title: "The ambush" }));
  assert.deepEqual(s.notebook[0], { id: "n1", title: "The ambush", text: "Three goblins by the well." }, "an edit keeps what it does not say");
  ok(note(s, { op: "edit", id: "n1", text: "" }));
  assert.deepEqual(s.notebook[0], { id: "n1", title: "The ambush" });
  ok(note(s, { op: "delete", id: "n1" }));
  assert.deepEqual(s.notebook, [{ id: "n2", title: "Names" }]);
});

test("refused: a player, a bad op, no such note, no title, too long, too many", () => {
  const s = newGame(5);
  ok(note(s, { op: "add", title: "Mine" }));
  for (const a of [{ op: "add", title: "x" }, { op: "edit", id: "n1", title: "x" }, { op: "delete", id: "n1" }, { op: "delete", id: "n9" }]) refused(s, a, /Only the DM/, PAT);
  refused(s, { op: "burn", id: "n1" }, /add, edit or delete/);
  refused(s, { op: "edit", id: "n9", title: "x" }, /No such note/);
  refused(s, { op: "delete" }, /No such note/);
  refused(s, { op: "add", title: "   " }, /title/);
  refused(s, { op: "edit", id: "n1", title: "" }, /title/);
  refused(s, { op: "add", title: "t".repeat(NOTEBOOK_LIMITS.title + 1) }, /at most 80/);
  refused(s, { op: "add", title: "t", text: "x".repeat(NOTEBOOK_LIMITS.text + 1) }, /at most 2000/);
  s.notebook = Array.from({ length: NOTEBOOK_LIMITS.notes }, (_, i) => ({ id: `n${i + 1}`, title: "t" }));
  refused(s, { op: "add", title: "one more" }, /at most 100 notes/);
  ok(note(s, { op: "edit", id: "n3", title: "still editable" }));
});

test("a player is sent nothing of the notes, and an Undo of one tells them nothing", () => {
  const s = newGame(5), h = createHistory();
  const plain = JSON.stringify(view(s, PAT));
  const step = (a) => {
    const before = mark(s), action = { type: "notebook", ...a }, r = ok(apply(s, action, DM));
    assert.deepEqual(viewEvents(r.events, s, PAT), []);
    h.record(before, s, describeStep(action, r.events, before, s));
    assert.equal(JSON.stringify(view(s, PAT)), plain);
  };
  step({ op: "add", title: "CANARY", text: "CANARY words" });
  step({ op: "edit", id: "n1", title: "CANARY two" });
  step({ op: "delete", id: "n1" });
  assert.deepEqual(h.list(), ["A note of yours was deleted", "A note of yours was changed", "A note of yours was written"]);
  let back = h.undo(s);
  assert.equal(back.shown, null);
  assert.deepEqual(s.notebook, [{ id: "n1", title: "CANARY two", text: "CANARY words" }]);
  h.undo(s); h.undo(s);
  assert.equal(s.notebook, undefined, "undone to a game with no notes");
  back = h.redo(s);
  assert.equal(back.shown, null);
  assert.deepEqual(s.notebook, [{ id: "n1", title: "CANARY", text: "CANARY words" }]);
});

test("going back to the last rest keeps the notes as they are now", () => {
  const s = newGame(5), h = createHistory();
  const step = (action) => {
    const before = mark(s), r = ok(apply(s, action, DM));
    h.record(before, s, describeStep(action, r.events, before, s));
    h.track(action, r.events, before, s);
  };
  step({ type: "rest" });
  step({ type: "notebook", op: "add", title: "Written after the rest" });
  step({ type: "advanceTime", minutes: 30 });
  assert.ok(h.rewind(s, "rest"));
  assert.deepEqual(s.notebook, [{ id: "n1", title: "Written after the rest" }]);
});

test("written while a question waits, and between turns for a legendary creature", () => {
  const s = newGame(5);
  s.pending = { n: 1, action: { type: "endTurn" }, ctx: DM, answers: [], ask: { kind: "reaction" } };
  ok(note(s, { op: "add", title: "While they decide" }));
  delete s.pending;
  s.encounter = { id: "f1", order: [], turn: 0, round: 1, between: { offered: ["fighter"], done: [] }, arena: {}, center: { q: 0, r: 0 }, radius: 1, budget: {}, flags: {} };
  ok(note(s, { op: "add", title: "Between turns" }));
  assert.equal(s.notebook.length, 2);
});
